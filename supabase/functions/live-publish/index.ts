// live-publish: native write side of live run sharing. Callable WITHOUT a JWT: the
// per-run publish_token IS the capability (a user JWT would expire mid-run). It can only
// CONTINUE a broadcast, never open one. Every failure answers a uniform `{ live: false }`
// (also the uploader's stop signal). Contract: docs/live-sharing.md.

import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { isValidPublishToken, isValidPointBatch, sanitizeStats } from "../_shared/livePublish.ts";
import { departedRow, shouldLookForDeparture } from "../_shared/liveDeparture.ts";

// Stricter than live-watch's read budget: one uploader per run writes every
// 30s, so even a phone with two runs' uploaders wedged on retries stays far
// under this. Watch reads are many-per-run; publishes are one-per-cadence.
const RATE_WINDOW_MS = 60000;
const RATE_MAX = Number(Deno.env.get("LIVE_PUBLISH_RATE_MAX") ?? 20);
const RATE_MAX_KEYS = 5000;

// `*` like live-watch: the callers are the native uploader (no CORS) and the
// app's own teardown fallback. The token is the authorization; CORS protects
// nothing here.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });

const notLive = () => json({ live: false });

const makeAdmin = () => createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

// The runner may set off with the screen already off, when no JS runs on the phone to notice
// (docs/live-sharing.md). Written only over the row just read, so the phone's own write always
// wins; a failure waits for the next batch, never failing this one.
async function startIfDeparted(admin: ReturnType<typeof makeAdmin>, token: string, stats: ReturnType<typeof sanitizeStats>): Promise<void> {
  try {
    const { data: row, error } = await admin.from("live_runs").select("points, updated_at").eq("publish_token", token).maybeSingle();
    if (error) throw error;
    const started = row && departedRow(row.points, stats);
    if (!started) return;
    const { error: writeError } = await admin.from("live_runs").update(started)
      .eq("publish_token", token).eq("updated_at", row.updated_at).in("status", ["live", "paused"]);
    if (writeError) throw writeError;
  } catch (err) {
    console.error("live-publish: departure not recorded", err);
  }
}

const hits = new Map<string, { count: number; resetAt: number }>();

function rateLimited(req: Request): boolean {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now >= entry.resetAt) {
    if (hits.size >= RATE_MAX_KEYS) {
      for (const [key, v] of hits) if (now >= v.resetAt) hits.delete(key);
      if (hits.size >= RATE_MAX_KEYS) hits.clear();
    }
    hits.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_MAX;
}

type PublishBody = { token?: unknown; end?: unknown; points?: unknown; stats?: unknown };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (rateLimited(req)) {
      return json({ error: "too many requests", code: "RATE_LIMIT" }, 429,
        { "Retry-After": String(Math.ceil(RATE_WINDOW_MS / 1000)) });
    }
    if (req.method !== "POST") return json({ error: "bad request" }, 400);

    const body = await req.json().catch(() => null) as PublishBody | null;
    // Malformed token: uniform miss, same as live-watch — a prober learns
    // nothing, and the token never appears in any log line.
    if (!isValidPublishToken(body?.token)) return notLive();
    const token = body!.token as string;

    const admin = makeAdmin();

    // Teardown by capability: endLiveRun's fallback for a session that can no
    // longer delete through RLS (signed out at save). Uniform answer either
    // way — whether a row died must not be observable to a prober.
    if (body!.end === true) {
      const { error } = await admin.rpc("live_publish_end", { p_token: token });
      if (error) {
        if (isMigrationMissing(error.code)) return migrationMissing();
        throw error;
      }
      return notLive();
    }

    // The batch shape is a hard 4xx, not a uniform miss: the native client
    // must distinguish "this batch is poison, drop it" from "the run is over".
    if (!isValidPointBatch(body!.points)) return json({ error: "bad batch" }, 400);

    const stats = sanitizeStats(body!.stats);
    const { data, error } = await admin.rpc("live_publish_append", {
      p_token: token,
      p_points: body!.points,
      p_stats: stats,
    });
    if (error) {
      if (isMigrationMissing(error.code)) return migrationMissing();
      throw error;
    }
    if (shouldLookForDeparture(data, body!.points)) await startIfDeparted(admin, token, stats);
    // The RPC's own contract: { live: false } or { live: true, capped: bool }.
    return json(data ?? { live: false });
  } catch (err) {
    console.error("live-publish error", err);
    return json({ error: "unavailable" }, 500);
  }
});

// 42883 (undefined_function) / 42703 (undefined_column): the publish-token migration
// isn't applied yet (functions auto-deploy, migrations are manual). Fail closed and
// loudly, but as a 500, NOT { live: false }: a healthy uploader must keep its batch
// and retry, not read a deploy-ordering gap as "the run ended".
function isMigrationMissing(code?: string | null): boolean {
  return code === "42883" || code === "42703";
}
function migrationMissing(): Response {
  console.error("live-publish: RPCs missing — apply the live_runs_publish_token migration");
  return json({ error: "unavailable" }, 500);
}
