// Race group invite tokens: the one shape the SQL check, the edge function and the client agree on
// (docs/race-group.md). 32 lowercase hex = a UUID without dashes, minted by the database.
export const GROUP_TOKEN_RE = /^[0-9a-f]{32}$/;

export function isGroupToken(value) {
  return typeof value === "string" && GROUP_TOKEN_RE.test(value);
}

export const PREVIEW_MAX_BODY = 512;

// The POST body of group-invite: { t: token, open?: true }. Null = a bad request (400).
export function previewBody(raw) {
  let body;
  try { body = JSON.parse(raw); } catch { return null; }
  if (!body || typeof body !== "object" || typeof body.t !== "string" || body.t.length > 64) return null;
  return { token: body.t, open: body.open === true };
}

export const RATE_MAX_DEFAULT = 30;

// GROUP_INVITE_RATE_MAX as a limit: anything that is not a positive whole number (NaN would disable it) is the default.
export function rateMax(raw, fallback = RATE_MAX_DEFAULT) {
  const n = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

// Only the page's first read counts an open, and never a crawler or link-preview fetcher.
export function countsOpen(open, isBotUa) {
  return open === true && !isBotUa;
}

const str = (v, max) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

// The RPC result as the page sees it: a whitelist, so nothing the database adds later can leak.
// Anything that is not a well-formed ok/full answer is the one `gone` shape.
export function previewResponse(data) {
  const gone = { state: "gone" };
  if (!data || typeof data !== "object") return gone;
  const { state, editionId, race, inviter, count } = data;
  if (state !== "ok" && state !== "full") return gone;
  const name = str(race?.name, 300), date = str(race?.date, 10), who = str(inviter, 200);
  const id = str(editionId, 200);
  if (!name || !date || !who || !id || !Number.isInteger(count) || count < 1 || count > 12) return gone;
  const distanceKm = typeof race.distanceKm === "number" && Number.isFinite(race.distanceKm) ? race.distanceKm : null;
  return {
    state, editionId: id,
    race: { name, date, distanceKm, city: str(race.city, 200) },
    inviter: who, count,
  };
}
