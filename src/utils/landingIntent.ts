// What a visitor asked for on a public page, carried through sign-up (docs/race-group.md,
// "Carrying the invite through sign-up"). Written only when they tap a button there, never on load,
// and never in an auth request or a URL. One intent for now: `join` (a group invite).

import { isGroupToken } from "../raceGroupInvite";

export const LANDING_INTENT_KEY = "rc_landing_intent";
export const LANDING_INTENT_TTL_MS = 24 * 3600 * 1000;

export type LandingAuth = "signup" | "signin";
export type JoinIntent = { token: string; editionId: string; auth: LandingAuth };
type Stored = { v: 1; join: string; editionId: string; auth: LandingAuth; at: number };

const EDITION_ID_RE = /^[a-z0-9][a-z0-9.-]{0,159}$/;

const read = (): string | null => {
  try { return localStorage.getItem(LANDING_INTENT_KEY); } catch { return null; }
};
const drop = () => {
  try { localStorage.removeItem(LANDING_INTENT_KEY); } catch { /* storage blocked */ }
};

// A stash that is junk, from another version or older than the TTL is not an intent.
function parse(raw: string | null, now: number): JoinIntent | null {
  if (!raw) return null;
  let v: Partial<Stored> | null = null;
  try { v = JSON.parse(raw) as Partial<Stored>; } catch { return null; }
  if (!v || v.v !== 1 || typeof v.at !== "number" || !Number.isFinite(v.at)) return null;
  if (now - v.at >= LANDING_INTENT_TTL_MS || v.at > now + 60000) return null;
  if (!isGroupToken(v.join) || typeof v.editionId !== "string" || !EDITION_ID_RE.test(v.editionId)) return null;
  if (v.auth !== "signup" && v.auth !== "signin") return null;
  return { token: v.join as string, editionId: v.editionId, auth: v.auth };
}

// Only ever called from a button's click handler. False when storage is blocked (the page still goes on).
export function captureJoinIntent({ token, editionId, auth }: JoinIntent, now = Date.now()): boolean {
  if (!isGroupToken(token) || !EDITION_ID_RE.test(editionId)) return false;
  try {
    localStorage.setItem(LANDING_INTENT_KEY, JSON.stringify({ v: 1, join: token, editionId, auth, at: now } satisfies Stored));
    return true;
  } catch {
    return false;
  }
}

// Reads without spending it; an expired or junk stash is removed on the way.
export function peekJoinIntent(now = Date.now()): JoinIntent | null {
  const raw = read();
  const intent = parse(raw, now);
  if (raw && !intent) drop();
  return intent;
}

// Reads and spends it: a second call finds nothing.
export function consumeJoinIntent(now = Date.now()): JoinIntent | null {
  const intent = peekJoinIntent(now);
  if (intent) drop();
  return intent;
}

// Sign-out: the stash is another account's business.
export const clearLandingIntent = drop;
