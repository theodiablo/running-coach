// When the weekly coach review is on offer (docs/coach-agent.md, "Weekly review").
// @ts-expect-error Shared edge-function ESM has no TypeScript declarations yet.
import * as sharedWeeks from "../../supabase/functions/_shared/coach/weeks.mjs";
import { ymd } from "./format";
import type { Plan } from "../types";

const weeks = sharedWeeks as {
  mondayOf: (day: string) => string;
  addDays: (day: string, n: number) => string;
  WEEKLY_REVIEW_MARK: string;
};

export const WEEKLY_REVIEW_MARK = weeks.WEEKLY_REVIEW_MARK;
export const isReviewReport = (report: unknown) => String(report ?? "").startsWith(WEEKLY_REVIEW_MARK);

// Offered Monday to Thursday; later than that the week it reviews is old news.
const OFFER_DAYS = 4;

// The week (its Monday) a review is due for, or null: the plan must have held training
// last week, and this week's review must not have been opened or declined already.
export function weeklyReviewDue(plan: Plan | null | undefined, seenWeek: string | undefined, now: Date = new Date()): string | null {
  const today = ymd(now);
  const week = weeks.mondayOf(today);
  if (seenWeek === week || today >= weeks.addDays(week, OFFER_DAYS)) return null;
  const last = weeks.addDays(week, -7);
  const trained = (plan?.weeks ?? []).some(w => w.startDate === last && (w.sessions ?? []).some(s => s.type !== "RACE"));
  return trained ? week : null;
}
