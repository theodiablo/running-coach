// Week windows. THE definition of an elapsed week for both halves (Deno can't import from
// src; src/utils/plan.ts wraps it): a week owns [startDate, startDate + 7) and is elapsed
// once that span has ended. A rebuild keeps elapsed weeks (carryProgress) as the training
// record, so load rules and the model's plan context use the live weeks only.

const dayMs = 86400000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export const todayYmd = (): string => new Date().toISOString().slice(0, 10);

export const addDays = (ymd: string, n: number): string =>
  new Date(new Date(ymd + "T00:00:00Z").getTime() + n * dayMs).toISOString().slice(0, 10);

// A malformed startDate reads as NOT elapsed on purpose: the structural
// MALFORMED check owns that week, and silently dropping it out of the load
// rules would hide it from them instead.
export const isElapsedWeek = (w: { startDate?: string | undefined } | null | undefined, today: string = todayYmd()): boolean => {
  const start = (w && w.startDate) || "";
  return YMD.test(start) && addDays(start, 7) <= today;
};

export const mondayOf = (ymd: string): string => addDays(ymd, -((new Date(ymd + "T00:00:00Z").getUTCDay() + 6) % 7));

// Round 0 of a weekly review opens with this instead of anything the runner typed.
export const WEEKLY_REVIEW_MARK = "[Weekly review]";

// The week a review is written for. The runner's own Monday wins over the server's UTC one
// when it is a real Monday no more than a day ahead of it and a week behind.
export function reviewWeek(clientWeek?: unknown, today: string = todayYmd()): string {
  const w = String(clientWeek ?? "");
  const ok = YMD.test(w) && mondayOf(w) === w && w <= addDays(today, 1) && w >= addDays(today, -7);
  return ok ? w : mondayOf(today);
}
