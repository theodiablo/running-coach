// group-invite: the public read behind the /join/:token invite page, callable WITHOUT a JWT (the member's invite
// token is the capability). A thin door over the service-role-only race_group_preview(); every dead link answers the
// one `{ state: "gone" }`. POST only, so the token never sits in a URL log. Detail: docs/race-group.md.

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { countsOpen, isGroupToken, PREVIEW_MAX_BODY, previewBody, previewResponse, rateMax } from "../_shared/raceGroup.mjs";
import { isBot } from "../_shared/storeRedirect.mjs";

// Courtesy limit per IP (the token's entropy is the control), as in live-watch.
const RATE_WINDOW_MS = 60000;
const RATE_MAX = rateMax(Deno.env.get("GROUP_INVITE_RATE_MAX"));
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
    const text = await readCapped(req, PREVIEW_MAX_BODY);
    const body = text === null ? null : previewBody(text);
    if (!body) return json({ error: "bad request" }, 400);
    // A malformed token is a dead link without a lookup, and counts nothing.
    if (!isGroupToken(body.token)) return json({ state: "gone" });

    const { data, error } = await makeAdmin().rpc("race_group_preview", {
      p_token: body.token,
      p_count: countsOpen(body.open, isBot(req.headers.get("user-agent"))),
    });
    // The RPC failing (incl. PGRST202 before its migration lands) is a broken server, never a dead link.
    if (error) {
      console.error("group-invite: preview failed", error.code, error.message);
      return json({ error: "unavailable" }, 503);
    }
    return json(previewResponse(data));
  } catch (err) {
    console.error("group-invite error", err);
    return json({ error: "unavailable" }, 503);
  }
});
