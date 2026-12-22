// The admin panel's pure half: who gets in and what a request may carry. Vitest covers it
// (src/utils/adminPanel.test.ts). docs/admin-panel.md.

import { jwtClaims } from "./appleAuth.ts";

// A session is admitted only while its last authenticator code is this recent.
export const MAX_CODE_AGE_SEC = 12 * 3600;
export const MAX_RANGE_DAYS = 800;

export const ADMIN_ORIGIN = "https://admin.run.camboulive.solutions";

export type Gate =
  | { ok: true; sessionId: string | null }
  | { ok: false; reason: "forbidden" | "mfa_required" | "mfa_stale" };

// ADMIN_USER_ID holds one id, or several separated by commas or spaces.
export function adminIds(raw: string | null | undefined): string[] {
  return String(raw ?? "").split(/[\s,]+/).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
}

// `jwt` must already be verified (auth.getUser succeeded on it): this only reads its claims.
export function checkAdmin(
  { userId, jwt, ids, nowSec }: { userId: string | null | undefined; jwt: unknown; ids: string[]; nowSec: number },
): Gate {
  if (!userId || !ids.includes(userId)) return { ok: false, reason: "forbidden" };
  const claims = jwtClaims(jwt);
  if (claims?.sub !== userId) return { ok: false, reason: "forbidden" };
  if (claims.aal !== "aal2") return { ok: false, reason: "mfa_required" };
  const amr = Array.isArray(claims.amr) ? claims.amr : [];
  const codeAt = Math.max(-1, ...amr
    .filter((m): m is { method: string; timestamp: number } =>
      !!m && typeof m === "object" && (m as { method?: unknown }).method === "totp" &&
      typeof (m as { timestamp?: unknown }).timestamp === "number")
    .map((m) => m.timestamp));
  if (codeAt < 0 || nowSec - codeAt > MAX_CODE_AGE_SEC || codeAt > nowSec + 300) return { ok: false, reason: "mfa_stale" };
  return { ok: true, sessionId: typeof claims.session_id === "string" ? claims.session_id.slice(0, 80) : null };
}

// The Origin a response may name: the panel's own, or the one extra a dev secret allows. Never `*`.
export function allowedOrigin(origin: string | null, extra: string | null | undefined): string | null {
  if (!origin) return null;
  return origin === ADMIN_ORIGIN || (!!extra && origin === extra) ? origin : null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = (s: unknown): number | null => {
  if (typeof s !== "string" || !DAY.test(s)) return null;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== s ? null : ms;
};

export function parseRange(from: unknown, to: unknown): { from: string; to: string } | null {
  const a = dayMs(from), b = dayMs(to);
  if (a === null || b === null || a > b || (b - a) / 86400000 > MAX_RANGE_DAYS) return null;
  return { from: from as string, to: to as string };
}

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

export type CrawlKey = { source: string; source_key: string; date: string };
export function parseCrawlKey(v: unknown): CrawlKey | null {
  const o = v as Partial<CrawlKey> | null;
  if (!o || typeof o !== "object") return null;
  if (!text(o.source, 60) || !text(o.source_key, 400) || dayMs(o.date) === null) return null;
  return { source: o.source, source_key: o.source_key, date: o.date as string };
}

const num = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

// Only the fields a maintainer corrects; the table's own checks judge the values.
export function parseRaceFix(v: unknown): Record<string, string | number> | null {
  if (v === null || v === undefined) return {};
  if (typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>, out: Record<string, string | number> = {};
  for (const [k, val] of Object.entries(o)) {
    if ((k === "name" || k === "city") && text(val, 200)) out[k] = val.trim();
    else if (k === "country" && text(val, 2)) out[k] = val.toUpperCase();
    else if (k === "url" && text(val, 300)) out[k] = val.trim();
    else if (k === "terrain" && (val === "road" || val === "trail" || val === "")) out[k] = val;
    else if (k === "lat" && num(val, -90, 90)) out[k] = val;
    else if (k === "lng" && num(val, -180, 180)) out[k] = val;
    else return null;
  }
  return out;
}

export function parseEditionFix(v: unknown): Record<string, string | number> | null {
  if (v === null || v === undefined) return {};
  if (typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>, out: Record<string, string | number> = {};
  for (const [k, val] of Object.entries(o)) {
    if (k === "date" && dayMs(val) !== null) out[k] = val as string;
    else if (k === "distance_km" && num(val, 0.001, 500)) out[k] = val;
    else if (k === "elevation" && num(val, 0, 20000) && Number.isInteger(val)) out[k] = val;
    else return null;
  }
  return out;
}

export const parseId = (v: unknown, max = 200): string | null => (text(v, max) && v.length > 0 ? v : null);
export const parseNote = (v: unknown): string | null => (v === undefined || v === null ? "" : text(v, 300) ? v.trim() : null);
export const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const SEEN_RACE = ["name", "city", "country", "url", "terrain"];
const SEEN_EDITION = ["date", "distance_km", "elevation"];
const pickSeen = (v: unknown, keys: string[]): Record<string, unknown> | null | undefined => {
  if (v === undefined) return undefined;
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const ok = keys.every((k) => o[k] === null || typeof o[k] === "string" || typeof o[k] === "number");
  return ok ? Object.fromEntries(keys.map((k) => [k, o[k]])) : null;
};

// What the panel displayed when the maintainer decided; the SQL refuses a row that no longer matches.
export function parseSeen(v: unknown): { race?: Record<string, unknown>; edition?: Record<string, unknown> } | null {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) return null;
  const race = pickSeen((v as Record<string, unknown>).race, SEEN_RACE);
  const edition = pickSeen((v as Record<string, unknown>).edition, SEEN_EDITION);
  if (race === null || edition === null) return null;
  return { ...(race && { race }), ...(edition && { edition }) };
}
