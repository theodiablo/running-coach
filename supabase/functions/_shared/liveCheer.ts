// The pure half of live-cheer (Deno + Vitest + the watch page). Detail: docs/cheers.md.

// The ledger's per-broadcast ceiling: the migration's `check (cheers between 0 and 500)` and live_cheer()'s least().
export const CHEERS_MAX = 500;
export const CHEERS_PER_REQUEST = 5;
export const CHEERS_PER_LOAD = 10;
export const CHEER_MAX_BODY = 256;
export const CHEER_RATE_DEFAULT = 20;

// `{ t: string, n: integer 1..5 }` or null (a 400). The token's shape is judged later: a malformed one is a 202, never a refusal.
export function parseCheerBody(text: unknown): { token: string; n: number } | null {
  if (typeof text !== "string" || text.length > CHEER_MAX_BODY) return null;
  let body: unknown;
  try { body = JSON.parse(text); } catch { return null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { t, n } = body as { t?: unknown; n?: unknown };
  if (typeof t !== "string" || typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > CHEERS_PER_REQUEST) return null;
  return { token: t, n };
}

// LIVE_CHEER_RATE_MAX as a limit: anything that is not a positive whole number (NaN would disable it) is the default.
export function rateMax(raw: unknown, fallback: number = CHEER_RATE_DEFAULT): number {
  const n = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

// The status the function answers for an RPC outcome: a counted, capped or dead-token cheer is the one 202.
export function cheerStatus(error: { code?: string } | null | undefined): number {
  if (!error) return 202;
  return error.code === "PGRST202" ? 503 : 500;
}
