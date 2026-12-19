// "The coach speaks up when something changes" (premium; docs/monetization.md). Deterministic and
// client-side: no model call until the runner taps. At most one signal, most pressing first.
// @ts-expect-error Shared edge-function ESM has no TypeScript declarations yet.
import * as sharedWeeks from "../../supabase/functions/_shared/coach/weeks.mjs";
import { isCrossTraining } from "../types";
import { RAMP_FACTOR, RAMP_SLACK_KM } from "./coachValidation";
import { ymd } from "./format";
import { overdueSessions } from "./overdue";
import type { Plan, Run, SettingsState } from "../types";

const weeks = sharedWeeks as { mondayOf: (d: string) => string; addDays: (d: string, n: number) => string };

export type CoachSignal =
  | { kind: "overdue"; count: number }
  | { kind: "load"; weekKm: number; refKm: number }
  | { kind: "hr"; bpm: number };

// (a) Untouched sessions still inside overdue's own lookback.
export const SIGNAL_OVERDUE_MIN = 3;
// (b) Logged running km in the last 7 days against the busier of the two weeks before it, past the
// coach's own ramp ceiling (ref * RAMP_FACTOR + RAMP_SLACK_KM), and only off a real base.
export const SIGNAL_LOAD_MIN_REF_KM = 10;
// (c) Median heart rate of recent easy runs against the runner's own earlier ones at a similar pace.
export const SIGNAL_HR_RECENT_DAYS = 21;
export const SIGNAL_HR_BASELINE_DAYS = 63;
export const SIGNAL_HR_MIN_RECENT = 3;
export const SIGNAL_HR_MIN_BASELINE = 4;
export const SIGNAL_HR_PACE_BAND = 0.06;
export const SIGNAL_HR_MIN_RUN_KM = 3;
export const SIGNAL_HR_MIN_BPM = 6;
// The same cause is not raised again for this many days after it was answered.
export const SIGNAL_SAME_KIND_DAYS = 21;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

const isRunning = (r: Run) => !isCrossTraining(r) && r.type !== "WALK" && r.km > 0;

function loadSignal(runs: Run[], todayStr: string): CoachSignal | null {
  const sum = (i: number) => {
    const to = weeks.addDays(todayStr, -7 * i), from = weeks.addDays(to, -6);
    const inWin = runs.filter(r => isRunning(r) && r.date >= from && r.date <= to);
    return { km: inWin.reduce((t, r) => t + r.km, 0), race: inWin.some(r => r.type === "RACE") };
  };
  const now = sum(0);
  const ref = Math.max(sum(1).km, sum(2).km);
  if (now.race || ref < SIGNAL_LOAD_MIN_REF_KM) return null;
  if (now.km <= ref * RAMP_FACTOR + RAMP_SLACK_KM) return null;
  return { kind: "load", weekKm: Math.round(now.km), refKm: Math.round(ref) };
}

function hrSignal(runs: Run[], todayStr: string): CoachSignal | null {
  const easy = runs.filter(r => r.type === "EASY" && isRunning(r) && (r.hr ?? 0) > 0 && r.km >= SIGNAL_HR_MIN_RUN_KM && (r.durationSec ?? 0) > 0);
  const pace = (r: Run) => (r.durationSec ?? 0) / r.km;
  const recentFrom = weeks.addDays(todayStr, -SIGNAL_HR_RECENT_DAYS + 1);
  const baseFrom = weeks.addDays(recentFrom, -SIGNAL_HR_BASELINE_DAYS);
  const recent = easy.filter(r => r.date >= recentFrom && r.date <= todayStr);
  if (recent.length < SIGNAL_HR_MIN_RECENT) return null;
  const centre = median(recent.map(pace));
  const near = (r: Run) => Math.abs(pace(r) - centre) <= centre * SIGNAL_HR_PACE_BAND;
  const recentNear = recent.filter(near);
  const base = easy.filter(r => r.date >= baseFrom && r.date < recentFrom && near(r));
  if (recentNear.length < SIGNAL_HR_MIN_RECENT || base.length < SIGNAL_HR_MIN_BASELINE) return null;
  const bpm = Math.round(median(recentNear.map(r => r.hr as number)) - median(base.map(r => r.hr as number)));
  return bpm >= SIGNAL_HR_MIN_BPM ? { kind: "hr", bpm } : null;
}

// Not while the weekly review owns the week (the caller passes whether it does), and nothing in the
// week of the last answered signal, nor the same cause again inside SIGNAL_SAME_KIND_DAYS.
export function coachSignals(
  runs: Run[], plan: Plan | null, settings: Pick<SettingsState, "coachSignalSeen">, today: Date,
  opts: { reviewWeek?: boolean } = {},
): CoachSignal | null {
  if (opts.reviewWeek || !plan?.weeks?.length) return null;
  const todayStr = ymd(today);
  const seen = settings.coachSignalSeen;
  if (seen && seen.week === weeks.mondayOf(todayStr)) return null;
  const overdue = overdueSessions(plan, today).length;
  const candidates: (CoachSignal | null)[] = [
    overdue >= SIGNAL_OVERDUE_MIN ? { kind: "overdue", count: overdue } : null,
    loadSignal(runs, todayStr),
    hrSignal(runs, todayStr),
  ];
  const quiet = (c: CoachSignal) => !!seen && seen.kind === c.kind && weeks.addDays(seen.week, SIGNAL_SAME_KIND_DAYS) > todayStr;
  return candidates.find((c): c is CoachSignal => !!c && !quiet(c)) ?? null;
}

export const signalWeek = (today: Date) => weeks.mondayOf(ymd(today));
