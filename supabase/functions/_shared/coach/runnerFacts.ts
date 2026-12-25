// One definition each of two reads the app (src/types.ts, src/utils/hr.ts) and the coach
// share. Plain TS, no imports: Deno bundles supabase/functions only, so the app re-exports.

// Cross-training: a logged session that isn't running ("OTHER", the type an indoor session
// saves as). Draws the running/not-running line for every aggregate. Callers that also need
// distance (km > 0) or to exclude walks say so themselves.
export const isCrossTraining = (run?: { type?: unknown } | null): boolean => String(run?.type ?? "").toUpperCase() === "OTHER";

// Runner age from `birthYear`; implausible values (outside 10..90) read as unknown (null).
// `today` is injectable.
export function runnerAge(s?: { birthYear?: unknown } | null, today: Date = new Date()): number | null {
  const birthYear = Number(s?.birthYear) || 0;
  if (!birthYear) return null;
  const age = today.getFullYear() - birthYear;
  return age >= 10 && age <= 90 ? age : null;
}
