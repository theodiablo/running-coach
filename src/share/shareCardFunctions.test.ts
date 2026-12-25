import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import * as sc from "../../supabase/functions/_shared/shareCard.ts";

const TOKEN = "AAAAAAAAAAAAAAAAAAAAAA";
const NOW = Date.parse("2026-12-18T10:00:00Z");

describe("parseCardRoute", () => {
  it("reads the page, png and api shapes, with or without the functions prefix", () => {
    expect(sc.parseCardRoute(`/c/${TOKEN}`)).toEqual({ kind: "page", token: TOKEN });
    expect(sc.parseCardRoute(`/c/${TOKEN}.png`)).toEqual({ kind: "png", token: TOKEN });
    expect(sc.parseCardRoute(`/functions/v1/c/${TOKEN}/`)).toEqual({ kind: "page", token: TOKEN });
    expect(sc.parseCardRoute("/c")).toEqual({ kind: "api", token: null });
    expect(sc.parseCardRoute("/c/")).toEqual({ kind: "api", token: null });
  });
  it("keeps a malformed token as null and refuses other paths", () => {
    for (const bad of ["short", `${TOKEN}x`, "A".repeat(21) + "!", `${TOKEN.slice(0, 21)}.`]) {
      expect(sc.parseCardRoute(`/c/${bad}`)).toEqual({ kind: "page", token: null });
      expect(sc.parseCardRoute(`/c/${bad}.png`)).toEqual({ kind: "png", token: null });
    }
    expect(sc.parseCardRoute(`/c/${TOKEN}/extra`)).toBeNull();
    expect(sc.parseCardRoute("/cx")).toBeNull();
    expect(sc.parseCardRoute(`/other/c/${TOKEN}`)).toBeNull();
  });
});

describe("parseCardPost", () => {
  it("accepts exactly t, open, report", () => {
    expect(sc.parseCardPost(JSON.stringify({ t: TOKEN }))).toEqual({ t: TOKEN, open: false, report: false });
    expect(sc.parseCardPost(JSON.stringify({ t: TOKEN, open: true }))).toEqual({ t: TOKEN, open: true, report: false });
    expect(sc.parseCardPost(JSON.stringify({ t: TOKEN, report: true }))).toEqual({ t: TOKEN, open: false, report: true });
  });
  it("refuses everything else", () => {
    for (const bad of ["", "{", "[]", "null", JSON.stringify({}), JSON.stringify({ t: 1 }), JSON.stringify({ t: TOKEN, x: 1 }),
      JSON.stringify({ t: TOKEN, open: "yes" }), JSON.stringify({ t: "a".repeat(65) }), JSON.stringify({ t: TOKEN, note: "x".repeat(2000) })]) {
      expect(sc.parseCardPost(bad)).toBeNull();
    }
  });
});

describe("open counting and outcome", () => {
  it("counts only well-formed, explicit, non-bot opens", () => {
    expect(sc.countsCardOpen(TOKEN, true, false)).toBe(true);
    expect(sc.countsCardOpen(null, true, false)).toBe(false);
    expect(sc.countsCardOpen(TOKEN, false, false)).toBe(false);
    expect(sc.countsCardOpen(TOKEN, true, true)).toBe(false);
  });
  it("is ok only for a live row with its card", () => {
    expect(sc.cardOpenOutcome({ revoked_at: null, card: { v: 1 } })).toBe("ok");
    expect(sc.cardOpenOutcome({ revoked_at: "2026-12-01T00:00:00Z", card: null })).toBe("gone");
    expect(sc.cardOpenOutcome(null)).toBe("gone");
  });
});

describe("report dedupe window", () => {
  it("starts at midnight UTC", () => {
    expect(sc.utcDayStart(NOW)).toBe("2026-12-18T00:00:00.000Z");
    expect(sc.utcDayStart(Date.parse("2026-12-18T23:59:59Z"))).toBe("2026-12-18T00:00:00.000Z");
  });
});

describe("images", () => {
  const expires = "2026-12-20T00:00:00Z";
  const live = { revoked_at: null, image_expires_at: expires, share_card_images: { png: "\\x00" } };
  it("a live image needs a row, a future expiry and no revocation", () => {
    expect(sc.hasLiveImage(live, NOW)).toBe(true);
    expect(sc.hasLiveImage({ ...live, share_card_images: [{ png: "\\x00" }] }, NOW)).toBe(true);
    expect(sc.hasLiveImage({ ...live, share_card_images: null }, NOW)).toBe(false);
    expect(sc.hasLiveImage({ ...live, image_expires_at: "2026-12-18T09:00:00Z" }, NOW)).toBe(false);
    expect(sc.hasLiveImage({ ...live, image_expires_at: null }, NOW)).toBe(false);
    expect(sc.hasLiveImage({ ...live, revoked_at: "2026-12-18T00:00:00Z" }, NOW)).toBe(false);
    expect(sc.hasLiveImage(null, NOW)).toBe(false);
  });
  it("is stale only a day past expiry", () => {
    expect(sc.isStaleImage("2026-12-17T10:00:01Z", NOW)).toBe(false);
    expect(sc.isStaleImage("2026-12-17T09:59:59Z", NOW)).toBe(true);
    expect(sc.isStaleImage(null, NOW)).toBe(false);
    expect(sc.isStaleImage("2027-01-01T00:00:00Z", NOW)).toBe(false);
  });
  it("headers: stored image is cacheable, generic is not, both nosniff", () => {
    expect(sc.cardImageHeaders(true)["Cache-Control"]).toBe("public, max-age=0, s-maxage=60");
    expect(sc.cardImageHeaders(false)["Cache-Control"]).toBe("no-store");
    expect(sc.cardImageHeaders(true)["Content-Type"]).toBe("image/png");
    expect(sc.cardImageHeaders(false)["X-Content-Type-Options"]).toBe("nosniff");
  });
  it("page headers carry the html marker, noindex and the 60 s edge cache", () => {
    expect(sc.CARD_PAGE_HEADERS["x-rc-html"]).toBe("1");
    expect(sc.CARD_PAGE_HEADERS["X-Robots-Tag"]).toBe("noindex, nofollow");
    expect(sc.CARD_PAGE_HEADERS["Cache-Control"]).toBe("public, max-age=0, s-maxage=60");
  });
  it("bytea hex round trips and refuses junk", () => {
    const b = Uint8Array.from([0, 1, 254, 255, 16]);
    expect(sc.toByteaHex(b)).toBe("\\x0001feff10");
    expect(sc.fromByteaHex("\\x0001feff10")).toEqual(b);
    expect(sc.fromByteaHex("\\xabc")).toBeNull();
    expect(sc.fromByteaHex("0001")).toBeNull();
    expect(sc.fromByteaHex(null)).toBeNull();
  });
  it("sha256 matches node's", async () => {
    const { createHash } = await import("node:crypto");
    const bytes = new TextEncoder().encode("card");
    expect(await sc.sha256Hex(bytes)).toBe(createHash("sha256").update(bytes).digest("hex"));
  });
});

describe("imageDecision", () => {
  const fresh = { created_at: "2026-12-18T09:55:00Z", image_expires_at: null, sha256: null };
  it("uploads inside the window, once", () => {
    expect(sc.imageDecision({ row: fresh, sha256: "a", now: NOW, globalToday: 0 })).toBe("upload");
  });
  it("answers ok to a retry of the same bytes and invalid to different ones", () => {
    expect(sc.imageDecision({ row: { ...fresh, sha256: "a" }, sha256: "a", now: NOW, globalToday: 0 })).toBe("ok");
    expect(sc.imageDecision({ row: { ...fresh, sha256: "a" }, sha256: "b", now: NOW, globalToday: 0 })).toBe("invalid");
  });
  it("refuses a missing row and a late upload", () => {
    expect(sc.imageDecision({ row: null, sha256: "a", now: NOW, globalToday: 0 })).toBe("invalid");
    expect(sc.imageDecision({ row: { ...fresh, created_at: "2026-12-18T09:49:59Z" }, sha256: "a", now: NOW, globalToday: 0 })).toBe("invalid");
  });
  it("hits the global cap only when it would upload", () => {
    expect(sc.imageDecision({ row: fresh, sha256: "a", now: NOW, globalToday: sc.IMAGES_PER_DAY })).toBe("global");
    expect(sc.imageDecision({ row: fresh, sha256: "a", now: NOW, globalToday: sc.IMAGES_PER_DAY - 1 })).toBe("upload");
  });
  it("expiry is 30 days out", () => {
    expect(sc.imageExpiry(NOW)).toBe("2027-01-17T10:00:00.000Z");
  });
});

describe("publish request and caps", () => {
  const card = { v: 1 };
  it("parses each action and nothing else", () => {
    expect(sc.parsePublishRequest(JSON.stringify({ action: "publish", runId: "r1", card }))).toEqual({ action: "publish", runId: "r1", card });
    expect(sc.parsePublishRequest(JSON.stringify({ action: "remove", token: TOKEN }))).toEqual({ action: "remove", token: TOKEN });
    expect(sc.parsePublishRequest(JSON.stringify({ action: "remove_run", runId: "r1" }))).toEqual({ action: "remove_run", runId: "r1" });
    expect(sc.parsePublishRequest(JSON.stringify({ action: "remove_all" }))).toEqual({ action: "remove_all" });
  });
  it("refuses extra fields, bad tokens and run ids, and unknown actions", () => {
    for (const bad of [
      { action: "publish", runId: "r1" }, { action: "publish", runId: "", card }, { action: "publish", runId: "x".repeat(201), card },
      { action: "publish", runId: "a\nb", card }, { action: "publish", runId: "r1", card, extra: 1 },
      { action: "remove", token: "short" }, { action: "remove_all", token: TOKEN }, { action: "drop" }, {}, [], null,
    ]) expect(sc.parsePublishRequest(JSON.stringify(bad))).toBeNull();
    expect(sc.parsePublishRequest("{")).toBeNull();
    expect(sc.parsePublishRequest("x".repeat(sc.MAX_BODY_BYTES + 1))).toBeNull();
  });
  it("limits: day before total, tombstones count in `created`", () => {
    expect(sc.publishLimit({ created: 19, live: 5 })).toBeNull();
    expect(sc.publishLimit({ created: 20, live: 5 })).toBe("day");
    expect(sc.publishLimit({ created: 3, live: 1000 })).toBe("total");
    expect(sc.publishLimit({ created: 20, live: 1000 })).toBe("day");
  });
});

describe("readCappedBytes", () => {
  const stream = (...chunks: number[]) =>
    new Response(new ReadableStream({ start(c) { for (const n of chunks) c.enqueue(new Uint8Array(n).fill(1)); c.close(); } })).body;
  it("returns the bytes within the cap and null past it, counting as it streams", async () => {
    expect((await sc.readCappedBytes(stream(10, 20), 30))?.length).toBe(30);
    expect(await sc.readCappedBytes(stream(10, 21), 30)).toBeNull();
    expect((await sc.readCappedBytes(null, 5))?.length).toBe(0);
  });
  it("stops reading once over the cap", async () => {
    let pulled = 0;
    const body = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(100)); } });
    expect(await sc.readCappedBytes(body, 250)).toBeNull();
    expect(pulled).toBeLessThan(10);
  });
});

describe("makeRateLimiter", () => {
  it("limits per key inside the window and resets after it", () => {
    const limited = sc.makeRateLimiter(2, 1000, 100);
    expect([limited("a", 0), limited("a", 1), limited("a", 2)]).toEqual([false, false, true]);
    expect(limited("b", 3)).toBe(false);
    expect(limited("a", 1000)).toBe(false);
  });
  it("bounds its bookkeeping", () => {
    const limited = sc.makeRateLimiter(1, 1000, 3);
    for (let i = 0; i < 10; i++) limited(`ip${i}`, 0);
    expect(limited("ip9", 1)).toBe(true);
    expect(limited("fresh", 2)).toBe(false);
  });
  it("defaults are the design's: 60 reads, 5 reports, env garbage falls back", () => {
    expect(sc.READ_RATE_DEFAULT).toBe(60);
    expect(sc.REPORT_RATE_DEFAULT).toBe(5);
    expect(sc.rateMax("abc", 60)).toBe(60);
    expect(sc.rateMax("10", 60)).toBe(10);
  });
});

describe("constants and wiring", () => {
  it("the template origin is a constant, and the functions never read it from a request", () => {
    expect(sc.SITE_ORIGIN).toBe("https://run.camboulive.solutions");
    const c = readFileSync("supabase/functions/c/index.ts", "utf8");
    expect(c).toContain("SITE_ORIGIN}/card.html");
    expect(c).not.toMatch(/req\.(url|headers\.get\("(host|origin|x-forwarded-host)"\))[^;]*fetch/);
  });
  it("CORS allows x-card-token", () => {
    expect(sc.CORS_HEADERS["Access-Control-Allow-Headers"]).toContain("x-card-token");
  });
  it("c is public and publish keeps the JWT check", () => {
    const toml = readFileSync("supabase/config.toml", "utf8");
    expect(toml).toMatch(/\[functions\.c\]\s*\nverify_jwt = false/);
    expect(toml).not.toMatch(/\[functions\.share-card-publish\]/);
  });
  it("both functions have their own deno.json and are in the Deno check", () => {
    const deno = readFileSync("deno.json", "utf8");
    for (const f of ["c", "share-card-publish"]) {
      expect(readFileSync(`supabase/functions/${f}/deno.json`, "utf8")).toContain("nodeModulesDir");
      expect(deno).toContain(`supabase/functions/${f}/index.ts`);
    }
  });
  it("the report reason matches the docs", () => {
    expect(sc.REPORT_REASON).toBe("share_page");
  });
});

// How Postgres prints jsonb (`card::text`): a space after every `,` and `:` outside a string.
const pgText = (v: unknown) => {
  let out = "", inStr = false;
  for (let i = 0, j = JSON.stringify(v); i < j.length; i++) {
    const ch = j[i];
    out += ch;
    if (ch === "\\" && inStr) out += j[++i];
    else if (ch === '"') inStr = !inStr;
    else if (!inStr && (ch === "," || ch === ":")) out += " ";
  }
  return out;
};

describe("size limits agree with the database", () => {
  const route = JSON.parse(readFileSync("src/share/fixtures/public-card-v1-route.json", "utf8"));
  const withPoints = (n: number, pt: [number, number]) => ({ ...route, shape: { paths: [Array.from({ length: n }, () => pt)] } });
  const migration = readFileSync("supabase/migrations/20261218192052_share_cards.sql", "utf8");

  it("an accepted card, in its densest and widest shapes, always fits the column", () => {
    for (const pt of [[12, 50], [347.5, 377.5], [100.5, 200.5]] as [number, number][]) {
      let lo = 2, hi = 4000;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (sc.validatePublicCard(withPoints(mid, pt)).ok) lo = mid; else hi = mid - 1; }
      const v = sc.validatePublicCard(withPoints(lo, pt));
      expect(v.ok).toBe(true);
      expect(new TextEncoder().encode(pgText((v as { card: unknown }).card)).length).toBeLessThanOrEqual(sc.DB_CARD_TEXT_BYTES);
      if (lo < 4000) expect(sc.validatePublicCard(withPoints(lo + 1, pt))).toEqual({ ok: false, reason: "size" });
    }
  });
  it("pins the column check, the caps and the errcodes the function maps", () => {
    expect(migration).toContain(`octet_length(card::text) <= ${sc.DB_CARD_TEXT_BYTES}`);
    expect(migration).toContain(`>= ${sc.CREATED_PER_DAY} then`);
    expect(migration).toContain(`>= ${sc.LIVE_PER_USER} then`);
    expect(migration).toContain(`>= ${sc.IMAGES_PER_DAY} then`);
    for (const [code, answer] of Object.entries(sc.CAP_ERRCODES as Record<string, { status: string; which?: string }>)) {
      expect(migration).toContain(`errcode = '${code}'`);
      expect(["limit", "invalid"]).toContain(answer.status);
    }
    expect(sc.CAP_ERRCODES.RC001).toEqual({ status: "limit", which: "day" });
    expect(sc.CAP_ERRCODES.RC002).toEqual({ status: "limit", which: "total" });
    expect(sc.CAP_ERRCODES.RC003).toEqual({ status: "limit", which: "global" });
  });
});

describe("staged rollout and editions", () => {
  it("the switch or the account's own flag admits; nothing else does", () => {
    expect(sc.shareLinksAllowed({ share_links: true }, [])).toBe(true);
    expect(sc.shareLinksAllowed({ share_links: false }, ["premium", "share_links"])).toBe(true);
    expect(sc.shareLinksAllowed(null, ["share_links"])).toBe(true);
    for (const [row, f] of [[{ share_links: false }, ["premium"]], [null, null], [{ share_links: "true" }, undefined], [{}, "share_links"]] as [{ share_links?: unknown } | null, unknown][]) {
      expect(sc.shareLinksAllowed(row, f)).toBe(false);
    }
  });
  const week = JSON.parse(readFileSync("src/share/fixtures/public-card-v1-week.json", "utf8"));
  const header = { kind: "race", editionId: "behobia-2026-12-06", daysToGo: 5 };
  const raceWeek = { ...week, model: { ...week.model, header } };
  it("an unverified edition stores no edition; a verified one stays", () => {
    expect((sc.withVerifiedEdition(raceWeek, false) as unknown as { model: { header: unknown } }).model.header).toEqual({ kind: "race", editionId: null, daysToGo: 5 });
    expect(sc.withVerifiedEdition(raceWeek, true)).toBe(raceWeek);
    expect((sc.withVerifiedEdition({ ...week, model: { ...week.model, header: { kind: "block", block: 2 } } }, false) as unknown as { model: { header: unknown } }).model.header).toEqual({ kind: "block", block: 2 });
  });
  it("the functions wire the flag, the caps and the report rules", () => {
    const pub = readFileSync("supabase/functions/share-card-publish/index.ts", "utf8");
    expect(pub).toContain("shareLinksAllowed");
    expect(pub).toContain('from("profiles").select("features")');
    expect(pub).toContain("CAP_ERRCODES");
    expect(pub).toContain("withVerifiedEdition");
    const c = readFileSync("supabase/functions/c/index.ts", "utf8");
    expect(c).toContain('.is("reporter_id", null)');
    expect(c).toContain('from("profiles").select("features")');
    expect(readFileSync("supabase/migrations/20261218192052_share_cards.sql", "utf8")).toContain("reason <> 'share_page'");
  });
});
