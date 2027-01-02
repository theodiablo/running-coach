// admin: the admin panel's one door (docs/admin-panel.md). A fixed list of named actions behind a gate checked here:
// a verified session of an ADMIN_USER_ID account that gave this function a recent authenticator code
// (ADMIN_TOTP_SECRET), behind a captcha (ADMIN_TURNSTILE_SECRET). Everyone else gets the same 403. Every write is recorded in admin_audit before it runs.

import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { estimateCost } from "../_shared/adminMetrics.ts";
import {
  CODE_TRY_WINDOW_SEC, adminIds, allowedOrigin, captchaPassed, checkAdmin, codeState, isUuid, matchTotp, parseCrawlKey, parseEditionFix, parseId, parseNote, parseRaceFix, parseRange, parseSeen, takeCodeTry, totpKey,
} from "../_shared/adminPanel.ts";
import { canSendEmail, emailMaintainer } from "../_shared/sesEmail.ts";

const ADMIN_IDS = adminIds(Deno.env.get("ADMIN_USER_ID"));
const TOTP_KEY = totpKey(Deno.env.get("ADMIN_TOTP_SECRET"));
const TURNSTILE_SECRET = Deno.env.get("ADMIN_TURNSTILE_SECRET") ?? "";
// Local development only (e.g. http://localhost:5174). Unset in production.
const DEV_ORIGIN = Deno.env.get("ADMIN_PANEL_DEV_ORIGIN") ?? "";
const MAX_BODY = 16 * 1024;

const admin = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = (origin: string | null): Record<string, string> => ({
  ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "7200",
  Vary: "Origin",
});

class Refused extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail?: string) { super(code); }
}
const bad = (detail: string) => new Refused(400, "bad_request", detail);

type Caller = { userId: string; sessionId: string };
type Db = ReturnType<typeof admin>;

async function rpc(db: Db, fn: string, args?: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args);
  if (error) {
    // A rule the maintainer's own input broke (a check, a missing row): say which, it is their data.
    if (/^(P000[12]|22|23)/.test(error.code ?? "")) throw new Refused(409, "rejected", error.message);
    throw error;
  }
  return data;
}

async function audit(db: Db, who: Caller, action: string, target: string | null, detail?: unknown) {
  const { error } = await db.from("admin_audit").insert({
    user_id: who.userId, session_id: who.sessionId, action, target: target?.slice(0, 300) ?? null, detail: detail ?? null,
  });
  if (error) throw error;
}

const withCost = (m: { coach?: { tokens?: unknown } } | null) =>
  m ? { ...m, coach: { ...m.coach, cost: estimateCost(m.coach?.tokens) } } : m;

// The authenticator step. A right code opens this session for MAX_CODE_AGE_SEC; a session's first one is
// recorded and mailed, so a sign-in the maintainer did not make is heard about. A code works once.
async function unlock(db: Db, who: Caller, code: unknown, captcha: unknown) {
  // Before the attempt is counted: a failed check does not use up a try.
  if (!await captchaPassed(TURNSTILE_SECRET, captcha)) {
    if (!TURNSTILE_SECRET) console.error("ADMIN_TURNSTILE_SECRET is not set");
    throw new Refused(403, "captcha_failed");
  }
  const since = new Date(Date.now() - CODE_TRY_WINDOW_SEC * 1000).toISOString();
  const tries = async () => {
    const { count, error } = await db.from("admin_audit").select("id", { count: "exact", head: true })
      .eq("action", "code.try").eq("user_id", who.userId).gte("at", since);
    // No count is not zero: an unreadable limit must not open the door.
    if (error || count === null) throw error ?? new Error("no attempt count");
    return count;
  };
  if (!await takeCodeTry(tries, () => audit(db, who, "code.try", null))) throw new Refused(429, "too_many");

  const step = await matchTotp(TOTP_KEY!, code, Math.floor(Date.now() / 1000));
  const { error: saved } = step === null ? { error: { code: "bad" } } : await db.from("admin_unlocks")
    .upsert({ session_id: who.sessionId, user_id: who.userId, at: new Date().toISOString(), step }, { onConflict: "session_id" });
  // 23505: that code was already used, here or by another session.
  if (saved && saved.code !== "bad" && saved.code !== "23505") throw saved;
  if (saved) {
    await audit(db, who, "code.fail", null);
    throw new Refused(403, "bad_code");
  }

  const { error: failed } = await db.from("admin_audit")
    .insert({ user_id: who.userId, session_id: who.sessionId, action: "session.start" });
  if (failed && failed.code !== "23505") throw failed;
  if (!failed) {
    const sent = canSendEmail() && await emailMaintainer(
      "Running Coach admin: new sign-in",
      `A new session opened the admin panel at ${new Date().toISOString()}.\n\nIf this was not you: unset ADMIN_USER_ID first, then sign out everywhere, change your password and replace ADMIN_TOTP_SECRET (docs/admin-panel.md).`,
    ).catch(() => false);
    if (!sent) console.error("admin sign-in mail not sent");
  }
  return { ok: true };
}

// When this session last gave a code, in epoch seconds.
async function unlockedAt(db: Db, who: Caller): Promise<number | null> {
  const { data, error } = await db.from("admin_unlocks").select("at")
    .eq("session_id", who.sessionId).eq("user_id", who.userId).limit(1);
  if (error) throw error;
  return data?.[0] ? Date.parse(data[0].at) / 1000 : null;
}

async function metrics(db: Db, body: Record<string, unknown>) {
  const range = parseRange(body.from, body.to);
  const prev = body.prevFrom === undefined ? null : parseRange(body.prevFrom, body.prevTo);
  if (!range || (body.prevFrom !== undefined && !prev)) throw bad("dates");
  const [current, previous, now] = await Promise.all([
    rpc(db, "admin_metrics_range", { p_from: range.from, p_to: range.to }),
    prev ? rpc(db, "admin_metrics_range", { p_from: prev.from, p_to: prev.to }) : null,
    rpc(db, "admin_metrics"),
  ]);
  const tokens = now?.coach?.tokens ?? {};
  return {
    current: withCost(current),
    previous: withCost(previous),
    now: { ...now, coach: { ...now?.coach, cost: Object.fromEntries(Object.entries(tokens).map(([w, t]) => [w, estimateCost(t)])) } },
  };
}

async function raceVerify(db: Db, who: Caller, body: Record<string, unknown>) {
  const slug = body.slug == null ? null : parseId(body.slug);
  const editionId = body.editionId == null ? null : parseId(body.editionId);
  const item = body.item == null ? null : parseCrawlKey(body.item);
  const race = parseRaceFix(body.race), edition = parseEditionFix(body.edition), note = parseNote(body.note);
  const seen = parseSeen(body.seen);
  // What was on screen comes along, so a row its owner edited meanwhile is refused.
  if (!seen || (slug && !seen.race) || (editionId && !seen.edition)) throw bad("seen");
  if ((body.slug != null && !slug) || (body.editionId != null && !editionId) || (body.item != null && !item) ||
      !race || !edition || note === null) throw bad("fields");
  await audit(db, who, "race.verify", slug ?? editionId ?? item?.source_key ?? null, { editionId, item, race, edition, note });
  return rpc(db, "admin_race_verify", {
    p_slug: slug, p_edition_id: editionId, p_race: race, p_edition: edition, p_item: item, p_note: note, p_seen: seen,
  });
}

async function raceReject(db: Db, who: Caller, body: Record<string, unknown>) {
  const slug = body.slug == null ? null : parseId(body.slug);
  const editionId = body.editionId == null ? null : parseId(body.editionId);
  const item = body.item == null ? null : parseCrawlKey(body.item);
  const note = parseNote(body.note);
  if ((body.slug != null && !slug) || (body.editionId != null && !editionId) || (body.item != null && !item) ||
      note === null) throw bad("fields");
  await audit(db, who, "race.reject", slug ?? editionId ?? item?.source_key ?? null, { editionId, item, note });
  return rpc(db, "admin_race_reject", { p_slug: slug, p_edition_id: editionId, p_item: item, p_note: note });
}

async function reportResolve(db: Db, who: Caller, body: Record<string, unknown>) {
  if (!isUuid(body.id) || typeof body.takedown !== "boolean") throw bad("fields");
  await audit(db, who, body.takedown ? "card.takedown" : "report.dismiss", body.id);
  return rpc(db, "admin_report_resolve", { p_id: body.id, p_takedown: body.takedown });
}

async function auditList(db: Db) {
  const { data, error } = await db.from("admin_audit")
    .select("at, action, target, session_id").order("at", { ascending: false }).limit(200);
  if (error) throw error;
  // The session id is a handle, not a secret, but its tail is all the screen needs.
  return (data ?? []).map((r) => ({ at: r.at, action: r.action, target: r.target, session: r.session_id?.slice(-4) ?? null }));
}

async function run(db: Db, who: Caller, body: Record<string, unknown>) {
  switch (body.action) {
    case "session": return { ok: true };
    case "metrics": return metrics(db, body);
    case "races": return rpc(db, "admin_race_queue");
    case "race.verify": return raceVerify(db, who, body);
    case "race.reject": return raceReject(db, who, body);
    case "reports": return rpc(db, "admin_reports");
    case "report.resolve": return reportResolve(db, who, body);
    case "audit": return auditList(db);
    default: throw bad("action");
  }
}

Deno.serve(async (req) => {
  const origin = allowedOrigin(req.headers.get("Origin"), DEV_ORIGIN);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status, headers: { ...cors(origin), "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  // A browser on any other site is refused before anything is read; curl sends no Origin and meets the gate.
  if (req.method !== "POST" || (req.headers.has("Origin") && !origin)) return json({ error: "forbidden" }, 403);

  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!ADMIN_IDS.length || !TOTP_KEY || !jwt) return json({ error: "forbidden" }, 403);
    const db = admin();
    const { data, error } = await db.auth.getUser(jwt);
    if (error || !data?.user) return json({ error: "forbidden" }, 403);
    const gate = checkAdmin({ userId: data.user.id, jwt, ids: ADMIN_IDS });
    if ("reason" in gate) return json({ error: gate.reason }, 403);

    const raw = await req.text();
    if (raw.length > MAX_BODY) return json({ error: "bad_request" }, 400);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json({ error: "bad_request" }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "bad_request" }, 400);

    const who = { userId: data.user.id, sessionId: gate.sessionId };
    const req_ = body as Record<string, unknown>;
    if (req_.action === "unlock") return json({ data: await unlock(db, who, req_.code, req_.captcha) });
    const state = codeState(await unlockedAt(db, who), Math.floor(Date.now() / 1000));
    if (state !== "ok") return json({ error: state }, 403);
    return json({ data: await run(db, who, req_) });
  } catch (err) {
    if (err instanceof Refused) return json({ error: err.code, detail: err.detail }, err.status);
    console.error("admin error", err);
    return json({ error: "internal" }, 500);
  }
});
