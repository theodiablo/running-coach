// c: the public side of a shared run card, callable WITHOUT a JWT (the 128-bit token is the capability).
// GET /c/<token> = the built card page with its og:image swapped (no database read); GET /c/<token>.png = the
// stored preview or the generic image; POST /c = the card's parameters, an open count, or a report.
// Uniform answers for every dead token. Detail: docs/share-link.md, "Level B".

import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import {
  CARD_API_MAX_BODY, CARD_PAGE_HEADERS, CORS_HEADERS, READ_RATE_DEFAULT, REPORT_RATE_DEFAULT, REPORT_REASON, SITE_ORIGIN,
  cardImageHeaders, cardOpenOutcome, cardPageHtml, countsCardOpen, editionLabel, embedded, fromByteaHex, hasLiveImage, isStaleImage, readCappedBytes,
  makeRateLimiter, parseCardPost, parseCardRoute, rateMax, servedCard, shareLinksAllowed, utcDayStart,
} from "../_shared/shareCard.mjs";
import { isBot } from "../_shared/storeRedirect.mjs";

const limitedRead = makeRateLimiter(rateMax(Deno.env.get("SHARE_CARD_READ_RATE_MAX"), READ_RATE_DEFAULT));
const limitedReport = makeRateLimiter(rateMax(Deno.env.get("SHARE_CARD_REPORT_RATE_MAX"), REPORT_RATE_DEFAULT));

const makeAdmin = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });

const ipOf = (req: Request) => (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";

async function readCapped(req: Request, max: number): Promise<string | null> {
  const bytes = await readCappedBytes(req.body, max);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

// Our own deploy's copy of the page (CloudFront's), never read from the request. No in-isolate cache: it could
// name asset hashes a deploy just removed.
async function pageResponse(token: string | null): Promise<Response> {
  const res = await fetch(`${SITE_ORIGIN}/card.html`, { redirect: "error" }).catch(() => null);
  if (!res || !res.ok) return new Response("unavailable", { status: 503, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" } });
  const html = cardPageHtml(await res.text(), token);
  return new Response(html, { status: 200, headers: CARD_PAGE_HEADERS });
}

async function genericImage(): Promise<Response> {
  const res = await fetch(`${SITE_ORIGIN}/og-image.png`, { redirect: "error" }).catch(() => null);
  if (!res || !res.ok) return new Response("unavailable", { status: 502, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" } });
  return new Response(await res.arrayBuffer(), { status: 200, headers: cardImageHeaders(false) });
}

// The stored preview, only while the switch is on and the image is live; anything else is the generic image.
async function pngResponse(token: string | null): Promise<Response> {
  if (!token) return genericImage();
  try {
    const admin = makeAdmin();
    const { data: cfg, error: cfgErr } = await admin.from("app_config").select("share_links").eq("id", 1).maybeSingle();
    if (cfgErr) throw cfgErr;
    const { data: row, error } = await admin.from("share_cards")
      .select("user_id, revoked_at, image_expires_at, share_card_images(png)").eq("token", token).maybeSingle();
    if (error) throw error;
    // Switch off: only a card whose owner carries the `share_links` flag (the staged rollout) is served.
    if (cfg?.share_links !== true) {
      if (!row?.user_id) return genericImage();
      const { data: owner, error: ownerErr } = await admin.from("profiles").select("features").eq("id", row.user_id).maybeSingle();
      if (ownerErr || !shareLinksAllowed(null, owner?.features)) return genericImage();
    }
    const now = Date.now();
    const img = embedded(row?.share_card_images);
    if (img && isStaleImage(row?.image_expires_at, now)) console.log("share_card_images_stale");
    if (!hasLiveImage(row, now)) return genericImage();
    const png = fromByteaHex(img.png);
    if (!png) return genericImage();
    return new Response(png, { status: 200, headers: cardImageHeaders(true) });
  } catch (e) {
    console.error("c: png read failed", e);
    return genericImage();
  }
}

// The race title rebuilt from verified catalogue rows; null (no title) when absent or unverified.
async function raceTitle(admin: ReturnType<typeof makeAdmin>, editionId: string): Promise<string | null> {
  const { data, error } = await admin.from("race_editions")
    .select("date, verified, races!inner(name, verified)").eq("id", editionId).eq("verified", true).eq("races.verified", true).maybeSingle();
  if (error) { console.error("c: title lookup failed", error.code); return null; }
  const race = embedded(data?.races);
  return data && race?.name ? editionLabel(String(race.name), String(data.date)) : null;
}

async function bump(admin: ReturnType<typeof makeAdmin>, outcome: "ok" | "gone") {
  const { error } = await admin.rpc("share_card_open_count", { p_outcome: outcome });
  if (error) console.error("c: open count failed", error.code);
}

async function post(req: Request): Promise<Response> {
  const text = await readCapped(req, CARD_API_MAX_BODY);
  const body = text === null ? null : parseCardPost(text);
  if (!body) return json({ error: "bad request" }, 400);
  const token = parseCardRoute(`/c/${body.t}`)?.token ?? null;
  const ip = ipOf(req);

  if (body.report) {
    if (limitedReport(ip)) return json({ error: "too many requests" }, 429, { "Retry-After": "60" });
    if (token) await report(makeAdmin(), token);
    return json({ status: "ok" }, 202);
  }

  if (limitedRead(ip)) return json({ error: "too many requests" }, 429, { "Retry-After": "60" });
  // A malformed token is a dead link without a lookup, and counts nothing.
  if (!token) return json({ status: "gone" });
  const admin = makeAdmin();
  const { data: row, error } = await admin.from("share_cards").select("card, revoked_at").eq("token", token).maybeSingle();
  // A failing read is a broken server, never a dead link.
  if (error) {
    console.error("c: card read failed", error.code, error.message);
    return json({ error: "unavailable" }, 503);
  }
  const outcome = cardOpenOutcome(row);
  if (countsCardOpen(token, body.open, isBot(req.headers.get("user-agent")))) await bump(admin, outcome);
  if (outcome === "gone") return json({ status: "gone" });
  let card = row!.card;
  const h = card?.style === "week" ? card.model?.header : null;
  if (h?.kind === "race") card = servedCard(card, h.editionId ? await raceTitle(admin, h.editionId) : null);
  return json({ status: "ok", card });
}

// Only a live token files a report, once per token per UTC day; the dedupe is the row itself (note = token, today).
// The answer never depends on any of it.
async function report(admin: ReturnType<typeof makeAdmin>, token: string) {
  try {
    const { data: row, error } = await admin.from("share_cards").select("revoked_at").eq("token", token).maybeSingle();
    if (error) throw error;
    if (!row || row.revoked_at != null) return;
    const { data: seen, error: seenErr } = await admin.from("race_reports").select("id")
      .eq("reason", REPORT_REASON).eq("note", token).is("reporter_id", null).gte("created_at", utcDayStart(Date.now())).limit(1);
    if (seenErr) throw seenErr;
    if (seen && seen.length) return;
    const { error: insErr } = await admin.from("race_reports").insert({ reason: REPORT_REASON, note: token });
    if (insErr) throw insErr;
    console.log("share_card_report");
  } catch (e) {
    console.error("c: report failed", e);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  try {
    const route = parseCardRoute(new URL(req.url).pathname);
    if (req.method === "POST") {
      if (route?.kind !== "api") return json({ error: "not found" }, 404);
      return await post(req);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return json({ error: "method not allowed" }, 405, { Allow: "GET, HEAD, POST, OPTIONS" });
    }
    if (!route || route.kind === "api") return json({ error: "not found" }, 404);
    if (route.kind === "png") {
      if (limitedRead(ipOf(req))) return json({ error: "too many requests" }, 429, { "Retry-After": "60" });
      return await pngResponse(route.token);
    }
    return await pageResponse(route.token);
  } catch (err) {
    console.error("c error", err);
    return json({ error: "unavailable" }, 503);
  }
});
