// The admin panel's pure half: who gets in and what a request may carry. Vitest covers it
// (src/utils/adminPanel.test.ts). docs/admin-panel.md.

import { jwtClaims } from "./appleAuth.ts";

// A session is admitted only while its last authenticator code is this recent.
export const MAX_CODE_AGE_SEC = 12 * 3600;
export const MAX_RANGE_DAYS = 800;
// Code attempts allowed per account inside the window before the door shuts for its remainder.
export const MAX_CODE_TRIES = 5;
export const CODE_TRY_WINDOW_SEC = 15 * 60;

export const ADMIN_ORIGIN = "https://admin.run.camboulive.solutions";

export type Gate = { ok: true; sessionId: string } | { ok: false; reason: "forbidden" };

// ADMIN_USER_ID holds one id, or several separated by commas or spaces.
export function adminIds(raw: string | null | undefined): string[] {
  return String(raw ?? "").split(/[\s,]+/).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
}

// `jwt` must already be verified (auth.getUser succeeded on it): this only reads its claims.
// The code is a separate step, tied to the session id read here.
export function checkAdmin({ userId, jwt, ids }: { userId: string | null | undefined; jwt: unknown; ids: string[] }): Gate {
  if (!userId || !ids.includes(userId)) return { ok: false, reason: "forbidden" };
  const claims = jwtClaims(jwt);
  if (claims?.sub !== userId) return { ok: false, reason: "forbidden" };
  const sid = claims.session_id;
  if (typeof sid !== "string" || !sid || sid.length > 80) return { ok: false, reason: "forbidden" };
  return { ok: true, sessionId: sid };
}

// Where a session stands with its authenticator code, from when it last gave one.
export function codeState(unlockedAtSec: number | null, nowSec: number): "ok" | "code_required" | "code_stale" {
  if (unlockedAtSec === null || !Number.isFinite(unlockedAtSec)) return "code_required";
  return nowSec - unlockedAtSec > MAX_CODE_AGE_SEC || unlockedAtSec > nowSec + 300 ? "code_stale" : "ok";
}

// ── The authenticator code (RFC 6238: SHA-1, 30 s, 6 digits) ─────────────────
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Decode(raw: string): Uint8Array | null {
  const clean = raw.replace(/[\s=-]/g, "").toUpperCase();
  if (!clean || [...clean].some((c) => !B32.includes(c))) return null;
  const out: number[] = [];
  let bits = 0, acc = 0;
  for (const c of clean) {
    acc = (acc << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); }
  }
  return new Uint8Array(out);
}

// ADMIN_TOTP_SECRET: base32, at least 160 bits. Anything less closes the door.
export function totpKey(raw: string | null | undefined): Uint8Array | null {
  const key = base32Decode(String(raw ?? ""));
  return key && key.length >= 20 ? key : null;
}

export async function totpAt(key: Uint8Array, step: number): Promise<string> {
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setUint32(4, step >>> 0);
  new DataView(msg.buffer).setUint32(0, Math.floor(step / 2 ** 32));
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, msg));
  const o = mac[19]! & 0xf;
  const n = ((mac[o]! & 0x7f) << 24) | (mac[o + 1]! << 16) | (mac[o + 2]! << 8) | mac[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}

// The time step a code belongs to (this one, or one either side for clock drift), or null.
export async function matchTotp(key: Uint8Array, code: unknown, nowSec: number): Promise<number | null> {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  const now = Math.floor(nowSec / 30);
  let hit: number | null = null;
  for (const step of [now - 1, now, now + 1]) {
    const want = await totpAt(key, step);
    let diff = 0;
    for (let i = 0; i < 6; i++) diff |= want.charCodeAt(i) ^ code.charCodeAt(i);
    if (diff === 0 && hit === null) hit = step;
  }
  return hit;
}

// Claims one attempt: recorded first and counted after, so parallel guesses cannot all read a count
// below the limit. A shut door records nothing, so it reopens when the window has passed.
export async function takeCodeTry(count: () => Promise<number>, record: () => Promise<void>): Promise<boolean> {
  if (await count() >= MAX_CODE_TRIES) return false;
  await record();
  return await count() <= MAX_CODE_TRIES;
}

// The captcha in front of the code step (Cloudflare Turnstile), checked here and not by Supabase Auth, whose switch
// is project-wide and would ask every runner. Anything but a clear yes is a no, an unset secret included.
export async function captchaPassed(secret: string, token: unknown, send: typeof fetch = fetch): Promise<boolean> {
  if (!secret || typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const res = await send("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json() as { success?: unknown } | null;
    return res.ok && body?.success === true;
  } catch {
    return false;
  }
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

const SEEN_RACE = ["name", "city", "country", "url", "terrain", "lat", "lng", "distances"];
const SEEN_EDITION = ["date", "distance_km", "elevation"];
const pickSeen = (v: unknown, keys: string[]): Record<string, unknown> | null | undefined => {
  if (v === undefined) return undefined;
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const plain = (x: unknown) => x === null || typeof x === "string" || typeof x === "number";
  const ok = keys.every((k) => plain(o[k]) || (k === "distances" && Array.isArray(o[k]) && o[k].length <= 20 && o[k].every(plain)));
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
