// Re-reads one user's entitlement from RevenueCat and writes profiles.premium_until whole.
// Shared by revenuecat-webhook (an event is the trigger) and premium-sync (the runner is). docs/monetization.md.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { entitlementFromSubscriber, premiumWrite } from "./revenuecat.mjs";

const ENTITLEMENT_ID = Deno.env.get("REVENUECAT_ENTITLEMENT_ID") || "premium";
const API_KEY = Deno.env.get("REVENUECAT_API_KEY");
const APPLY_SANDBOX = Deno.env.get("REVENUECAT_APPLY_SANDBOX") === "true";
const RC_TIMEOUT_MS = 8000;

export const rcConfigured = () => !!API_KEY;
export const applySandbox = () => APPLY_SANDBOX;

export class RcError extends Error {
  constructor(public code: string) { super(code); }
}

// GET creates an unknown customer (201, no entitlements); a 404 is kept as "unknown" all the same.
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

// Per-user proof that RevenueCat granted this account something: one marker row, written before the grant.
const grantId = (userId: string) => `grant:${userId}`;

async function wasGranted(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin.from("entitlement_events").select("id")
    .eq("user_id", userId).eq("applied", true).limit(1);
  if (error) throw error;
  return !!data && data.length > 0;
}

async function markGranted(admin: SupabaseClient, userId: string): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await admin.from("entitlement_events").insert({
    event_id: grantId(userId), user_id: userId, type: "GRANT_MARKER", event_at: now, applied: true, processed_at: now,
  });
  if (error && error.code !== "23505") throw error;
}

// Returns true when a profile row was written. Throws RcError / a DB error; never writes on a malformed read.
export async function syncUser(admin: SupabaseClient, userId: string): Promise<boolean> {
  const got = await fetchSubscriber(userId);
  const state = "notFound" in got ? { status: "absent" } : entitlementFromSubscriber(got.json, ENTITLEMENT_ID, Date.now(), APPLY_SANDBOX);
  if (state.status === "malformed") throw new RcError("rc_malformed");
  // "Absent" only revokes what RevenueCat granted: a premium it never wrote (a hand comp) is left alone.
  if (state.status === "absent" && !(await wasGranted(admin, userId))) return false;
  const { data: prof, error: profErr } = await admin.from("profiles")
    .select("premium_until, premium_since").eq("id", userId).maybeSingle();
  if (profErr) throw profErr;
  if (!prof) return false;
  if (state.status === "present") await markGranted(admin, userId);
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
