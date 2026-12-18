// The pure core of a public share card: what `c` and `share-card-publish` accept and serve
// (Deno + Vitest + the app's serializer). docs/share-link.md, "Level B".
import { CHEERS_MAX } from "./liveCheer.mjs";

export const SITE_ORIGIN = "https://run.camboulive.solutions";

// ---- token (server-minted: 128 random bits, base64url) ----------------------------------------
export const SHARE_CARD_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
export const isCardToken = (v) => typeof v === "string" && SHARE_CARD_TOKEN_RE.test(v);

// 16 random bytes -> 22 chars. The caller supplies the randomness (crypto.getRandomValues).
export function mintCardToken(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 16) throw new Error("mintCardToken: need 16 bytes");
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---- limits -------------------------------------------------------------------------------------
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_CARD_BYTES = 48 * 1024;
export const MAX_PNG_BYTES = 512 * 1024;
export const PNG_W = 1080;
export const PNG_H = 1920;
export const CREATED_PER_DAY = 20;
export const LIVE_PER_USER = 1000;
export const IMAGES_PER_DAY = 2000;
export const IMAGE_WINDOW_MS = 10 * 60 * 1000;
export const IMAGE_TTL_DAYS = 30;
export const READ_RATE_DEFAULT = 60;
export const REPORT_RATE_DEFAULT = 5;
export const MAX_PATHS = 64;
export const MAX_POINTS = 4000;
// Mirrors drawCard.ts (pinned by publicCard.test.ts).
export const ROUTE_BOX = { x: 26, y: 64, w: 308, h: 300 };
export const ROUTE_STROKE = 14;

// A rate limit's env value as a limit: anything that is not a positive whole number is the default.
export function rateMax(raw, fallback) {
  const n = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

// ---- the key allowlist ----------------------------------------------------------------------------
const seq = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
const DIST = ["1k", "5k", "10k", "hm", "fm"];
const ACTIVITIES = ["bike", "elliptical", "rower", "other"];
const TYPES = ["EASY", "TEMPO", "INTERVALS", "LONG", "RACE", "WALK", "OTHER"];
const PHASES = ["BASE", "BUILD", "PEAK", "TAPER", "RACE", "RECOVERY"];

export const CARD_TYPES = TYPES;
export const CARD_PHASES = PHASES;
export const CARD_ACTIVITIES = ACTIVITIES;

const K = {
  headline: [...seq("shareCard.head.run.r", 6), ...seq("shareCard.head.pb.p", 3)],
  footer: ["shareCard.footer", "shareCard.footerStores"],
  tag: ["shareCard.number.tagPb", "shareCard.number.tagFirst"],
  dist: DIST.map((d) => `bestEfforts.dist.${d}`),
  activity: ACTIVITIES.map((a) => `shareCard.activity.${a}`),
  type: TYPES.map((x) => `common.types.${x}`),
  phase: PHASES.map((x) => `common.phases.${x}`),
  runType: ["shareCard.week.run"],
  faster: ["shareCard.number.faster"],
  cheers: ["shareCard.cheers", "shareCard.cheersMax"],
  stat: ["distance", "time", "pace", "hr", "elevation"].map((s) => `shareCard.stat.${s}`),
};

// Every concrete key a card may carry (the test pins each to en/fr/es).
export const CARD_KEYS = [...new Set(Object.values(K).flat())];
const set = (name) => new Set(K[name]);
const S = Object.fromEntries(Object.keys(K).map((k) => [k, set(k)]));

// ---- per-field figures ------------------------------------------------------------------------------
const DUR = /^\d{1,3}(:\d\d){1,2}$|^--(:--)?$/;
const KM = /^\d{1,4}([.,]\d)?$/;
const PACE = /^\d{1,2}:\d\d$|^--:--$/;
const ELEV = /^\+\d{1,5}$/;
const HR = /^\d{2,3}$/;
const DELTA = /^\d{1,2} s$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EDITION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RUN_FIGURE = /^(\d{1,3}(:\d\d){1,2}|--(:--)?|\d{1,4}([.,]\d)? km)$/;
const RUN_LINE_ITEM = /^(\d{1,3}(:\d\d){1,2}|--(:--)?|\d{1,4}([.,]\d)? km|\d{1,2}:\d\d \/km|--:-- \/km|\+\d{1,5} m|\d{2,3} bpm)$/;

// label key -> [figure format, the one unit it may carry (null = none)]
const STAT_RULES = {
  "shareCard.stat.distance": [KM, "km"],
  "shareCard.stat.time": [DUR, null],
  "shareCard.stat.pace": [PACE, "/km"],
  "shareCard.stat.hr": [HR, "bpm"],
  "shareCard.stat.elevation": [ELEV, "m"],
};

// ---- strings: a second wall behind the formats -------------------------------------------------------------
const BAD_CHARS = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069<>]/u;
export function isCleanString(s) {
  if (typeof s !== "string" || s.length > 200 || BAD_CHARS.test(s)) return false;
  const n = s.normalize("NFKC").toLowerCase();
  return !(n.includes("://") || n.includes("www.") || n.includes("@") || /\.\p{L}{2,}/u.test(n));
}

// ---- the source attribution ----------------------------------------------------------------------------------
export const SOURCE_BRANDS = ["Apple Watch", "Garmin", "COROS", "Suunto", "Polar"];
const SOURCE_MODEL = /^[A-Za-z0-9 +-]{1,32}$/;

// A known brand plus an optional model, else null. A brand with an unusable model keeps the brand:
// the attribution the imports write must not be lost to a long model name.
export function normalizeSource(s) {
  if (typeof s !== "string") return null;
  const brand = SOURCE_BRANDS.find((b) => s === b || s.startsWith(b + " "));
  if (!brand) return null;
  const rest = s.slice(brand.length + 1);
  return rest && SOURCE_MODEL.test(rest) && isCleanString(rest) ? `${brand} ${rest}` : brand;
}

// ---- the validator: rebuilds the card field by field, never passes input through ------------------------------
class Bad extends Error {}
const bad = (where) => { throw new Bad(where); };
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// Exactly these keys: required ones present, no others.
function shape(v, required, optional = [], where = "object") {
  if (!isObj(v)) bad(where);
  for (const k of required) if (!(k in v)) bad(`${where}.${k}`);
  for (const k of Object.keys(v)) if (!required.includes(k) && !optional.includes(k)) bad(`${where}.${k}`);
  return v;
}

const int = (v, lo, hi, where) => (Number.isInteger(v) && v >= lo && v <= hi ? v : bad(where));
const num = (v, lo, hi, where) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : bad(where));
const oneOf = (v, list, where) => (list.includes(v) ? v : bad(where));
const bool = (v, where) => (typeof v === "boolean" ? v : bad(where));
const figure = (v, re, where) => (typeof v === "string" && re.test(v) && isCleanString(v) ? v : bad(where));
const orNull = (v, f) => (v === null ? null : f(v));

function realDate(v, where) {
  if (typeof v !== "string" || !DATE.test(v)) bad(where);
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1970 || y > 2100 || t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) bad(where);
  return v;
}

// { key, vars? } with the key from `allowed` and vars only where the key takes them.
function line(v, allowed, where) {
  shape(v, ["key"], ["vars"], where);
  if (!allowed.has(v.key)) bad(`${where}.key`);
  if (v.key === "shareCard.cheers") {
    shape(v.vars, ["count"], [], `${where}.vars`);
    return { key: v.key, vars: { count: int(v.vars.count, 1, CHEERS_MAX, `${where}.vars.count`) } };
  }
  if (v.key === "shareCard.number.faster") {
    shape(v.vars, ["delta"], [], `${where}.vars`);
    return { key: v.key, vars: { delta: figure(v.vars.delta, new RegExp(`${DELTA.source}|${DUR.source}`), `${where}.vars.delta`) } };
  }
  if ("vars" in v) bad(`${where}.vars`);
  return { key: v.key };
}

function stat(v, where) {
  shape(v, ["label", "value"], ["unit"], where);
  const label = line(v.label, S.stat, `${where}.label`);
  const [re, unit] = STAT_RULES[label.key];
  const out = { label, value: figure(v.value, re, `${where}.value`) };
  if (unit === null ? "unit" in v : v.unit !== unit) bad(`${where}.unit`);
  if (unit !== null) out.unit = unit;
  return out;
}

const stats = (v, where) => (Array.isArray(v) && v.length >= 1 && v.length <= 5 ? v.map((s, i) => stat(s, `${where}[${i}]`)) : bad(where));

function routeModel(v) {
  shape(v, ["headline", "pill", "stats"], [], "model");
  return {
    headline: line(v.headline, S.headline, "model.headline"),
    pill: orNull(v.pill, (p) => {
      shape(p, ["dist", "time"], [], "model.pill");
      return { dist: oneOf(p.dist, K.dist, "model.pill.dist"), time: figure(p.time, DUR, "model.pill.time") };
    }),
    stats: stats(v.stats, "model.stats"),
  };
}

function numberModel(v) {
  shape(v, ["tag", "label", "figure", "context", "stats"], ["unit"], "model");
  const unit = "unit" in v ? oneOf(v.unit, ["km"], "model.unit") : undefined;
  const out = {
    tag: orNull(v.tag, (l) => line(l, S.tag, "model.tag")),
    label: orNull(v.label, (l) => line(l, new Set([...K.dist, ...K.activity]), "model.label")),
    figure: figure(v.figure, unit ? KM : DUR, "model.figure"),
    context: orNull(v.context, (l) => line(l, S.faster, "model.context")),
    stats: stats(v.stats, "model.stats"),
  };
  if (unit) out.unit = unit;
  return out;
}

function weekModel(v) {
  shape(v, ["header", "weekN", "weekM", "phase", "days", "done", "planned", "weekKm", "runDay", "runType"], [], "model");
  const h = v.header;
  if (!isObj(h)) bad("model.header");
  let header;
  if (h.kind === "race") {
    shape(h, ["kind", "editionId", "daysToGo"], [], "model.header");
    header = {
      kind: "race",
      editionId: orNull(h.editionId, (e) => (typeof e === "string" && EDITION_ID.test(e) ? e : bad("model.header.editionId"))),
      daysToGo: int(h.daysToGo, 0, 1000, "model.header.daysToGo"),
    };
  } else if (h.kind === "block") {
    shape(h, ["kind", "block"], [], "model.header");
    header = { kind: "block", block: int(h.block, 1, 200, "model.header.block") };
  } else bad("model.header.kind");
  if (!Array.isArray(v.days) || v.days.length !== 7) bad("model.days");
  shape(v.runDay, ["weekday"], [], "model.runDay");
  return {
    header,
    weekN: int(v.weekN, 1, 60, "model.weekN"),
    weekM: int(v.weekM, 1, 60, "model.weekM"),
    phase: orNull(v.phase, (l) => line(l, S.phase, "model.phase")),
    days: v.days.map((d, i) => {
      shape(d, ["state", "isRunDay"], [], `model.days[${i}]`);
      return { state: oneOf(d.state, ["done", "open", "rest"], `model.days[${i}].state`), isRunDay: bool(d.isRunDay, `model.days[${i}].isRunDay`) };
    }),
    done: int(v.done, 0, 21, "model.done"),
    planned: int(v.planned, 0, 21, "model.planned"),
    weekKm: num(v.weekKm, 0, 2000, "model.weekKm"),
    runDay: { weekday: int(v.runDay.weekday, 0, 6, "model.runDay.weekday") },
    runType: line(v.runType, new Set([...K.type, ...K.runType]), "model.runType"),
  };
}

const R = ROUTE_STROKE;
const X0 = ROUTE_BOX.x - R, X1 = ROUTE_BOX.x + ROUTE_BOX.w + R, Y0 = ROUTE_BOX.y - R, Y1 = ROUTE_BOX.y + ROUTE_BOX.h + R;

function routeShape(v) {
  shape(v, ["paths"], [], "shape");
  if (!Array.isArray(v.paths) || v.paths.length > MAX_PATHS) bad("shape.paths");
  let total = 0;
  const paths = v.paths.map((p, i) => {
    if (!Array.isArray(p) || p.length < 2) bad(`shape.paths[${i}]`);
    total += p.length;
    if (total > MAX_POINTS) bad("shape.points");
    return p.map((pt, j) => {
      if (!Array.isArray(pt) || pt.length !== 2) bad(`shape.paths[${i}][${j}]`);
      return [Math.round(num(pt[0], X0, X1, "shape.x") * 10) / 10, Math.round(num(pt[1], Y0, Y1, "shape.y") * 10) / 10];
    });
  });
  return { paths };
}

const COMMON = ["v", "locale", "style", "source", "cheers"];

// -> { ok: true, card } with a rebuilt card, or { ok: false, reason }. The reason is for logs and tests only.
export function validatePublicCard(json) {
  try {
    if (new TextEncoder().encode(JSON.stringify(json)).length > MAX_CARD_BYTES) bad("size");
    if (!isObj(json)) bad("card");
    if (json.v !== 1) bad("v");
    const locale = oneOf(json.locale, ["en", "fr", "es"], "locale");
    const style = oneOf(json.style, ["route", "number", "week"], "style");
    const own = style === "route" ? ["date", "footer", "showRoute", "shape", "model"]
      : style === "number" ? ["date", "model"] : ["runFigure", "runLine", "model"];
    shape(json, [...COMMON, ...own], [], "card");
    if (json.source !== null && typeof json.source !== "string") bad("source");
    const head = { v: 1, locale, source: normalizeSource(json.source), cheers: orNull(json.cheers, (l) => line(l, S.cheers, "cheers")) };
    let card;
    if (style === "route") {
      const showRoute = bool(json.showRoute, "showRoute");
      card = { ...head, style, model: routeModel(json.model), date: realDate(json.date, "date"),
        footer: line(json.footer, S.footer, "footer"), showRoute, shape: orNull(json.shape, routeShape) };
      if (showRoute && !card.shape) bad("showRoute");
    } else if (style === "number") {
      card = { ...head, style, model: numberModel(json.model), date: realDate(json.date, "date") };
    } else {
      const runLine = typeof json.runLine === "string" && json.runLine.length <= 64 ? json.runLine : bad("runLine");
      // Empty for an indoor session with nothing past its time.
      if (runLine && !runLine.split(" · ").every((p) => RUN_LINE_ITEM.test(p) && isCleanString(p))) bad("runLine");
      card = { ...head, style, model: weekModel(json.model), runFigure: figure(json.runFigure, RUN_FIGURE, "runFigure"), runLine };
    }
    return { ok: true, card };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, reason: e.message };
    return { ok: false, reason: "malformed" };
  }
}

// The card as `c` serves it: the race title from verified catalogue rows, never from the stored card.
export function servedCard(card, title) {
  const h = card?.style === "week" ? card.model.header : null;
  if (!h || h.kind !== "race" || !h.editionId || !title) return card;
  return { ...card, model: { ...card.model, header: { ...h, title: String(title) } } };
}

// A port of src/utils/races.ts editionLabel (parity-tested): "Behobia-San Sebastián 2026".
export function editionLabel(name, date) {
  const year = String(date || "").slice(0, 4);
  return [name, year].filter(Boolean).join(" ");
}

// Canonical bytes of a validated card (the validator rebuilds in a fixed key order) and their SHA-256 hex.
export const canonicalCard = (card) => JSON.stringify(card);
export async function cardHash(card) {
  const bytes = new TextEncoder().encode(canonicalCard(card));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- the PNG: header parsing only ----------------------------------------------------------------------------------
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const PNG_ANCILLARY_OK = ["sRGB", "iCCP", "gAMA", "cHRM", "pHYs", "iDOT"];

// -> { ok: true } or { ok: false, reason }. Chunk lengths are bounded by the bytes at hand; no CRC or pixel is read.
export function checkPng(bytes) {
  const no = (reason) => ({ ok: false, reason });
  if (!(bytes instanceof Uint8Array)) return no("type");
  if (bytes.length > MAX_PNG_BYTES) return no("size");
  if (bytes.length < 8 || PNG_SIG.some((b, i) => bytes[i] !== b)) return no("signature");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = (at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  let at = 8;
  let first = true, idat = false, idatDone = false;
  while (at < bytes.length) {
    if (at + 12 > bytes.length) return no("truncated");
    const len = dv.getUint32(at);
    const name = type(at + 4);
    const end = at + 12 + len;
    if (len > 0x7fffffff || end > bytes.length) return no("truncated");
    if (first) {
      if (name !== "IHDR" || len !== 13) return no("ihdr");
      const d = at + 8;
      if (dv.getUint32(d) !== PNG_W || dv.getUint32(d + 4) !== PNG_H) return no("dimensions");
      if (bytes[d + 8] !== 8) return no("bitDepth");
      if (bytes[d + 9] !== 2 && bytes[d + 9] !== 6) return no("colourType");
      if (bytes[d + 10] !== 0 || bytes[d + 11] !== 0) return no("method");
      if (bytes[d + 12] !== 0) return no("interlace");
      first = false;
    } else if (name === "IDAT") {
      if (idatDone) return no("idatOrder");
      idat = true;
    } else {
      if (idat) idatDone = true;
      if (name === "IEND") {
        if (len !== 0) return no("iend");
        if (end !== bytes.length) return no("trailing");
        return idat ? { ok: true } : no("noIdat");
      }
      if (!PNG_ANCILLARY_OK.includes(name)) return no(`chunk:${name}`);
    }
    at = end;
  }
  return no("noIend");
}

// ---- the page's head: the template with the card's preview image swapped in ---------------------------------------------
const metaRe = (attr, key) => new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*/?>`, "g");
export const CARD_PAGE_SENTINEL = '<meta name="rc-page" content="card">';

// A malformed token, a template without the sentinel, or any tag not found exactly once: the template unchanged.
export function cardPageHtml(template, token) {
  if (typeof template !== "string" || !template.includes(CARD_PAGE_SENTINEL) || !isCardToken(token)) return template;
  const url = `${SITE_ORIGIN}/c/${token}.png`;
  const swaps = [
    [metaRe("property", "og:image"), `<meta property="og:image" content="${url}" />`],
    [metaRe("name", "twitter:image"), `<meta name="twitter:image" content="${url}" />`],
  ];
  let html = template;
  for (const [re, tag] of swaps) {
    if ((html.match(re) || []).length !== 1) return template;
    html = html.replace(re, tag);
  }
  // The template may carry the homepage's 1200 x 630; the card is 1080 x 1920.
  for (const [key, v] of [["og:image:width", PNG_W], ["og:image:height", PNG_H]]) {
    const re = metaRe("property", key);
    if ((html.match(re) || []).length === 1) html = html.replace(re, `<meta property="${key}" content="${v}" />`);
  }
  return html;
}
