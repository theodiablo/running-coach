// The pure core of a public share card: what `c` and `share-card-publish` accept and serve
// (Deno + Vitest + the app's serializer). docs/share-link.md, "Level B".
import { CHEERS_MAX } from "./liveCheer.ts";

export const SITE_ORIGIN = "https://run.camboulive.solutions";

// ---- token (server-minted: 128 random bits, base64url) ----------------------------------------
export const SHARE_CARD_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
export const isCardToken = (v: unknown): v is string => typeof v === "string" && SHARE_CARD_TOKEN_RE.test(v);

// 16 random bytes -> 22 chars. The caller supplies the randomness (crypto.getRandomValues).
export function mintCardToken(bytes: Uint8Array): string {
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
// The database's card column check (`card::text` is jsonb's spaced form, up to ~1.25x the compact bytes).
export const DB_CARD_TEXT_BYTES = 64 * 1024;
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
export function rateMax(raw: unknown, fallback: number): number {
  const n = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

// ---- the key allowlist ----------------------------------------------------------------------------
const seq = (prefix: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
const DIST = ["1k", "5k", "10k", "hm", "fm"];
const ACTIVITIES = ["bike", "elliptical", "rower", "other"];
const TYPES = ["EASY", "TEMPO", "INTERVALS", "LONG", "RACE", "WALK", "OTHER"];
const PHASES = ["BASE", "BUILD", "PEAK", "TAPER", "RACE", "RECOVERY"];

export const CARD_TYPES = TYPES;
export const CARD_PHASES = PHASES;
export const CARD_ACTIVITIES = ACTIVITIES;

const K = {
  headline: [...seq("shareCard.head.run.r", 6), ...seq("shareCard.head.pb.p", 3), ...seq("shareCard.head.race.r", 4)],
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
const set = (name: keyof typeof K) => new Set<string>(K[name]);
const S = Object.fromEntries(Object.keys(K).map((k) => [k, set(k as keyof typeof K)])) as Record<keyof typeof K, Set<string>>;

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
const STAT_RULES: Record<string, readonly [RegExp, string | null]> = {
  "shareCard.stat.distance": [KM, "km"],
  "shareCard.stat.time": [DUR, null],
  "shareCard.stat.pace": [PACE, "/km"],
  "shareCard.stat.hr": [HR, "bpm"],
  "shareCard.stat.elevation": [ELEV, "m"],
};

// ---- strings: a second wall behind the formats -------------------------------------------------------------
const BAD_CHARS = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069<>]/u;
export function isCleanString(s: unknown): boolean {
  if (typeof s !== "string" || s.length > 200 || BAD_CHARS.test(s)) return false;
  const n = s.normalize("NFKC").toLowerCase();
  return !(n.includes("://") || n.includes("www.") || n.includes("@") || /\.\p{L}{2,}/u.test(n));
}

// ---- the source attribution ----------------------------------------------------------------------------------
export const SOURCE_BRANDS = ["Apple Watch", "Garmin", "COROS", "Suunto", "Polar"];

// Garmin's licence makes "Garmin [device model]" mandatory on anything derived from its data (docs/integrations-garmin.md),
// so a Garmin model survives in a shape that cannot carry prose: a series word, then at most one figure and two tokens.
const GARMIN_SERIES = ["Forerunner", "Fenix", "Fēnix", "Epix", "Venu", "Vivoactive", "Instinct", "Enduro", "Edge", "Approach", "Lily",
  "Vivosmart", "Vivomove", "Swim", "Descent", "MARQ", "Tactix", "Quatix", "D2", "Bounce"];
const GARMIN_WORDS = ["Pro", "Plus", "S", "X", "Solar", "LTE", "Mini", "Sapphire", "Mercury", "Titanium", "Sport", "Music", "XT", "Dual", "Power"];
const GARMIN_FIGURE = /^\d{1,4}[A-Za-z]?$/;
const canon = (list: readonly string[], w: string) => list.find((x) => x.toLowerCase() === w.toLowerCase());

function garminSource(rest: string): string {
  if (rest === "Connect") return "Garmin Connect";
  const [series, ...extra] = rest.split(" ");
  const name = canon(GARMIN_SERIES, series!);
  if (!name || extra.length > 2 || extra.filter((t) => GARMIN_FIGURE.test(t)).length > 1) return "Garmin";
  const kept: string[] = [];
  for (const t of extra) {
    const w = GARMIN_FIGURE.test(t) ? t : canon(GARMIN_WORDS, t);
    if (!w) return "Garmin";
    kept.push(w);
  }
  return ["Garmin", name, ...kept].join(" ");
}

// An allowlisted brand (Garmin with its constrained model), else null; any other brand keeps the brand alone.
export function normalizeSource(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const brand = SOURCE_BRANDS.find((b) => s === b || s.startsWith(b + " "));
  if (brand === "Garmin") return garminSource(s.slice(7));
  return brand ?? null;
}

// ---- the validator: rebuilds the card field by field, never passes input through ------------------------------
class Bad extends Error {}
function bad(where: string): never { throw new Bad(where); }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export type Line = { key: string; vars?: { count: number } | { delta: string } };
type Stat = { label: Line; value: string; unit?: string };
type RouteModel = { headline: Line; pill: { dist: string; time: string } | null; stats: Stat[] };
type NumberModel = { tag: Line | null; label: Line | null; figure: string; context: Line | null; stats: Stat[]; unit?: "km" };
export type WeekHeader =
  | { kind: "race"; editionId: string | null; daysToGo: number; title?: string }
  | { kind: "block"; block: number };
type WeekModel = {
  header: WeekHeader;
  weekN: number;
  weekM: number;
  phase: Line | null;
  days: { state: "done" | "open" | "rest"; isRunDay: boolean }[];
  done: number;
  planned: number;
  weekKm: number;
  runDay: { weekday: number };
  runType: Line;
};
export type XY = [number, number];
export type PublicCard = { v: 1; locale: "en" | "fr" | "es"; source: string | null; cheers: Line | null } & (
  | { style: "route"; model: RouteModel; date: string; footer: Line; showRoute: boolean; shape: { paths: XY[][] } | null }
  | { style: "number"; model: NumberModel; date: string }
  | { style: "week"; model: WeekModel; runFigure: string; runLine: string });
export type CardValidation = { ok: boolean; card?: PublicCard; reason?: string };

// Exactly these keys: required ones present, no others.
function shape(v: unknown, required: string[], optional: string[] = [], where = "object"): asserts v is Record<string, unknown> {
  if (!isObj(v)) bad(where);
  for (const k of required) if (!(k in v)) bad(`${where}.${k}`);
  for (const k of Object.keys(v)) if (!required.includes(k) && !optional.includes(k)) bad(`${where}.${k}`);
}

const int = (v: unknown, lo: number, hi: number, where: string): number =>
  (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : bad(where));
const num = (v: unknown, lo: number, hi: number, where: string): number =>
  (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : bad(where));
const oneOf = <const T extends string>(v: unknown, list: readonly T[], where: string): T => list.find((x) => x === v) ?? bad(where);
const bool = (v: unknown, where: string): boolean => (typeof v === "boolean" ? v : bad(where));
const figure = (v: unknown, re: RegExp, where: string): string =>
  (typeof v === "string" && re.test(v) && isCleanString(v) ? v : bad(where));
const orNull = <T>(v: unknown, f: (v: unknown) => T): T | null => (v === null ? null : f(v));

function realDate(v: unknown, where: string): string {
  if (typeof v !== "string" || !DATE.test(v)) bad(where);
  const [y, m, d] = v.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1970 || y > 2100 || t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) bad(where);
  return v;
}

// { key, vars? } with the key from `allowed` and vars only where the key takes them.
function line(v: unknown, allowed: ReadonlySet<string>, where: string): Line {
  shape(v, ["key"], ["vars"], where);
  if (typeof v.key !== "string" || !allowed.has(v.key)) bad(`${where}.key`);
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

function stat(v: unknown, where: string): Stat {
  shape(v, ["label", "value"], ["unit"], where);
  const label = line(v.label, S.stat, `${where}.label`);
  const [re, unit] = STAT_RULES[label.key]!;
  const out: Stat = { label, value: figure(v.value, re, `${where}.value`) };
  if (unit === null ? "unit" in v : v.unit !== unit) bad(`${where}.unit`);
  if (unit !== null) out.unit = unit;
  return out;
}

const stats = (v: unknown, where: string): Stat[] => (Array.isArray(v) && v.length >= 1 && v.length <= 5 ? v.map((s, i) => stat(s, `${where}[${i}]`)) : bad(where));

function routeModel(v: unknown): RouteModel {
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

function numberModel(v: unknown): NumberModel {
  shape(v, ["tag", "label", "figure", "context", "stats"], ["unit"], "model");
  const unit = "unit" in v ? oneOf(v.unit, ["km"], "model.unit") : undefined;
  const out: NumberModel = {
    tag: orNull(v.tag, (l) => line(l, S.tag, "model.tag")),
    label: orNull(v.label, (l) => line(l, new Set([...K.dist, ...K.activity]), "model.label")),
    figure: figure(v.figure, unit ? KM : DUR, "model.figure"),
    context: orNull(v.context, (l) => line(l, S.faster, "model.context")),
    stats: stats(v.stats, "model.stats"),
  };
  if (unit) out.unit = unit;
  return out;
}

function weekModel(v: unknown): WeekModel {
  shape(v, ["header", "weekN", "weekM", "phase", "days", "done", "planned", "weekKm", "runDay", "runType"], [], "model");
  const h = v.header;
  if (!isObj(h)) bad("model.header");
  let header: WeekHeader;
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
  const days: unknown[] = v.days;
  shape(v.runDay, ["weekday"], [], "model.runDay");
  return {
    header,
    weekN: int(v.weekN, 1, 60, "model.weekN"),
    weekM: int(v.weekM, 1, 60, "model.weekM"),
    phase: orNull(v.phase, (l) => line(l, S.phase, "model.phase")),
    days: days.map((d, i) => {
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

function routeShape(v: unknown): { paths: XY[][] } {
  shape(v, ["paths"], [], "shape");
  if (!Array.isArray(v.paths) || v.paths.length > MAX_PATHS) bad("shape.paths");
  let total = 0;
  const rawPaths: unknown[] = v.paths;
  const paths = rawPaths.map((p, i): XY[] => {
    if (!Array.isArray(p) || p.length < 2) bad(`shape.paths[${i}]`);
    const pts: unknown[] = p;
    total += pts.length;
    if (total > MAX_POINTS) bad("shape.points");
    return pts.map((pt, j): XY => {
      if (!Array.isArray(pt) || pt.length !== 2) bad(`shape.paths[${i}][${j}]`);
      return [Math.round(num(pt[0], X0, X1, "shape.x") * 10) / 10, Math.round(num(pt[1], Y0, Y1, "shape.y") * 10) / 10];
    });
  });
  return { paths };
}

const COMMON = ["v", "locale", "style", "source", "cheers"];

// -> { ok: true, card } with a rebuilt card, or { ok: false, reason }. The reason is for logs and tests only.
export function validatePublicCard(json: unknown): CardValidation {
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
    const head = { v: 1 as const, locale, source: normalizeSource(json.source), cheers: orNull(json.cheers, (l) => line(l, S.cheers, "cheers")) };
    let card: PublicCard;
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

// The card as `c` serves it: a race header never carries the stored edition id, only the title rebuilt from
// verified catalogue rows (the key stays, null: the client validates the same shape).
export function servedCard(card: PublicCard, title?: unknown): PublicCard {
  const week = card?.style === "week" ? card : null;
  const h = week?.model.header;
  if (!week || !h || h.kind !== "race") return card;
  const header: WeekHeader = { ...h, editionId: null };
  if (title) header.title = String(title);
  return { ...week, model: { ...week.model, header } };
}

// A card whose race edition is not a verified catalogue row stores no edition at all.
export function withVerifiedEdition(card: PublicCard, verified: unknown): PublicCard {
  const week = card?.style === "week" ? card : null;
  const h = week?.model.header;
  if (!week || !h || h.kind !== "race" || !h.editionId || verified) return card;
  return { ...week, model: { ...week.model, header: { ...h, editionId: null } } };
}

// A port of src/utils/races.ts editionLabel (parity-tested): "Behobia-San Sebastián 2026".
export function editionLabel(name: unknown, date: unknown): string {
  const year = String(date || "").slice(0, 4);
  return [name, year].filter(Boolean).join(" ");
}

// Canonical bytes of a validated card (the validator rebuilds in a fixed key order) and their SHA-256 hex.
export const canonicalCard = (card: PublicCard): string => JSON.stringify(card);
export async function cardHash(card: PublicCard): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalCard(card));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- the PNG: header parsing only ----------------------------------------------------------------------------------
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const PNG_ANCILLARY_OK = ["sRGB", "iCCP", "gAMA", "cHRM", "pHYs", "iDOT"];

// The inflated size of the IDAT stream when it is exactly `want` bytes of scanlines (each starting with a valid
// filter byte), else null; aborts as soon as the output passes `want` (a zip bomb costs `want` bytes, never more).
async function inflatedExactly(data: Uint8Array<ArrayBuffer>, want: number, rowLen: number): Promise<boolean> {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  writer.write(data).then(() => writer.close()).catch(() => {});
  const reader = ds.readable.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (let at = Math.ceil(size / rowLen) * rowLen - size; at < value.length; at += rowLen) if (value[at]! > 4) return false;
      size += value.length;
      if (size > want) { await reader.cancel().catch(() => {}); return false; }
    }
  } catch {
    return false;
  }
  return size === want;
}

// -> { ok: true } or { ok: false, reason }. Chunk lengths are bounded by the bytes at hand; no CRC is read, but the
// IDAT stream must inflate to exactly one 1080 x 1920 image of filtered scanlines.
export async function checkPng(bytes: unknown): Promise<{ ok: boolean; reason?: string }> {
  const no = (reason: string) => ({ ok: false, reason });
  if (!(bytes instanceof Uint8Array)) return no("type");
  if (bytes.length > MAX_PNG_BYTES) return no("size");
  if (bytes.length < 8 || PNG_SIG.some((b, i) => bytes[i] !== b)) return no("signature");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = (at: number) => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
  let at = 8;
  let first = true, idat = false, idatDone = false, bpp = 0;
  const idats: Uint8Array[] = [];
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
      bpp = bytes[d + 9] === 2 ? 3 : 4;
      if (bytes[d + 10] !== 0 || bytes[d + 11] !== 0) return no("method");
      if (bytes[d + 12] !== 0) return no("interlace");
      first = false;
    } else if (name === "IDAT") {
      if (idatDone) return no("idatOrder");
      idat = true;
      idats.push(bytes.subarray(at + 8, at + 8 + len));
    } else {
      if (idat) idatDone = true;
      if (name === "IEND") {
        if (len !== 0) return no("iend");
        if (end !== bytes.length) return no("trailing");
        if (!idat) return no("noIdat");
        const data = new Uint8Array(idats.reduce((n, c) => n + c.length, 0));
        let o = 0;
        for (const c of idats) { data.set(c, o); o += c.length; }
        const rowLen = 1 + PNG_W * bpp;
        return (await inflatedExactly(data, rowLen * PNG_H, rowLen)) ? { ok: true } : no("pixels");
      }
      if (!PNG_ANCILLARY_OK.includes(name)) return no(`chunk:${name}`);
    }
    at = end;
  }
  return no("noIend");
}

// ---- the page's head: the template with the card's preview image swapped in ---------------------------------------------
const metaRe = (attr: string, key: string): RegExp => new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*/?>`, "g");
export const CARD_PAGE_SENTINEL = '<meta name="rc-page" content="card">';

// A malformed token, a template without the sentinel, or any tag not found exactly once: the template unchanged.
export function cardPageHtml(template: string, token: unknown): string {
  if (typeof template !== "string" || !template.includes(CARD_PAGE_SENTINEL) || !isCardToken(token)) return template;
  const url = `${SITE_ORIGIN}/c/${token}.png`;
  const swaps: [RegExp, string][] = [
    [metaRe("property", "og:image"), `<meta property="og:image" content="${url}" />`],
    [metaRe("name", "twitter:image"), `<meta name="twitter:image" content="${url}" />`],
  ];
  let html = template;
  for (const [re, tag] of swaps) {
    if ((html.match(re) || []).length !== 1) return template;
    html = html.replace(re, tag);
  }
  // The template may carry the homepage's 1200 x 630; the card is 1080 x 1920.
  for (const [key, v] of [["og:image:width", PNG_W], ["og:image:height", PNG_H]] as const) {
    const re = metaRe("property", key);
    if ((html.match(re) || []).length === 1) html = html.replace(re, `<meta property="${key}" content="${v}" />`);
  }
  return html;
}

// ---- the functions' pure halves (`c`, `share-card-publish`) ----------------------------------------------------------------
export const REPORT_REASON = "share_page";
export const IMAGE_STALE_MS = 24 * 3600 * 1000;
export const CARD_API_MAX_BODY = 1024;
export const RATE_WINDOW_MS = 60000;
export const RATE_MAX_KEYS = 5000;
const DAY_MS = 24 * 3600 * 1000;

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-card-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "7200",
};

// What the function sees of `/c/<token>`, `/c/<token>.png` or a direct `/c`; a malformed token is kept as null.
export function parseCardRoute(pathname: unknown): { kind: "api" | "png" | "page"; token: string | null } | null {
  const m = /^(?:\/functions\/v1)?\/c(?:\/([^/]*))?\/?$/.exec(String(pathname ?? ""));
  if (!m) return null;
  if (m[1] === undefined || m[1] === "") return { kind: "api", token: null };
  const png = m[1].endsWith(".png");
  const token = png ? m[1].slice(0, -4) : m[1];
  return { kind: png ? "png" : "page", token: isCardToken(token) ? token : null };
}

// POST /c body: `{t, open?, report?}` and nothing else; null when it is anything else.
export function parseCardPost(text: unknown): { t: string; open: boolean; report: boolean } | null {
  if (typeof text !== "string" || text.length > CARD_API_MAX_BODY) return null;
  let b: unknown;
  try { b = JSON.parse(text); } catch { return null; }
  if (!isObj(b) || typeof b.t !== "string" || b.t.length > 64) return null;
  if (Object.keys(b).some((k) => !["t", "open", "report"].includes(k))) return null;
  for (const k of ["open", "report"]) if (b[k] !== undefined && typeof b[k] !== "boolean") return null;
  return { t: b.t, open: b.open === true, report: b.report === true };
}

// A read counts only for a well-formed token, an explicit `open`, and a client that is not a crawler.
export const countsCardOpen = (token: unknown, open: unknown, isBotUa: unknown): boolean => Boolean(token) && open === true && !isBotUa;

export const cardOpenOutcome = (row: { revoked_at?: unknown; card?: unknown } | null | undefined): "ok" | "gone" => (row && row.revoked_at == null && row.card ? "ok" : "gone");

// Start of the UTC day of `now` (the report dedupe window), as an ISO string.
export const utcDayStart = (now: number | string | Date): string => `${new Date(now).toISOString().slice(0, 10)}T00:00:00.000Z`;

// An image row more than a day past its expiry: the purge is not running.
export const isStaleImage = (expiresAt: string | null | undefined, now: number): boolean => {
  const t = Date.parse(expiresAt ?? "");
  return Number.isFinite(t) && now - t > IMAGE_STALE_MS;
};

// live image = row exists and not expired and card not revoked (the one definition).
export const hasLiveImage = (
  row: { revoked_at?: unknown; image_expires_at?: string | null; share_card_images?: unknown } | null | undefined,
  now: number,
): boolean =>
  !!row && row.revoked_at == null && Date.parse(row.image_expires_at ?? "") > now && Boolean(embedded(row.share_card_images));
// PostgREST embeds a one-to-one as an object, a one-to-many as an array.
export const embedded = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

export function cardImageHeaders(live: boolean): Record<string, string> {
  return {
    "Content-Type": "image/png",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": live ? "public, max-age=0, s-maxage=60" : "no-store",
  };
}
export const CARD_PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "public, max-age=0, s-maxage=60",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "x-rc-html": "1",
};

// bytea over PostgREST: sent and returned as `\x<hex>`.
export const toByteaHex = (bytes: ArrayLike<number>): string => `\\x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
export function fromByteaHex(s: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof s !== "string" || !/^\\x([0-9a-f]{2})*$/i.test(s)) return null;
  const out = new Uint8Array((s.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 + i * 2, 4 + i * 2), 16);
  return out;
}
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

// The body's bytes, or null past `max`, counted as they stream (a chunked request has no Content-Length).
export async function readCappedBytes(body: ReadableStream<Uint8Array> | null | undefined, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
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
  return all;
}

// A per-key fixed-window limiter with bounded bookkeeping (live-watch's, as a factory). -> (key, now) => limited?
export function makeRateLimiter(max: number, windowMs = RATE_WINDOW_MS, maxKeys = RATE_MAX_KEYS) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (key: string, now = Date.now()): boolean => {
    const e = hits.get(key);
    if (!e || now >= e.resetAt) {
      if (hits.size >= maxKeys) {
        for (const [k, v] of hits) if (now >= v.resetAt) hits.delete(k);
        if (hits.size >= maxKeys) hits.clear();
      }
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return 1 > max;
    }
    e.count += 1;
    return e.count > max;
  };
}

// share-card-publish JSON body -> one action, or null. `card` is validated separately.
const RUN_ID = /^[^\u0000-\u001f\u007f]{1,200}$/;
export type PublishRequest =
  | { action: "publish"; runId: string; card: unknown }
  | { action: "remove"; token: string }
  | { action: "remove_run"; runId: string }
  | { action: "remove_all" };
export function parsePublishRequest(text: unknown): PublishRequest | null {
  if (typeof text !== "string" || text.length > MAX_BODY_BYTES) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!isObj(parsed)) return null;
  const b = parsed;
  const only = (keys: string[]) => Object.keys(b).every((k) => ["action", ...keys].includes(k));
  switch (b.action) {
    case "publish":
      return only(["runId", "card"]) && typeof b.runId === "string" && RUN_ID.test(b.runId) && "card" in b
        ? { action: "publish", runId: b.runId, card: b.card } : null;
    case "remove":
      return only(["token"]) && isCardToken(b.token) ? { action: "remove", token: b.token } : null;
    case "remove_run":
      return only(["runId"]) && typeof b.runId === "string" && RUN_ID.test(b.runId) ? { action: "remove_run", runId: b.runId } : null;
    case "remove_all":
      return only([]) ? { action: "remove_all" } : null;
    default:
      return null;
  }
}

// The rollout switch: the global `app_config.share_links`, or `share_links` in this account's `profiles.features`.
export const SHARE_LINKS_FEATURE = "share_links";
export const shareLinksAllowed = (cfgRow: { share_links?: unknown } | null | undefined, features: unknown): boolean =>
  cfgRow?.share_links === true || (Array.isArray(features) && features.includes(SHARE_LINKS_FEATURE));

// The errcodes of the database's cap triggers (migration 20261218192052), as the statuses the function answers.
export const CAP_ERRCODES = { RC001: { status: "limit", which: "day" }, RC002: { status: "limit", which: "total" },
  RC003: { status: "limit", which: "global" }, RC004: { status: "invalid" } };

// Publish caps from the counts the function read. `created` counts tombstones; `live` does not.
export function publishLimit({ created, live }: { created: number; live: number }): "day" | "total" | null {
  if (created >= CREATED_PER_DAY) return "day";
  if (live >= LIVE_PER_USER) return "total";
  return null;
}

// The image upload for a token's row (owner-filtered by the query): "ok" | "invalid" | "global" | "upload".
// `row` = { created_at, image_expires_at, sha256 | null } or null; `globalToday` = images stored in the last day.
export function imageDecision({ row, sha256, now, globalToday }: {
  row: { created_at: string; image_expires_at?: unknown; sha256: string | null } | null;
  sha256: string;
  now: number;
  globalToday: number;
}): "ok" | "invalid" | "global" | "upload" {
  if (!row) return "invalid";
  if (row.sha256) return row.sha256 === sha256 ? "ok" : "invalid";
  if (now - Date.parse(row.created_at) > IMAGE_WINDOW_MS) return "invalid";
  if (globalToday >= IMAGES_PER_DAY) return "global";
  return "upload";
}

export const imageExpiry = (now: number): string => new Date(now + IMAGE_TTL_DAYS * DAY_MS).toISOString();
