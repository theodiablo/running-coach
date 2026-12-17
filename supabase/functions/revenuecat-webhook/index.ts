// revenuecat-webhook: the single automated writer of profiles.premium_until / premium_since (verify_jwt = false).
// Header auth is constant-time. Content problems answer 200, our own failures 5xx so RevenueCat retries.
// The event is only a trigger: each affected user's state is re-read from RevenueCat's REST API and written whole.
// Docs: docs/monetization.md ("The purchase flow").

import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { entitlementFromSubscriber, parseEvent, premiumWrite } from "../_shared/revenuecat.mjs";

const WEBHOOK_AUTH = Deno.env.get("REVENUECAT_WEBHOOK_AUTH");
const ENTITLEMENT_ID = Deno.env.get("REVENUECAT_ENTITLEMENT_ID") || "premium";
const API_KEY = Deno.env.get("REVENUECAT_API_KEY");
const APPLY_SANDBOX = Deno.env.get("REVENUECAT_APPLY_SANDBOX") === "true";
const MAX_BODY_BYTES = 256 * 1024;
const RC_TIMEOUT_MS = 8000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ok = (body: unknown = { ok: true }) => json(200, body);

async function sameSecret(given: string): Promise<boolean> {
  if (!WEBHOOK_AUTH || !given) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(WEBHOOK_AUTH)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

type Db = { code?: string } | null;
// Migration not landed yet: tell RevenueCat to retry later instead of dropping the event.
const schemaMissing = (e: Db) => !!e && (e.code === "42P01" || e.code === "PGRST205");

async function existingProfiles(admin: SupabaseClient, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { data, error } = await admin.from("profiles").select("id").in("id", ids);
  if (error) throw error;
  const have = new Set((data || []).map((r: { id: string }) => r.id));
  return ids.filter((id) => have.has(id));
}

class RcError extends Error {
  constructor(public code: string) { super(code); }
}

// 404 = unknown subscriber; anything else off-nominal throws so RevenueCat retries.
async function fetchSubscriber(id: string): Promise<{ json: unknown } | { notFound: true }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), RC_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${API_KEY}`, Accept: "application/json" },
      signal: ctl.signal,
    });
    if (res.status === 404) { await res.body?.cancel(); return { notFound: true }; }
    if (!res.ok) { await res.body?.cancel(); throw new RcError(`rc_http_${res.status}`); }
    try { return { json: await res.json() }; } catch { throw new RcError("rc_bad_json"); }
  } catch (err) {
    if (err instanceof RcError) throw err;
    throw new RcError((err as Error)?.name === "AbortError" ? "rc_timeout" : "rc_network");
  } finally {
    clearTimeout(timer);
  }
}

async function hadAppliedEvent(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin.from("entitlement_events").select("id")
    .eq("user_id", userId).eq("applied", true).limit(1);
  if (error) throw error;
  return !!data && data.length > 0;
}

// Re-reads one user's subscriber state and writes it whole. Returns true when a profile row was written.
async function syncUser(admin: SupabaseClient, userId: string): Promise<boolean> {
  const got = await fetchSubscriber(userId);
  const state = "notFound" in got
    ? ((await hadAppliedEvent(admin, userId)) ? { status: "absent" } : null)
    : entitlementFromSubscriber(got.json, ENTITLEMENT_ID, Date.now());
  if (!state || state.status === "malformed") {
    if (state) throw new RcError("rc_malformed");
    return false;
  }
  const { data: prof, error: profErr } = await admin.from("profiles")
    .select("premium_until, premium_since").eq("id", userId).maybeSingle();
  if (profErr) throw profErr;
  if (!prof) return false;
  const curMs = prof.premium_until ? Date.parse(prof.premium_until) : NaN;
  const now = Date.now();
  const w = premiumWrite({ premiumUntilMs: Number.isFinite(curMs) ? curMs : null, premiumSince: prof.premium_since }, state, now);
  if (!w) return false;
  const patch: Record<string, string> = { premium_until: new Date(w.premiumUntilMs).toISOString() };
  if (w.setSince) patch.premium_since = new Date(now).toISOString();
  const { error: updErr } = await admin.from("profiles").update(patch).eq("id", userId);
  if (updErr) throw updErr;
  return true;
}

Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    // Dormant until configured: with verify_jwt off, anything else would be an unauthenticated write path.
    if (!WEBHOOK_AUTH || !API_KEY) return json(503, { error: "not configured" });
    if (req.method !== "POST") return json(405, { error: "method" });
    if (!(await sameSecret(req.headers.get("authorization") || ""))) return json(401, { error: "unauthorized" });

    if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) return json(413, { error: "too large" });
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return json(413, { error: "too large" });
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* not JSON: nothing to act on */ }
    const ev = parseEvent(body);
    if (!ev) return ok({ ignored: "malformed" });

    const users = await existingProfiles(admin, ev.affectedIds);
    const [userId = null] = await existingProfiles(admin, ev.candidateUserIds);

    const { error: insErr } = await admin.from("entitlement_events").insert({
      event_id: ev.eventId,
      user_id: userId ?? users[0] ?? null,
      type: ev.type,
      product_id: ev.productId,
      store: ev.store,
      period_type: ev.periodType,
      environment: ev.environment,
      event_at: new Date(ev.eventAtMs).toISOString(),
      expiration_at: ev.expirationAtMs === null ? null : new Date(ev.expirationAtMs).toISOString(),
    });
    if (insErr) {
      if (schemaMissing(insErr)) return json(503, { error: "schema not ready" });
      if (insErr.code !== "23505") throw insErr;
      // Duplicate: acknowledged only once it was fully processed; otherwise this redelivery finishes it.
      const { data: prior, error: priorErr } = await admin.from("entitlement_events")
        .select("processed_at").eq("event_id", ev.eventId).maybeSingle();
      if (priorErr) throw priorErr;
      if (prior?.processed_at) return ok({ duplicate: true });
    }

    // Only PRODUCTION triggers a sync; TEST and unknown environments are recorded, never acted on.
    const live = ev.type !== "TEST" && (ev.environment === "PRODUCTION" || (ev.environment === "SANDBOX" && APPLY_SANDBOX));
    let applied = false;
    if (live) {
      for (const id of users) if (await syncUser(admin, id)) applied = true;
    }

    const { error: doneErr } = await admin.from("entitlement_events")
      .update({ applied, processed_at: new Date().toISOString() }).eq("event_id", ev.eventId);
    if (doneErr) throw doneErr;
    console.log(`revenuecat-webhook type=${ev.type} env=${ev.environment} users=${users.length} applied=${applied}`);
    return ok();
  } catch (err) {
    const e = err as { code?: string; name?: string } | null;
    console.error(`revenuecat-webhook error code=${e?.code ?? e?.name ?? "unknown"}`);
    return json(schemaMissing(e) ? 503 : 500, { error: "internal" });
  }
});
