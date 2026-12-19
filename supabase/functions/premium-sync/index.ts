// premium-sync: the signed-in runner asks for their OWN entitlement to be re-read from RevenueCat.
// Recovery for a late or lost webhook after a purchase or a restore. Same write as the webhook, never the
// client's word: the caller only picks WHEN the read happens. docs/monetization.md ("The purchase flow").

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { syncEventId } from "../_shared/revenuecat.mjs";
import { rcConfigured, syncUser } from "../_shared/revenuecatSync.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (req.method !== "POST") return json({ error: "method" }, 405);
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "unauthorized" }, 401);
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } });
    const { data: auth } = await userClient.auth.getUser();
    const user = auth?.user;
    if (!user) return json({ error: "unauthorized" }, 401);
    if (!rcConfigured()) return json({ error: "not configured" }, 503);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const now = Date.now();
    const eventId = syncEventId(user.id, now);
    const { error: insErr } = await admin.from("entitlement_events").insert({
      event_id: eventId, user_id: user.id, type: "CLIENT_SYNC", event_at: new Date(now).toISOString(),
    });
    if (insErr) {
      if (insErr.code === "23505") return json({ error: "too soon" }, 429);
      if (insErr.code === "42P01" || insErr.code === "PGRST205") return json({ error: "schema not ready" }, 503);
      throw insErr;
    }
    const applied = await syncUser(admin, user.id);
    const { error: doneErr } = await admin.from("entitlement_events")
      .update({ applied, processed_at: new Date().toISOString() }).eq("event_id", eventId);
    if (doneErr) throw doneErr;
    const { data: prof, error: profErr } = await admin.from("profiles")
      .select("premium_until").eq("id", user.id).maybeSingle();
    if (profErr) throw profErr;
    return json({ premiumUntil: prof?.premium_until ?? null });
  } catch (err) {
    const e = err as { code?: string; name?: string } | null;
    console.error(`premium-sync error code=${e?.code ?? e?.name ?? "unknown"}`);
    return json({ error: "internal" }, 500);
  }
});
