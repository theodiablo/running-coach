// coach-agent — AI plan editor (propose-and-confirm): edits go through bounded
// tools, validated server-side before the user sees them; no auto-apply.
// Architecture, trust boundary, actions, and deploy/secrets: docs/coach-agent.md.

import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";
import { isMistralModel, makeMistralModel } from "../_shared/coach/mistral.mjs";
import { generateProposal, SYSTEM_PROMPT, WEEKLY_REVIEW_LABEL, WEEKLY_REVIEW_REPORT } from "../_shared/coach/engine.mjs";
import { reviewWeek } from "../_shared/coach/weeks.mjs";
import { validatePlan, formatValidation } from "../_shared/coach/validation.mjs";
import { createMockModel } from "../_shared/coach/mock.mjs";
import { goalKind } from "../_shared/coach/recovery.mjs";
import { raceStatus } from "../_shared/coach/phase.mjs";
import { buildRunDigest } from "../_shared/coach/runDigest.mjs";
import { isPremiumActive } from "../_shared/premium.mjs";

const MOCK = Boolean(Deno.env.get("MOCK_LLM"));
const DEFAULT_MODEL = Deno.env.get("COACH_MODEL") ?? "claude-sonnet-5-5";
const LIGHT_MODEL = Deno.env.get("COACH_MODEL_LIGHT") ?? "claude-haiku-4-5";
const RATE_LIMIT_PER_DAY = Number(Deno.env.get("RATE_LIMIT_PER_DAY") ?? 5);
// The paid daily budget: a safety bound, never below the free one (docs/monetization.md).
const PREMIUM_RATE_LIMIT_PER_DAY = Number(Deno.env.get("PREMIUM_RATE_LIMIT_PER_DAY") ?? 40);
// A new account's first conversations shape its plan; the free cap must not end them.
const NEW_USER_RATE_LIMIT_PER_DAY = Number(Deno.env.get("NEW_USER_RATE_LIMIT_PER_DAY") ?? 15);
const NEW_USER_DAYS = 3;
// A review row with no stored answer this young is still being written; older, its round died.
// Longer than any round can run, so a slow one is never replaced under itself.
const REVIEW_PENDING_MS = 600_000;
// Explicit retry/timeout bounds (not the SDK's maxRetries:2 default) so an
// overloaded model doesn't sink a round, and no single attempt hangs forever.
const MODEL_MAX_RETRIES = Number(Deno.env.get("COACH_MODEL_MAX_RETRIES") ?? 4);
const MODEL_TIMEOUT_MS = Number(Deno.env.get("COACH_MODEL_TIMEOUT_MS") ?? 60000);
// Keep-alive interval: intermediaries (mobile network, proxy) drop a
// connection with zero bytes flowing well before either side's own timeout;
// Deno.serve pads whitespace at this interval so the connection never looks
// idle (JSON.parse ignores leading whitespace).
const KEEPALIVE_INTERVAL_MS = 2000;
const USER_CONTEXT_MAX_CHARS = 2000;
// Every model call re-sends the message and plan, and a round makes several, so
// both are capped: the rate limit counts requests, not tokens.
const MESSAGE_MAX_CHARS = 4000;
const PLAN_MAX_BYTES = 200_000;

// The run fields reach the prompt verbatim, so a non-number or long string is dropped.
const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const shortStr = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Routing seam (Phase 5): everything is judgment-heavy coaching for v1, so
// always the default model. To route trivial edits to LIGHT_MODEL later, add a
// classifier here — nothing else changes.
function pickModel(_message: string): string {
  return DEFAULT_MODEL;
}

// What a proposal can change in a plan (the client's plansDiffer reads the same fields).
// deno-lint-ignore no-explicit-any
const planSignature = (plan: any) =>
  // deno-lint-ignore no-explicit-any
  (plan?.weeks ?? []).flatMap((w: any) => (w?.sessions ?? []).map((x: any) => `${x?.id}|${x?.type}|${x?.date}|${x?.km}|${x?.pace ?? ""}`))
    .sort().join("\n");

function cleanUserContext(value: unknown): { notes: string } {
  const notes = typeof value === "object" && value && "notes" in value
    ? String((value as { notes?: unknown }).notes ?? "")
    : "";
  return { notes: notes.replace(/\r\n?/g, "\n").slice(0, USER_CONTEXT_MAX_CHARS) };
}

// Caller's daily budget, most specific first: coach_daily_limit override, premium's PREMIUM_RATE_LIMIT_PER_DAY,
// then the env default (raised to NEW_USER_RATE_LIMIT_PER_DAY early on); both columns service-role-writable.
// A failed read THROWS rather than falling back to the free number: a paying user sees an error, not a smaller allowance.
// deno-lint-ignore no-explicit-any
async function getEntitlement(admin: any, userId: string, createdAt?: string): Promise<{ dailyLimit: number; premium: boolean }> {
  const free = isNewAccount(createdAt) ? Math.max(RATE_LIMIT_PER_DAY, NEW_USER_RATE_LIMIT_PER_DAY) : RATE_LIMIT_PER_DAY;
  let { data, error } = await admin.from("profiles")
    .select("coach_daily_limit, premium_until").eq("id", userId).maybeSingle();
  // 42703 = undefined_column: functions and migrations deploy separately on merge, so the premium column may be
  // missing and must NOT take the coach down (a throw is COACH_UNAVAILABLE). Nobody can be premium without it:
  // re-read the pre-premium shape and carry on with the free budget; per-user overrides still apply.
  if (error?.code === "42703") {
    console.error("coach-agent: profiles.premium_until missing — apply the premium migration");
    ({ data, error } = await admin.from("profiles")
      .select("coach_daily_limit").eq("id", userId).maybeSingle());
  }
  if (error) throw error;
  const premium = isPremiumActive(data?.premium_until);
  const n = Number(data?.coach_daily_limit);
  if (Number.isFinite(n) && n > 0) return { dailyLimit: n, premium };
  return { dailyLimit: premium ? Math.max(PREMIUM_RATE_LIMIT_PER_DAY, free) : free, premium };
}

// Undo one increment_agent_usage charge. Compare-and-set, so a concurrent
// charge between the read and the write is retried rather than overwritten.
// deno-lint-ignore no-explicit-any
async function refundUsage(admin: any, userId: string, day: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await admin.from("agent_usage").select("count")
      .eq("user_id", userId).eq("day", day).maybeSingle();
    if (error) throw error;
    const count = Number(data?.count) || 0;
    if (count <= 0) return;
    const { data: updated, error: updErr } = await admin.from("agent_usage").update({ count: count - 1 })
      .eq("user_id", userId).eq("day", day).eq("count", count).select("count");
    if (updErr) throw updErr;
    if (updated?.length) return;
  }
}

const isNewAccount = (createdAt?: string) => {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  return Number.isFinite(t) && Date.now() - t < NEW_USER_DAYS * 86400000;
};

// deno-lint-ignore no-explicit-any
function makeCallModel(context: any, message: string) {
  if (MOCK) return { model: "mock", callModel: createMockModel(context) };
  const model = pickModel(message);
  if (isMistralModel(model)) {
    const apiKey = Deno.env.get("MISTRAL_API_KEY");
    if (!apiKey) throw new Error("MISTRAL_API_KEY is not configured (set it, or MOCK_LLM=1)");
    return {
      model,
      callModel: makeMistralModel({
        apiKey,
        model,
        systemPrompt: SYSTEM_PROMPT,
        maxRetries: MODEL_MAX_RETRIES,
        timeoutMs: MODEL_TIMEOUT_MS,
      }),
    };
  }
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not configured (set it, or MOCK_LLM=1)");
  const client = new Anthropic({ apiKey, maxRetries: MODEL_MAX_RETRIES, timeout: MODEL_TIMEOUT_MS });
  // deno-lint-ignore no-explicit-any
  const callModel = (messages: any[], tools: any[]) =>
    client.messages.create({
      model,
      max_tokens: 4096,
      // Tools render before system, so one breakpoint on the system block
      // caches the whole stable prefix (tool defs + system prompt).
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      tools,
      messages,
    });
  return { model, callModel };
}

// Runs the action and resolves to the JSON body. HTTP status is NOT decided here: Deno.serve streams keep-alive
// padding first, so headers (always 200) go out early; failure is an `.error` field, which src/coach.ts treats
// like a non-2xx.
// deno-lint-ignore no-explicit-any
async function handle(req: Request): Promise<any> {
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");
  // Cold-start warmer, fired when the coach chat opens: boots the isolate and imports the npm:@anthropic-ai/sdk graph
  // before a real propose/critique. Returns before any auth, DB read or model call.
  if (action === "ping") return { ok: true };
  if (!["propose", "critique", "confirm", "result", "usage", "review"].includes(action)) {
    return { error: "action must be propose | critique | confirm | result | usage | review" };
  }
  // Client-generated delivery id for propose/critique: if the stream dies after the round succeeded, the client
  // re-fetches it via `result` with the same id instead of re-running the model. Must be a real UUID (uuid column);
  // anything else degrades to "no recovery".
  const requestId = typeof body.requestId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.requestId)
    ? body.requestId
    : null;

  // ── auth: a valid JWT is required for everything ─────────────────────────
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return { error: "unauthorized" };
  const userClient = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: auth } = await userClient.auth.getUser();
  const user = auth?.user;
  if (!user) return { error: "unauthorized" };

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // ── usage: report today's spend vs the caller's daily budget ─────────────
  // No model call, no charge: a read of the atomic counter (agent_usage has no client RLS policy, so use the admin client).
  // `used` is clamped to `limit` for display (the counter climbs past the cap on rejections). Drives the usage ring.
  if (action === "usage") {
    const day = new Date().toISOString().slice(0, 10);
    const [usageRes, { dailyLimit: limit }] = await Promise.all([
      admin.from("agent_usage").select("count").eq("user_id", user.id).eq("day", day).maybeSingle(),
      getEntitlement(admin, user.id, user.created_at),
    ]);
    if (usageRes.error) throw usageRes.error;
    return { used: Math.min(usageRes.data?.count ?? 0, limit), limit };
  }

  // ── result: recover an already-completed round, no model call, no charge ─
  // Replays the stored response of the round stamped with this requestId after re-checking the trajectory is the caller's.
  // `found: false` means not (yet) there: the round may still be running, so the client polls briefly.
  if (action === "result") {
    if (!requestId) return { error: "requestId is required" };
    const { data: round, error: roundErr } = await admin.from("agent_rounds")
      .select("response, trajectory_id")
      .eq("client_request_id", requestId).maybeSingle();
    // A failed read is "not yet" too, so the client keeps polling instead of giving up.
    if (roundErr) console.error("coach-agent: result round read failed", roundErr);
    if (roundErr || !round?.response) return { found: false };
    const { data: traj, error: trajErr } = await admin.from("agent_trajectories")
      .select("id").eq("id", round.trajectory_id).eq("user_id", user.id).maybeSingle();
    if (trajErr) console.error("coach-agent: result trajectory read failed", trajErr);
    if (trajErr || !traj) return { found: false };
    return { found: true, ...round.response };
  }

  // ── confirm: no model call, no rate-limit charge ─────────────────────────
  if (action === "confirm") {
    const trajectoryId = String(body.trajectoryId ?? "");
    const { data: traj, error: trajErr } = await admin.from("agent_trajectories")
      .select("id, status").eq("id", trajectoryId).eq("user_id", user.id).maybeSingle();
    if (trajErr) throw trajErr;
    if (!traj) return { error: "trajectory not found", code: "TRAJECTORY_NOT_FOUND" };
    if (traj.status !== "open") return { error: `trajectory is ${traj.status}`, code: "TRAJECTORY_CLOSED" };
    const { data: round, error: roundErr } = await admin.from("agent_rounds")
      .select("id, proposed_plan, input_context").eq("trajectory_id", trajectoryId)
      .eq("outcome", "proposed").order("round_index", { ascending: false })
      .limit(1).maybeSingle();
    if (roundErr) throw roundErr;
    if (!round) return { error: "no open proposal to confirm", code: "NO_OPEN_PROPOSAL" };
    // Belt and braces: never commit a plan that no longer validates. Scored
    // against the round's own `today`, not now: a proposal confirmed after
    // midnight must be judged by the clock it was built under, or a week that
    // elapsed in between changes which rules apply to it.
    const check = validatePlan(round.proposed_plan, {
      baseline: round.input_context?.plan,
      today: round.input_context?.today,
    });
    if (!check.ok) return { error: "proposal failed validation", detail: formatValidation(check), code: "PROPOSAL_INVALID" };
    await admin.from("agent_rounds").update({ outcome: "accepted" }).eq("id", round.id);
    await admin.from("agent_trajectories")
      .update({ status: "accepted", updated_at: new Date().toISOString() }).eq("id", trajectoryId);
    return { plan: round.proposed_plan, baseline: round.input_context?.plan };
  }

  // ── propose / critique / review: model-calling rounds ────────────────────
  // A review is a propose whose report the app writes: premium only, one per runner per week, never charged.
  const isReview = action === "review";
  const message = isReview ? WEEKLY_REVIEW_REPORT : String(body.message ?? "").trim();
  if (!message) return { error: "message is required" };
  if (message.length > MESSAGE_MAX_CHARS) return { error: "message is too long", code: "MESSAGE_TOO_LONG" };

  const today = new Date().toISOString().slice(0, 10);

  // The plan + run history come from the user's own app_state blob (RLS via
  // the caller's JWT) — the server-side source of truth, not the request body.
  // The daily budget (env default or per-user override) is fetched in parallel
  // so exposing it adds no latency to the hot path.
  const [stateResult, { dailyLimit, premium }] = await Promise.all([
    userClient.from("app_state").select("data").eq("user_id", user.id).maybeSingle(),
    getEntitlement(admin, user.id, user.created_at),
  ]);
  if (isReview && !premium) return { error: "the weekly review is a premium feature", code: "PREMIUM_REQUIRED" };
  if (stateResult.error) throw stateResult.error;
  const blob = stateResult.data?.data ?? {};
  const plan = blob.rc_plan;
  const settings = blob.rc_settings ?? {};
  const userContext = cleanUserContext(blob.rc_user_context);
  if (!plan?.weeks?.length) return { error: "no training plan to adjust — build one first", code: "NO_PLAN" };
  if (JSON.stringify(plan).length > PLAN_MAX_BYTES) return { error: "training plan is too large for the coach", code: "PLAN_TOO_LARGE" };
  // `id` + `hasDetail` give the model a handle for get_run_detail (and tell it
  // which runs have any detail to fetch) — no other fields leak into context.
  const recentRuns = (blob.rc_runs ?? []).slice(0, 30).map((r: Record<string, unknown>) => ({
    id: shortStr(r.id, 64) ?? finite(r.id), date: shortStr(r.date, 10), type: shortStr(r.type, 16),
    km: finite(r.km), durationSec: finite(r.durationSec), hr: finite(r.hr), effort: finite(r.effort),
    hasDetail: Boolean(r.routeId || r.hrRouteId),
  }));
  // Per-user daily budget; charge after cheap validation and before any trajectory mutation. The increment is atomic
  // (SQL function) so concurrent requests can't slip past. Returns post-charge usage either way (clamped to the limit
  // on rejection) so the client's ring reflects this send.
  const checkRateLimit = async (): Promise<{ error?: string; usage: { used: number; limit: number } }> => {
    const { data: count, error: usageErr } = await admin.rpc("increment_agent_usage", {
      p_user_id: user.id, p_day: today,
    });
    if (usageErr) throw usageErr;
    return count > dailyLimit
      ? { error: "daily coach limit reached — try again tomorrow", usage: { used: dailyLimit, limit: dailyLimit } }
      : { usage: { used: count, limit: dailyLimit } };
  };

  let trajectoryId: string;
  let usage: { used: number; limit: number } | undefined;
  let history: unknown[] = [];
  let roundIndex = 0;
  let report = message;
  let reportLabel: string | undefined = isReview ? WEEKLY_REVIEW_LABEL : undefined;
  let baselinePlan = plan;
  let workingPlan = plan;

  const week = isReview ? reviewWeek(body.week, today) : null;
  if (isReview) {
    const { data: prior, error: priorErr } = await admin.from("agent_trajectories")
      .select("id, status, created_at").eq("user_id", user.id).eq("review_week", week).maybeSingle();
    if (priorErr) throw priorErr;
    if (prior) {
      const { data: rounds, error: roundsErr } = await admin.from("agent_rounds")
        .select("round_index, response, baseline:input_context->plan").eq("trajectory_id", prior.id)
        .order("round_index", { ascending: true });
      if (roundsErr) throw roundsErr;
      const r0 = rounds?.[0];
      if (r0?.response) {
        // Its proposal is only still confirmable as shown while nothing has moved since: the conversation is
        // open with no later round, and the plan is the one it was written against. Otherwise the text alone.
        const live = prior.status === "open" && rounds.length === 1 && planSignature(plan) === planSignature(r0.baseline);
        return live ? r0.response : { ...r0.response, changed: false, proposedPlan: undefined, trajectoryId: null, trajectoryClosed: true };
      }
      if (Date.now() - Date.parse(prior.created_at) < REVIEW_PENDING_MS) {
        return { error: "this week's review is still being written", code: "REVIEW_PENDING" };
      }
      // A second attempt at the same week is charged like a conversation, so a review that keeps failing is bounded.
      const rl = await checkRateLimit();
      if (rl.error) return { error: rl.error, code: "RATE_LIMIT", usage: rl.usage };
      const { error: delErr } = await admin.from("agent_trajectories").delete().eq("id", prior.id);
      if (delErr) throw delErr;
    }
  }

  if (action === "propose" || isReview) {
    if (!isReview) {
      const rl = await checkRateLimit();
      if (rl.error) return { error: rl.error, code: "RATE_LIMIT", usage: rl.usage };
      usage = rl.usage;
    }
    const { data: traj, error } = await admin.from("agent_trajectories")
      .insert(isReview ? { user_id: user.id, review_week: week } : { user_id: user.id }).select("id").single();
    // 23505: a concurrent request already opened this week's review.
    if (isReview && error?.code === "23505") return { error: "this week's review is still being written", code: "REVIEW_PENDING" };
    if (error) throw error;
    trajectoryId = traj.id;
    // One live conversation at a time: anything else still open is now abandoned
    // (feedback given but never accepted — a distinct fate in the metrics).
    await admin.from("agent_trajectories")
      .update({ status: "abandoned", updated_at: new Date().toISOString() })
      .eq("user_id", user.id).eq("status", "open").neq("id", trajectoryId);
  } else {
    trajectoryId = String(body.trajectoryId ?? "");
    const { data: traj, error: trajErr } = await admin.from("agent_trajectories")
      .select("id, status").eq("id", trajectoryId).eq("user_id", user.id).maybeSingle();
    if (trajErr) throw trajErr;
    if (!traj) return { error: "trajectory not found", code: "TRAJECTORY_NOT_FOUND" };
    if (traj.status !== "open") return { error: `trajectory is ${traj.status}`, code: "TRAJECTORY_CLOSED" };
    const { data: rounds, error } = await admin.from("agent_rounds")
      .select("round_index, user_feedback, rationale, tool_calls, outcome")
      .eq("trajectory_id", trajectoryId).order("round_index", { ascending: true });
    if (error) throw error;
    history = rounds ?? [];
    roundIndex = history.length;
    // Round 0's report anchors the conversation; fetch only that row's input_context.
    const { data: r0, error: r0Err } = await admin.from("agent_rounds")
      .select("input_context").eq("trajectory_id", trajectoryId).eq("round_index", 0).maybeSingle();
    if (r0Err) throw r0Err;
    report = r0?.input_context?.report ?? message;
    reportLabel = r0?.input_context?.reportLabel;
    baselinePlan = r0?.input_context?.plan ?? plan;
    // Critiques edit the latest open proposal, not the persisted app_state
    // plan, so steering an open adjustment does not drop earlier edits.
    const { data: latestProposal, error: latestErr } = await admin.from("agent_rounds")
      .select("proposed_plan").eq("trajectory_id", trajectoryId).eq("outcome", "proposed")
      .order("round_index", { ascending: false }).limit(1).maybeSingle();
    if (latestErr) throw latestErr;
    workingPlan = latestProposal?.proposed_plan ?? baselinePlan;
    const rl = await checkRateLimit();
    if (rl.error) return { error: rl.error, code: "RATE_LIMIT", usage: rl.usage };
    usage = rl.usage;
  }

  // Derived runner age for the model's context: birthYear wins, legacy static
  // `age` is the fallback, implausible values (outside 10..90) read as unknown.
  // Keep in sync with runnerAge in src/utils/hr.ts (Deno can't import it).
  const yearNow = Number(today.slice(0, 4));
  const birthYear = Number(settings.birthYear) || 0;
  const byAge = yearNow - birthYear;
  const legacyAge = Number(settings.age) || 0;
  const runnerAge = birthYear && byAge >= 10 && byAge <= 90 ? byAge
    : legacyAge >= 10 && legacyAge <= 90 ? legacyAge : null;

  // Single goal shape for every consumer (buildMessages' prompt text AND
  // assessGoalFeasibility's tool result) — was previously duplicated at a
  // nested `goal.*` and a flat top level, which could silently drift apart.
  const context = {
    plan: workingPlan,
    recentRuns,
    today,
    report,
    reportLabel,
    runnerAge,
    trainingLevel: typeof settings.trainingLevel === "string" ? settings.trainingLevel : null,
    goal: {
      raceDate: settings.raceDate || workingPlan.raceDate,
      distanceKm: Number(settings.distanceKm || workingPlan.distanceKm),
      goalSec: Number(settings.goalSec || workingPlan.goalSec) || null,
      // A plan with no race says what it is for instead (engine.mjs GOAL line).
      kind: goalKind(workingPlan),
      target: workingPlan.goal?.target ?? null,
    },
    // Where the runner stands after the race (null while heading for it).
    raceStatus: raceStatus(
      { plan: workingPlan, settings, participations: blob.rc_races?.participations, runs: blob.rc_runs },
      today, settings.goalSec,
    ),
    userContext,
    targetPace: workingPlan.targetPace,
    // Reply-language preference from the synced settings blob (validated to the
    // supported set); the engine steers only the model's prose, not tool I/O.
    replyLanguage: settings.language === "es" || settings.language === "fr" ? settings.language : "en",
  };

  const { model, callModel: rawCallModel } = makeCallModel(context, message);
  // Counted so a round that fails AFTER a billed model answer is never refunded.
  let modelAnswers = 0;
  // deno-lint-ignore no-explicit-any
  const callModel = async (messages: any[], tools: any[]) => {
    const resp = await rawCallModel(messages, tools);
    modelAnswers++;
    return resp;
  };
  // get_run_detail's data access: resolve the run in the user's own blob, read its run_routes row through the
  // RLS-scoped userClient, collapse to a coordinate-free digest (runDigest.mjs); raw GPS and the full HR stream
  // never reach the model. Never throws: any miss or DB error becomes { unavailable }.
  const fetchRunDetail = async (runId: string) => {
    try {
      const run = (blob.rc_runs ?? []).find((r: Record<string, unknown>) => r.id === runId);
      const routeId = (run?.routeId ?? run?.hrRouteId) as string | undefined;
      if (!run || !routeId) return { unavailable: "no detailed recording for this run" };
      const { data, error } = await userClient.from("run_routes")
        .select("points, stats").eq("id", routeId).maybeSingle();
      if (error || !data) return { unavailable: "no detailed recording for this run" };
      // A row can exist with nothing usable in it (empty points, no HR
      // samples) — answer as unavailable so it doesn't consume one of the
      // round's fetch-budget slots as a "successful" digest.
      const points = Array.isArray(data.points) ? data.points : [];
      const hrSamples = (data.stats as Record<string, unknown> | null)?.hrSamples;
      if (!points.length && !(Array.isArray(hrSamples) && hrSamples.length)) {
        return { unavailable: "no detailed data recorded for this run" };
      }
      return buildRunDigest({ run, points, stats: data.stats ?? {}, settings });
    } catch {
      return { unavailable: "run detail temporarily unavailable" };
    }
  };
  let result;
  try {
    result = await generateProposal({
      baseline: baselinePlan,
      context,
      history,
      message: action === "critique" ? message : null,
      callModel,
      fetchRunDetail,
    });
  } catch (err) {
    // The model never answered (outage, exhausted credits): the runner got nothing, so it costs them nothing.
    if (modelAnswers === 0 && !isReview) {
      await refundUsage(admin, user.id, today).catch((e) => console.error("coach-agent: usage refund failed", e));
    }
    // A review the model never answered must not hold the week's one slot. One it did answer
    // keeps its row, so the retry waits out REVIEW_PENDING_MS and is charged.
    if (isReview && modelAnswers === 0) {
      const { error: delErr } = await admin.from("agent_trajectories").delete().eq("id", trajectoryId);
      if (delErr) console.error("coach-agent: failed review cleanup", delErr);
    }
    throw err;
  }

  const failed = result.status === "no_valid_adjustment";
  // A failed round closes the WHOLE trajectory only when there is no earlier valid proposal (round 0). A failed
  // CRITIQUE (roundIndex > 0) leaves it open, the prior "proposed" round untouched, so the user can still confirm
  // the last adjustment that validated.
  const trajectoryClosed = failed && roundIndex === 0;
  // The exact body this round will answer with — built BEFORE the round is
  // logged so it can be stored on the row verbatim, letting the `result`
  // action replay it if the streamed response never reaches the client.
  const memorySuggestions = (result.memorySuggestions ?? [])
    .map((s: { text: string }, i: number) => ({ id: `${trajectoryId}:${roundIndex}:mem:${i}`, text: s.text }));
  const responseBody = failed
    ? {
      trajectoryId, roundIndex, status: "no_valid_adjustment", trajectoryClosed,
      rationale: result.rationale ||
        "I couldn't find an adjustment that keeps your plan safe — nothing was changed.",
      memorySuggestions,
      usage,
    }
    : {
      trajectoryId, roundIndex, status: "proposed",
      changed: result.changed,
      // Never surface an empty bubble: the engine guarantees text on the
      // truncation path, but a round that ends on tool calls alone can still
      // land here with nothing said.
      rationale: result.rationale ||
        "I've adjusted your plan — take a look at the changes below and confirm if they look right.",
      proposedPlan: result.plan,
      memorySuggestions,
      warnings: result.validation.warnings,
      usage,
    };
  // Log EVERY round, including failures — the audit log is the eval dataset.
  if (!failed && roundIndex > 0) {
    await admin.from("agent_rounds").update({ outcome: "superseded" })
      .eq("trajectory_id", trajectoryId).eq("outcome", "proposed");
  }
  const { error: roundErr } = await admin.from("agent_rounds").insert({
    trajectory_id: trajectoryId,
    round_index: roundIndex,
    user_feedback: action === "critique" ? message : null,
    tool_calls: result.toolCalls,
    rationale: result.rationale || null,
    proposed_plan: failed ? context.plan : result.plan,
    input_context: {
      report, ...(reportLabel ? { reportLabel } : {}), goal: context.goal, today, recentRuns, userContext, trainingLevel: context.trainingLevel,
      raceStatus: context.raceStatus,
      baselinePlan, planSeenByModel: workingPlan,
      memorySuggestions: result.memorySuggestions ?? [],
      // Digests the model fetched via get_run_detail — part of what it saw,
      // so they belong in the audit snapshot (each is ~1-2KB, max 3/round).
      fetchedRunDetails: result.runDetailFetches ?? [],
      // Back-compat for existing confirm/client validation callers.
      plan: baselinePlan,
    },
    model,
    input_tokens: result.usage.input_tokens,
    output_tokens: result.usage.output_tokens,
    outcome: failed ? "invalid" : "proposed",
    client_request_id: requestId,
    response: responseBody,
  });
  if (roundErr) throw roundErr;
  await admin.from("agent_trajectories")
    .update({
      status: trajectoryClosed ? "no_valid_adjustment" : "open",
      updated_at: new Date().toISOString(),
    })
    .eq("id", trajectoryId);

  return responseBody;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      // First padding byte at t=0, not after one interval: it forces headers +
      // a body byte onto the wire immediately, so an intermediary never sees a
      // "started but silent" response during the model call.
      controller.enqueue(encoder.encode(" "));
      const keepAlive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(" "));
        } catch {
          // Stream already closed (response finished); nothing to pad.
        }
      }, KEEPALIVE_INTERVAL_MS);

      handle(req)
        .catch((err) => {
          console.error("coach-agent error", err);
          return { error: "coach unavailable — try again in a moment", code: "COACH_UNAVAILABLE" };
        })
        .then((responseBody) => {
          clearInterval(keepAlive);
          try {
            controller.enqueue(encoder.encode(JSON.stringify(responseBody)));
            controller.close();
          } catch {
            // Connection already gone — the round is persisted with its
            // response body, so the client recovers it via `result`.
          }
        });
    },
  });

  // Status is always 200: the body carries the real outcome (see `handle`'s
  // doc comment above) because streaming means headers must go out before
  // that outcome is known.
  return new Response(stream, { headers: { ...CORS, "Content-Type": "application/json" } });
});
