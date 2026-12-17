// The free monthly taste of the route finder (docs/monetization.md, "The route finder taste").
// Pure decisions only: route-suggest owns the counter reads and writes. Plain ESM (Deno + Vitest).

export const FREE_TASTE_PER_MONTH = 2;

// Dormant unless the function env flag says exactly "true" (or "1"): anything else is today's behaviour.
export function freeTasteEnabled(flag) {
  const v = String(flag ?? "").trim().toLowerCase();
  return v === "true" || v === "1";
}

// "premium" is never governed by the taste; "taste" only with the flag on; otherwise "denied".
export function routeAccess({ premium, flag }) {
  if (premium) return "premium";
  return freeTasteEnabled(flag) ? "taste" : "denied";
}

// Calendar month in UTC, as YYYY-MM-DD strings that compare against the usage table's `day`.
export function monthBounds(now = Date.now()) {
  const d = new Date(now);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const day = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
  return { start: day(y, m, 1), end: day(y, m + 1, 0), resetsOn: day(y, m + 1, 1) };
}

// Uses this month from the per-day rows. null = the read failed or came back malformed: no taste.
export function monthUsed(rows) {
  if (!Array.isArray(rows)) return null;
  let sum = 0;
  for (const r of rows) {
    const c = Number(r?.count);
    if (!Number.isFinite(c)) return null;
    sum += Math.max(0, c);
  }
  return sum;
}

// `used` already INCLUDES the unit just charged for this request. over = the charge must be refunded.
export function tasteState(used, resetsOn, cap = FREE_TASTE_PER_MONTH) {
  const u = Math.max(0, Math.floor(Number(used) || 0));
  return { over: u > cap, used: Math.min(u, cap), limit: cap, remaining: Math.max(0, cap - u), resetsOn };
}
