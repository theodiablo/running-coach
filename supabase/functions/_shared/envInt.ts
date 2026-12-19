// A numeric env limit: a non-negative integer, else the default. A bare Number() turns "abc" into NaN, and
// every `x >= NaN` is false, so a typo would silently lift the limit.
export function envInt(raw: unknown, fallback: number): number {
  if (raw == null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}
