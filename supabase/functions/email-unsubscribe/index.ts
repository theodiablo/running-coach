// email-unsubscribe: the news email opt-out, callable WITHOUT a JWT (the per-account token in the link is the capability;
// it reaches its own row only). POST only, never GET, since mail scanners prefetch links. Two forms: the /unsubscribe/<t>
// page's JSON, and a mail client's RFC 8058 one-click POST. Unknown tokens answer `{ state: "gone" }`. docs/email.md.

import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { isUnsubToken, UNSUB_MAX_BODY, unsubRequest, unsubResponse } from "../_shared/emailPrefs.mjs";
import { rateMax } from "../_shared/raceGroup.mjs";

// Courtesy limit per IP (the token's entropy is the control), as in group-invite.
const RATE_WINDOW_MS = 60000;
const RATE_MAX = rateMax(Deno.env.get("EMAIL_UNSUBSCRIBE_RATE_MAX"));
const RATE_MAX_KEYS = 5000;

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

const SET: Record<string, boolean | null> = { status: null, unsubscribe: false, resubscribe: true };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405, { Allow: "POST, OPTIONS" });
  try {
    if (rateLimited(req)) {
      return json({ error: "too many requests", code: "RATE_LIMIT" }, 429, { "Retry-After": String(Math.ceil(RATE_WINDOW_MS / 1000)) });
    }
    const text = await readCapped(req, UNSUB_MAX_BODY);
    const body = text === null ? null : unsubRequest(req.headers.get("content-type"), text, req.url);
    if (!body) return json({ error: "bad request" }, 400);
    if (!isUnsubToken(body.token)) return json({ state: "gone" });

    const { data, error } = await makeAdmin().rpc("email_news_preference", {
      p_token: body.token,
      p_subscribed: SET[body.action],
    });
    // The RPC failing (incl. PGRST202 before its migration lands) is a broken server, never a dead link.
    if (error) {
      console.error("email-unsubscribe: rpc failed", error.code, error.message);
      return json({ error: "unavailable" }, 503);
    }
    return json(unsubResponse(data));
  } catch (err) {
    console.error("email-unsubscribe error", err);
    return json({ error: "unavailable" }, 503);
  }
});
