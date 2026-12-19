// Recovery after the race: the rules and the ONE date rule for the validator,
// the runner's plan edits and the coach's tools. Plain dependency-free TS like
// validation.ts (imported by Deno and by the Vite app / Vitest); the app's
// typed wrapper is src/utils/recovery.ts. Detail: docs/training-plan.md.

import { addDays } from "./weeks.ts";

export type CoachSd = { kind: string; variant?: string; activity?: string; minutes?: number; km?: number };
export type CoachSession = {
  id: string; date: string; type: string; km: number; pace?: number | null | undefined; desc: string;
  sd?: CoachSd; done?: boolean; skipped?: boolean; runId?: string | null; editionId?: string | null;
};
export type CoachWeek = {
  weekNumber: number; startDate: string; phase: string; sessions: CoachSession[]; leadIn?: boolean;
};
export type RecoveryWindow = { race: string; km: number; until: string };
export type CoachGoal = {
  kind?: string; target?: string; distanceKm?: number | string; light?: boolean; blockWeeks?: number; startDate?: string;
};
export type CoachPlan = {
  weeks: CoachWeek[]; raceDate: string; goal?: CoachGoal; recovery?: RecoveryWindow; openedAfter?: RecoveryWindow;
  targetPace?: number; style?: string; startLongKm?: number; longRunPeakKm?: number;
};
type MaybePlan = CoachPlan | null | undefined;

// By distance raced: `days` of easy-only running counted from race day, the
// first `rest` of them with no session at all.
export const RECOVERY_RULES: RecoveryRule[] = [
  { maxKm: 7.5, days: 4, rest: 1 },
  { maxKm: 16, days: 6, rest: 2 },
  { maxKm: 30, days: 12, rest: 2 },
  { maxKm: 45, days: 21, rest: 3 },
  { maxKm: Infinity, days: 26, rest: 4 },
];

// Over this, a new plan's first training week carries no quality.
export const FIRST_WEEK_BACK_KM = 16;

export type RecoveryRule = { maxKm: number; days: number; rest: number };

export const recoveryRule = (km: unknown): RecoveryRule => {
  const d = Number(km) || 0;
  return RECOVERY_RULES.find(r => d <= r.maxKm) || RECOVERY_RULES[RECOVERY_RULES.length - 1]!;
};

// Absent goal = a race plan: every plan written before goals existed.
export const goalKind = (plan: MaybePlan): "race" | "block" | "open" => {
  const k = plan && plan.goal && plan.goal.kind;
  return k === "block" || k === "open" ? k : "race";
};

const inWindow = (r: Partial<RecoveryWindow> | null | undefined, date: string): boolean => !!r && typeof r.race === "string" && date > r.race && typeof r.until === "string" && date <= r.until;

// Inside a recovery: after the plan's own race, after the race a plan opened
// behind, or in a RECOVERY week.
export const inRecovery = (plan: MaybePlan, date: string): boolean =>
  inWindow(plan && plan.recovery, date) || inWindow(plan && plan.openedAfter, date) ||
  !!(plan && Array.isArray(plan.weeks) && plan.weeks.some(w => w && w.phase === "RECOVERY" &&
    typeof w.startDate === "string" && date >= w.startDate && date < addDays(w.startDate, 7)));

// Whether training may sit on `date`: before race day always, race day never,
// after it only inside the recovery the plan was written with, past its rest days
// (a session already run there is history, so `settled` waives the rest days).
export const canHoldTraining = (plan: CoachPlan, date: string, settled: boolean = false): boolean => {
  if (goalKind(plan) !== "race") return true;
  const race = String(plan.raceDate || "");
  if (date < race) return true;
  if (date === race) return false;
  return !!plan.recovery && date <= plan.recovery.until && (settled || date > addDays(race, recoveryRule(plan.recovery.km).rest));
};
