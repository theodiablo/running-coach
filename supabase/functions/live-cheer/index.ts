// live-cheer: the write side of cheers, callable WITHOUT a JWT (the share token is the capability). A thin door over the
// service-role-only live_cheer(): every token, live or dead, answers the same 202. POST only, the token in the body so it
// never sits in a URL log. Detail: docs/cheers.md.

import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { isValidShareToken } from "../_shared/liveShare.mjs";
import { CHEER_MAX_BODY, cheerStatus, parseCheerBody, rateMax } from "../_shared/liveCheer.mjs";

// Courtesy limit per request (not per tap), as in live-watch: the 500 cap in the database is what bounds a run.
const RATE_WINDOW_MS = 60000;
const RATE_MAX = rateMax(Deno.env.get("LIVE_CHEER_RATE_MAX"));
const RATE_MAX_KEYS = 5000;

// `*` for live-watch's reason: the token is the capability and curl ignores CORS anyway.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "7200",
};

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });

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
    return 1 > RATE_MAX;
  }
  entry.count += 1;
  return entry.count > RATE_MAX;
}

// The body, or null past `max` bytes, counted as it streams (a chunked request has no Content-Length).
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

const makeAdmin = () => createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405, { Allow: "POST, OPTIONS" });
  try {
    if (rateLimited(req)) {
      return json({ error: "too many requests", code: "RATE_LIMIT" }, 429, { "Retry-After": String(Math.ceil(RATE_WINDOW_MS / 1000)) });
    }
    const text = await readCapped(req, CHEER_MAX_BODY);
    const body = text === null ? null : parseCheerBody(text);
    if (!body) return json({ error: "bad request" }, 400);
    // A malformed token costs a regex, not a query, and answers like every other miss.
    if (!isValidShareToken(body.token)) return json({ ok: true }, 202);

    const { error } = await makeAdmin().rpc("live_cheer", { p_token: body.token, p_n: body.n });
    // The server's trouble, the same for every token: a missing RPC (PGRST202, ahead of its migration) is 503.
    if (error) {
      console.error("live-cheer: cheer failed", error.code, error.message);
      return json({ error: "unavailable" }, cheerStatus(error));
    }
    return json({ ok: true }, 202);
  } catch (err) {
    console.error("live-cheer error", err);
    return json({ error: "unavailable" }, 500);
  }
});
