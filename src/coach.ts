// Access module for the coach-agent edge function (mirrors src/races.ts /
// src/routes.ts: direct calls, not the db blob). The function reads the plan
// and run history from app_state server-side, so we flush the debounced blob
// first — otherwise the coach could reason over a stale plan.

import { supabase } from "./supabase";
import { flushNow } from "./db";
import { FunctionsHttpError, FunctionsFetchError, FunctionsRelayError } from "@supabase/supabase-js";
import { t } from "./i18n";
import { track } from "./telemetry";
import type { Plan } from "./types";
import { coerceAllowance, type CoachAllowance, type CoachUsage } from "./utils/coachUsage";

// A server-carried application error (rate limit, closed trajectory, …). Unlike
// a bare Error it preserves the stable `code` (so callers can react to
// TRAJECTORY_CLOSED etc.) and any `usage` the server attached (so the ring can
// update even on a RATE_LIMIT rejection). `message` is already localized.
export class CoachServerError extends Error {
  code?: string;
  usage?: CoachUsage;
  // "weekly_allowance" tells the free allowance apart from the daily safety cap (both are RATE_LIMIT).
  reason?: string;
  allowance?: CoachAllowance;
  constructor(message: string, code?: unknown, usage?: unknown, extra?: { reason?: unknown; allowance?: unknown }) {
    super(message);
    this.name = "CoachServerError";
    if (typeof code === "string") this.code = code;
    this.usage = coerceUsage(usage);
    if (typeof extra?.reason === "string") this.reason = extra.reason;
    this.allowance = coerceAllowance(extra?.allowance);
  }
}

// Accept a server `usage` payload only when both fields are finite numbers;
// anything else (old function, malformed) becomes undefined so the ring hides.
function coerceUsage(value: unknown): CoachUsage | undefined {
  if (value && typeof value === "object") {
    const { used, limit } = value as { used?: unknown; limit?: unknown };
    if (typeof used === "number" && Number.isFinite(used) && typeof limit === "number" && Number.isFinite(limit)) {
      return { used, limit };
    }
  }
  return undefined;
}

// Longer than normal Supabase calls because a cold coach-agent boot may need to
// start Deno and import the Anthropic SDK before it can send response headers.
const COACH_INVOKE_TIMEOUT_MS = 60000;

// Delivery recovery: a round can succeed server-side while the streamed response dies
// before reaching the phone. Each propose/critique carries a client requestId stamped on
// the logged round; on transport failure we poll the no-model `result` action for it,
// never re-running the model call. `found: false` = still running, so poll across the window.
const RESULT_POLL_INTERVAL_MS = 3000;
const RESULT_POLL_MAX_ATTEMPTS = 15;
// If the polls THEMSELVES keep failing at the transport level the device is
// genuinely offline — bail out early rather than spinning for the full window.
const RESULT_POLL_MAX_TRANSPORT_FAILURES = 3;
const RESULT_POLL_TIMEOUT_MS = 10000;

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

// Maps a functions.invoke() *transport* failure to a user-facing message.
// App-level failures (rate limit, etc.) reply 200 with `data.error` instead —
// this only fires for genuine transport problems (offline, relay down, edge
// platform 401/5xx); see recoverRound() below for the truncated-body case.
type CoachAction =
  | { action: "ping" }
  | { action: "propose"; message: string }
  | { action: "review"; week: string }
  | { action: "critique"; trajectoryId: string; message: string }
  | { action: "confirm"; trajectoryId: string };

export type CoachResponse = {
  error?: string;
  plan?: Plan;
  trajectoryId?: string;
  roundIndex?: number;
  text?: string;
  usage?: CoachUsage;
  allowance?: CoachAllowance;
  [key: string]: unknown;
};

function transportMessage(error: unknown) {
  if (error instanceof FunctionsFetchError) {
    // Fetch never completed — only true network drops say "offline"; a
    // client-side timeout/abort points at cold start / retry instead.
    const reason = error.context as { name?: string } | undefined;
    if (reason?.name === "TimeoutError" || reason?.name === "AbortError") {
      return t("coach.errors.transport.timeout");
    }
    return t("coach.errors.transport.offline");
  }
  if (error instanceof FunctionsRelayError) {
    return t("coach.errors.transport.timeout"); // retry usually lands on a warm isolate
  }
  if (error instanceof FunctionsHttpError) {
    const status = error.context?.status;
    if (status === 401 || status === 403) return t("coach.errors.transport.reauth"); // expired JWT
    return t("coach.errors.transport.timeout"); // boot ran long / timed out
  }
  return t("coach.errors.transport.unavailable");
}

// Localize a server-carried app error via its stable `code`, falling back to the
// server's English `error` text for any code we don't have a translation for
// (old clients / new codes stay readable rather than blank).
function serverMessage(data: { error?: string; code?: unknown; reason?: unknown }) {
  const fallback = data.error ?? t("coach.errors.transport.unavailable");
  const code = data.code === "RATE_LIMIT" && data.reason === "weekly_allowance" ? "RATE_LIMIT_WEEKLY" : data.code;
  return typeof code === "string"
    ? t(`coach.errors.server.${code}`, { defaultValue: fallback })
    : fallback;
}

// Poll the `result` action for a round whose response never arrived. Resolves
// with the recovered response, throws for a server-carried error (a real
// answer — surface it), or resolves null when recovery is exhausted (caller
// falls back to the original transport error message).
async function recoverRound(requestId: string): Promise<CoachResponse | null> {
  let transportFailures = 0;
  for (let attempt = 0; attempt < RESULT_POLL_MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(RESULT_POLL_INTERVAL_MS);
    const { data, error } = await supabase.functions.invoke("coach-agent", {
      body: { action: "result", requestId },
      timeout: RESULT_POLL_TIMEOUT_MS,
    });
    if (error) {
      if (++transportFailures >= RESULT_POLL_MAX_TRANSPORT_FAILURES) return null;
      continue;
    }
    transportFailures = 0;
    if (data?.error) throw new CoachServerError(serverMessage(data), data.code, data.usage, data);
    if (data?.found) {
      track("coach_round_recovered", { attempts: attempt + 1 });
      const recovered = { ...data } as CoachResponse & { found?: boolean };
      delete recovered.found;
      return recovered;
    }
    // found: false — round still running (or never logged); keep polling.
  }
  return null;
}

async function invoke(body: CoachAction): Promise<CoachResponse> {
  // confirm reads from agent_rounds (not app_state), so no flush needed —
  // and a flush failure must not block confirming an already-proposed plan.
  if (body.action !== "confirm") await flushNow();
  const requestId = body.action === "confirm" ? null : crypto.randomUUID();
  const { data, error } = await supabase.functions.invoke("coach-agent", {
    body: requestId ? { ...body, requestId } : body,
    timeout: COACH_INVOKE_TIMEOUT_MS,
  });
  if (error) {
    // Transport failure — but the round may have completed server-side.
    // Try to fetch the finished result before showing an error; only give
    // up if recovery is exhausted too.
    if (requestId) {
      const recovered = await recoverRound(requestId);
      if (recovered) return recovered;
    }
    throw new Error(transportMessage(error));
  }
  if (data?.error) throw new CoachServerError(serverMessage(data), data.code, data.usage, data);
  return data;
}

// Fire-and-forget cold-start warmer: the `ping` action returns before any auth/DB/model
// work, so the first real round lands on a warm isolate. Swallows every error, never
// blocks the UI.
export async function coachPing() {
  try {
    await supabase.functions.invoke("coach-agent", {
      body: { action: "ping" },
      timeout: COACH_INVOKE_TIMEOUT_MS,
    });
  } catch {
    // warming is an optimization, not a requirement — ignore all failures.
  }
}

// Today's coach spend vs the daily budget, for the usage ring. NOT routed through
// invoke(): that flushes app_state and polls `result` for ~45s on failure. Any failure
// (offline, old deployed function) resolves to null and the caller hides the ring.
export async function coachUsage(): Promise<CoachUsage | null> {
  try {
    const { data, error } = await supabase.functions.invoke("coach-agent", {
      body: { action: "usage" },
      timeout: COACH_INVOKE_TIMEOUT_MS,
    });
    if (error || !data || data.error) return null;
    const usage = coerceUsage(data);
    if (!usage) return null;
    const allowance = coerceAllowance(data.allowance);
    return allowance ? { ...usage, allowance } : usage;
  } catch {
    return null;
  }
}

export const coachPropose = (message: string) => invoke({ action: "propose", message });
export const coachCritique = (trajectoryId: string, message: string) => invoke({ action: "critique", trajectoryId, message });
export const coachConfirm = (trajectoryId: string) => invoke({ action: "confirm", trajectoryId });

// This week's review (premium; the server keeps one per week and replays it). Concurrent
// calls for the same week share one request.
const reviewsInFlight = new Map<string, Promise<CoachResponse>>();
export function coachReview(week: string): Promise<CoachResponse> {
  let pending = reviewsInFlight.get(week);
  if (!pending) {
    pending = invoke({ action: "review", week }).finally(() => reviewsInFlight.delete(week));
    reviewsInFlight.set(week, pending);
  }
  return pending;
}

// The post-run debrief (premium; docs/coach-agent.md "Post-run debrief"): the coach's two or three sentences
// on one just-saved run, or null. Never throws and never routes through invoke(): it flushes the blob (the
// server reads the saved run from it) but takes no recovery polls, and EVERY failure (offline, not premium,
// limit, model down) is the same silence, because the finish flow must never wait on or hear about it.
// One retry on a transport failure is free: a stored debrief replays with no model call.
export async function coachDebrief(runId: string): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await flushNow();
      const { data, error } = await supabase.functions.invoke("coach-agent", {
        body: { action: "debrief", runId },
        timeout: COACH_INVOKE_TIMEOUT_MS,
      });
      if (!error) {
        const text = !data?.error && typeof data?.text === "string" ? data.text.trim() : "";
        return text || null;
      }
    } catch {
      // fall through to the retry
    }
    if (attempt === 0) await sleep(2000);
  }
  return null;
}
