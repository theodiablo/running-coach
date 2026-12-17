// revenuecat-webhook: the single automated writer of profiles.premium_until / premium_since (verify_jwt = false).
// RevenueCat sends the configured Authorization header value; it is compared in constant time to REVENUECAT_WEBHOOK_AUTH.
// Content problems answer 200 (RevenueCat would redeliver them forever); our own failures answer 5xx so it retries.
// Docs: docs/monetization.md ("The purchase flow").

import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { entitlementChange, parseEvent } from "../_shared/revenuecat.mjs";

const WEBHOOK_AUTH = Deno.env.get("REVENUECAT_WEBHOOK_AUTH");
const ENTITLEMENT_ID = Deno.env.get("REVENUECAT_ENTITLEMENT_ID") || "premium";
const APPLY_SANDBOX = Deno.env.get("REVENUECAT_APPLY_SANDBOX") === "true";
const MAX_BODY_BYTES = 256 * 1024;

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

type Db = { code?: string; message?: string } | null;
// Migration not landed yet: tell RevenueCat to retry later instead of dropping the event.
const schemaMissing = (e: Db) => !!e && (e.code === "42P01" || e.code === "PGRST205");

async function existingProfiles(admin: SupabaseClient, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { data, error } = await admin.from("profiles").select("id").in("id", ids);
  if (error) throw error;
  const have = new Set((data || []).map((r: { id: string }) => r.id));
  return ids.filter((id) => have.has(id));
}

Deno.serve(async (req) => {
  let eventId: string | null = null;
  let inserted = false;
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    // Dormant until configured: with verify_jwt off, anything else would be an unauthenticated write path.
    if (!WEBHOOK_AUTH) return json(503, { error: "not configured" });
    if (req.method !== "POST") return json(405, { error: "method" });
    if (!(await sameSecret(req.headers.get("authorization") || ""))) return json(401, { error: "unauthorized" });

    if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) return json(413, { error: "too large" });
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return json(413, { error: "too large" });
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* not JSON: nothing to act on */ }
    const ev = parseEvent(body);
    if (!ev) return ok({ ignored: "malformed" });
    eventId = ev.eventId;

    const lookup = ev.type === "TRANSFER" ? [...ev.transferredTo, ...ev.transferredFrom] : ev.candidateUserIds;
    const [userId = null] = await existingProfiles(admin, lookup);

    const { error: insErr } = await admin.from("entitlement_events").insert({
      event_id: ev.eventId,
      user_id: userId,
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
      if (insErr.code === "23505") return ok({ duplicate: true });
      throw insErr;
    }
    inserted = true;

    // Only PRODUCTION moves real entitlements; a missing/unknown environment is recorded, never applied.
    const live = ev.environment === "PRODUCTION" || (ev.environment === "SANDBOX" && APPLY_SANDBOX);
    let applied = false;

    if (live && ev.type === "TRANSFER") {
      const from = await existingProfiles(admin, ev.transferredFrom);
      const endAt = new Date(ev.eventAtMs).toISOString();
      for (const id of from) {
        // Ends premium only where it would still run past the transfer; the `to` side is set by that user's next event.
        const { data, error } = await admin.from("profiles").update({ premium_until: endAt })
          .eq("id", id).gt("premium_until", endAt).select("id");
        if (error) throw error;
        if (data && data.length) applied = true;
      }
    } else if (live && userId) {
      const change = entitlementChange(ev, { entitlementId: ENTITLEMENT_ID });
      if (change) {
        const { data: later, error: lateErr } = await admin.from("entitlement_events").select("id")
          .eq("user_id", userId).eq("applied", true).gt("event_at", new Date(ev.eventAtMs).toISOString()).limit(1);
        if (lateErr) throw lateErr;
        if (!later || later.length === 0) {
          const { data: prof, error: profErr } = await admin.from("profiles")
            .select("premium_since").eq("id", userId).maybeSingle();
          if (profErr) throw profErr;
          const patch: Record<string, string> = { premium_until: new Date(change.premiumUntilMs).toISOString() };
          // Granting (a future expiry) stamps the first-ever date once; never cleared or moved.
          if (change.premiumUntilMs > Date.now() && !prof?.premium_since) patch.premium_since = new Date().toISOString();
          const { error: updErr } = await admin.from("profiles").update(patch).eq("id", userId);
          if (updErr) throw updErr;
          applied = true;
        }
      }
    }

    if (applied) {
      const { error } = await admin.from("entitlement_events").update({ applied: true }).eq("event_id", ev.eventId);
      if (error) throw error;
    }
    // Type and outcome only: no ids, no headers, no payload.
    console.log(`revenuecat-webhook type=${ev.type} env=${ev.environment} user=${userId ? "known" : "unknown"} applied=${applied}`);
    return ok();
  } catch (err) {
    const e = err as Db;
    // A half-processed event must not poison its own retry: drop the unapplied row so the redelivery runs again.
    if (inserted && eventId) {
      const { error } = await admin.from("entitlement_events").delete().eq("event_id", eventId).eq("applied", false);
      if (error) console.error("revenuecat-webhook cleanup failed");
    }
    console.error("revenuecat-webhook error", e?.message ?? String(err));
    return json(schemaMissing(e) ? 503 : 500, { error: "internal" });
  }
});
