// What a visitor asked for on a public page, carried through sign-up (docs/race-group.md,
// "Carrying the invite through sign-up"; docs/watch-cta.md). Written only because they tapped a
// button there ("Join", "Start my plan"), never on load, and never in an auth request. One stash,
// so the latest tap wins: `join` (a group invite) or `start` (the watch page's plan button).

import { isGroupToken } from "../raceGroupInvite";

export const LANDING_INTENT_KEY = "rc_landing_intent";
export const LANDING_INTENT_TTL_MS = 24 * 3600 * 1000;
// The one query param the watch page's button sends; only it is read and stripped from the URL.
export const START_PARAM = "start";

export type LandingAuth = "signup" | "signin";
export type JoinIntent = { token: string; editionId: string; auth: LandingAuth };
export type PlanIntent = { auth: "signup" };
type Stored =
  | { v: 1; join: string; editionId: string; auth: LandingAuth; at: number }
  | { v: 1; start: "plan"; auth: "signup"; at: number };
type Parsed = ({ kind: "join" } & JoinIntent) | ({ kind: "plan" } & PlanIntent);

const EDITION_ID_RE = /^[a-z0-9][a-z0-9.-]{0,159}$/;

const read = (): string | null => {
  try { return localStorage.getItem(LANDING_INTENT_KEY); } catch { return null; }
};
const write = (v: Stored): boolean => {
  try { localStorage.setItem(LANDING_INTENT_KEY, JSON.stringify(v)); return true; } catch { return false; }
};
const drop = () => {
  try { localStorage.removeItem(LANDING_INTENT_KEY); } catch { /* storage blocked */ }
};

// A stash that is junk, from another version or older than the TTL is not an intent.
function parse(raw: string | null, now: number): Parsed | null {
  if (!raw) return null;
  let v: Record<string, unknown> | null = null;
  try { v = JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
  if (!v || v.v !== 1 || typeof v.at !== "number" || !Number.isFinite(v.at)) return null;
  if (now - v.at >= LANDING_INTENT_TTL_MS || v.at > now + 60000) return null;
  if (v.start === "plan") return v.auth === "signup" ? { kind: "plan", auth: "signup" } : null;
  if (!isGroupToken(v.join) || typeof v.editionId !== "string" || !EDITION_ID_RE.test(v.editionId)) return null;
  if (v.auth !== "signup" && v.auth !== "signin") return null;
  return { kind: "join", token: v.join as string, editionId: v.editionId, auth: v.auth };
}

// Reads without spending it; an expired or junk stash is removed on the way.
function peek(now: number): Parsed | null {
  const raw = read();
  const intent = parse(raw, now);
  if (raw && !intent) drop();
  return intent;
}

// Only ever called from a button's click handler. False when storage is blocked (the page still goes on).
export function captureJoinIntent({ token, editionId, auth }: JoinIntent, now = Date.now()): boolean {
  if (!isGroupToken(token) || !EDITION_ID_RE.test(editionId)) return false;
  return write({ v: 1, join: token, editionId, auth, at: now });
}

export function capturePlanIntent(now = Date.now()): boolean {
  return write({ v: 1, start: "plan", auth: "signup", at: now });
}

export function peekJoinIntent(now = Date.now()): JoinIntent | null {
  const p = peek(now);
  return p?.kind === "join" ? { token: p.token, editionId: p.editionId, auth: p.auth } : null;
}

export function peekPlanIntent(now = Date.now()): PlanIntent | null {
  return peek(now)?.kind === "plan" ? { auth: "signup" } : null;
}

// Which form the sign-in screen opens on, whatever the stash asks for.
export const peekLandingAuth = (now = Date.now()): LandingAuth | undefined => peek(now)?.auth;

// Reads and spends it: a second call finds nothing.
export function consumeJoinIntent(now = Date.now()): JoinIntent | null {
  const intent = peekJoinIntent(now);
  if (intent) drop();
  return intent;
}

export function consumePlanIntent(now = Date.now()): PlanIntent | null {
  const intent = peekPlanIntent(now);
  if (intent) drop();
  return intent;
}

// The watch page's button lands on `/?...&start=plan` (through /get). Stash it, since an OAuth
// round trip loses the query, and return the URL without that one param (UTMs stay for analytics).
export function adoptLandingFromUrl(
  search: string, now = Date.now(),
): { adopted: boolean; search: string } {
  const params = new URLSearchParams(search);
  if (!params.has(START_PARAM)) return { adopted: false, search };
  const adopted = params.get(START_PARAM) === "plan" && capturePlanIntent(now);
  params.delete(START_PARAM);
  const rest = params.toString();
  return { adopted, search: rest ? `?${rest}` : "" };
}

// Sign-out: the stash is another account's business.
export const clearLandingIntent = drop;
