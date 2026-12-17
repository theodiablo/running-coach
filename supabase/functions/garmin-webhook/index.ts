// garmin-webhook: public endpoint Garmin PUSHES activity data to (verify_jwt = false). Garmin signs nothing, so the caller is
// authenticated by a secret in the registered URL (?token=). It stages normalized workouts for garmin-import's sync.
// Content problems answer 200 (Garmin would redeliver them forever); our own failures answer 500 so it does redeliver.
// Staging is idempotent. Docs: docs/integrations-garmin.md.

import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { readNotification, canExportActivities } from "../_shared/garmin/activity.mjs";

const WEBHOOK_SECRET = Deno.env.get("GARMIN_WEBHOOK_SECRET");
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const STAGED_TTL_MS = 60 * 24 * 60 * 60 * 1000;

const ok = (body: unknown = { ok: true }) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

async function sameSecret(given: string): Promise<boolean> {
  if (!WEBHOOK_SECRET || !given) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(WEBHOOK_SECRET)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

type Staged = { userId: string; workout: { key: string; detail: boolean } & Record<string, unknown> };

async function usersFor(admin: SupabaseClient, garminUserIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  // Chunked: the ids ride the query string, and a too-long URL fails the same way on every redelivery.
  for (let i = 0; i < garminUserIds.length; i += 100) {
    const { data, error } = await admin.from("integration_connections")
      .select("user_id, external_user_id").eq("provider", "garmin").in("external_user_id", garminUserIds.slice(i, i + 100));
    if (error) throw error;
    for (const r of (data || []) as { user_id: string; external_user_id: string }[]) {
      out.set(r.external_user_id, [...(out.get(r.external_user_id) || []), r.user_id]);
    }
  }
  return out;
}

const samples = (w: Staged["workout"]) => Array.isArray(w.points) ? w.points.length : 0;

async function stage(admin: SupabaseClient, staged: Staged[], users: Map<string, string[]>): Promise<number> {
  const rows = (detail: boolean) => staged
    .filter(s => s.workout.detail === detail)
    .flatMap(s => (users.get(s.userId) || []).map(user_id => ({
      user_id, provider: "garmin", external_key: s.workout.key, payload: s.workout,
    })));
  // One statement can't upsert a key twice: keep the record with the most samples per key.
  const best = new Map<string, ReturnType<typeof rows>[number]>();
  for (const r of rows(true)) {
    const k = `${r.user_id}|${r.external_key}`;
    const prev = best.get(k);
    if (!prev || samples(r.payload) >= samples(prev.payload)) best.set(k, r);
  }
  const details = [...best.values()];
  const summaries = rows(false);
  // A details record carries the summary too, so it overwrites; a summary never downgrades one already staged.
  if (details.length) {
    const { error } = await admin.from("integration_staged_workouts").upsert(details);
    if (error) throw error;
  }
  if (summaries.length) {
    const { error } = await admin.from("integration_staged_workouts")
      .upsert(summaries, { onConflict: "user_id,provider,external_key", ignoreDuplicates: true });
    if (error) throw error;
  }
  return details.length + summaries.length;
}

Deno.serve(async (req) => {
  try {
    // Dormant until configured: with verify_jwt off, anything else would be an unauthenticated code path.
    if (!WEBHOOK_SECRET) return ok({ skipped: "not configured" });
    if (req.method !== "POST") return ok({ ignored: true });
    if (!(await sameSecret(new URL(req.url).searchParams.get("token") || ""))) {
      return new Response("forbidden", { status: 403 });
    }

    if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) return new Response("too large", { status: 413 });
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return new Response("too large", { status: 413 });
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* not JSON: nothing to act on */ }
    const note = readNotification(body);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const ids = [...new Set([
      ...note.workouts.map(w => w.userId),
      ...note.deregistered,
      ...note.permissions.map(p => p.userId),
    ])];
    // Unknown userIds are simply dropped: same 200, no account-existence oracle.
    const users = await usersFor(admin, ids);

    const stagedCount = await stage(admin, note.workouts as Staged[], users);

    for (const garminId of note.deregistered) {
      for (const userId of users.get(garminId) || []) {
        // Staged traces first, so a failure never strands location data behind a deleted connection.
        const { error: stagedErr } = await admin.from("integration_staged_workouts").delete().eq("user_id", userId).eq("provider", "garmin");
        if (stagedErr) throw stagedErr;
        const { error: connErr } = await admin.from("integration_connections").delete().eq("user_id", userId).eq("provider", "garmin");
        if (connErr) throw connErr;
      }
    }

    for (const p of note.permissions) {
      for (const userId of users.get(p.userId) || []) {
        const { data: row, error: rowErr } = await admin.from("integration_connections")
          .select("sync_state").eq("user_id", userId).eq("provider", "garmin").maybeSingle();
        if (rowErr) throw rowErr;
        const syncState = { ...((row?.sync_state as Record<string, unknown>) || {}), needs_reauth: !canExportActivities(p.permissions) };
        const { error: updErr } = await admin.from("integration_connections")
          .update({ sync_state: syncState, updated_at: new Date().toISOString() })
          .eq("user_id", userId).eq("provider", "garmin");
        if (updErr) throw updErr;
      }
    }

    // Every user's, connected or not: a row staged as its link was removed has no sync left to expire it.
    const { error: ttlErr } = await admin.from("integration_staged_workouts").delete()
      .eq("provider", "garmin").lt("created_at", new Date(Date.now() - STAGED_TTL_MS).toISOString());
    if (ttlErr) console.error("garmin-webhook ttl sweep failed", ttlErr.message);

    // Counts only, never bodies: the activity data is the user's location history.
    console.log(`garmin-webhook workouts=${note.workouts.length} staged=${stagedCount} skipped=${note.skipped} pings=${note.pings} dereg=${note.deregistered.length} perms=${note.permissions.length}`);
    return ok();
  } catch (err) {
    console.error("garmin-webhook error", (err as { message?: string } | null)?.message ?? String(err));
    return new Response(JSON.stringify({ error: "internal" }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
