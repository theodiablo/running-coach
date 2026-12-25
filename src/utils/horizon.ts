// A race plan is "challenging" when its build-up breaks the validator's ramp rule, or its first long run
// sits far above where this runner would start. The plan is still built as asked; this only warns and
// works out which change would clear it. docs/training-plan.md ("A challenging horizon").
import { validatePlan, steepStart } from "./coachValidation";
import { ymd } from "./format";
import type { PlanSessionInput } from "./plan";
import type { PlanWeek } from "../types";

export type HorizonCheck = {
  challenging: true;
  // The layout with enough days to clear it (offered only to a 1-2 day runner).
  planSessions?: PlanSessionInput[];
  // The fastest goal time that clears it, in whole minutes.
  goalSec?: number;
  // Only the first long run is over the line: nothing ramps, the race is simply close.
  start?: true;
  dismissed?: boolean;
};

type Compose = (goalSec: unknown, planSessions: PlanSessionInput[]) => { weeks: PlanWeek[]; startLongKm?: number };

// Below this many days a week, one more day is the first thing to try.
export const FEW_DAYS = 2;
const TARGET_DAYS = 3;
// How much slower a goal may be offered: past this, the goal is not what makes it hard.
const MAX_GOAL_EASING = 0.4;
const GOAL_STEP = 0.025;

const rampErrors = (plan: { weeks: PlanWeek[] }, today: string): boolean =>
  (validatePlan(plan, { today }).errors as { code: string }[]).some(e => e.code === "RAMP_EXCEEDED");

export const breaksRamp = (plan: { weeks: PlanWeek[]; startLongKm?: number }, today = ymd(new Date())): boolean =>
  rampErrors(plan, today) || steepStart(plan, today);

// The day furthest from every training day already picked (0 = Monday).
function spareDay(days: number[]): number | null {
  let best: number | null = null, bestGap = -1;
  for (let d = 0; d < 7; d++) {
    if (days.includes(d)) continue;
    const gap = Math.min(...days.map(x => Math.min((d - x + 7) % 7, (x - d + 7) % 7)));
    if (gap > bestGap) { best = d; bestGap = gap; }
  }
  return best;
}

// Shorter than the longest day, so the long run stays where the runner put it.
export function withMoreDays(planSessions: PlanSessionInput[], distanceKm: number): PlanSessionInput[] {
  const out = planSessions.slice();
  const longest = Math.max(...out.map(s => s.minutes));
  const minutes = Math.max(20, Math.min(distanceKm > 7.5 ? 45 : 30, longest - 15));
  if (minutes >= longest) return out;
  while (out.length < TARGET_DAYS) {
    const d = spareDay(out.map(s => s.dayOffset));
    if (d === null) break;
    out.push({ dayOffset: d, minutes });
  }
  return out.sort((a, b) => a.dayOffset - b.dayOffset);
}

export function assessHorizon(
  plan: { weeks: PlanWeek[]; startLongKm?: number },
  input: { goalSec: unknown; planSessions: PlanSessionInput[]; distanceKm: number },
  compose: Compose,
): HorizonCheck | undefined {
  if (!breaksRamp(plan)) return undefined;
  const check: HorizonCheck = { challenging: true, ...(rampErrors(plan, ymd(new Date())) ? {} : { start: true as const }) };
  if (input.planSessions.length <= FEW_DAYS) {
    const more = withMoreDays(input.planSessions, input.distanceKm);
    if (more.length > input.planSessions.length && !breaksRamp(compose(input.goalSec, more))) check.planSessions = more;
  }
  const goal = Number(input.goalSec);
  if (goal > 0) {
    for (let k = 1; k * GOAL_STEP <= MAX_GOAL_EASING + 1e-9; k++) {
      const eased = Math.ceil(goal * (1 + k * GOAL_STEP) / 60) * 60;
      if (!breaksRamp(compose(eased, input.planSessions))) { check.goalSec = eased; break; }
    }
  }
  return check;
}

// The Plan tab's note: the fixes come from a rebuild today, so a ramp break the runner made by skipping gets no
// note with nothing to offer. Week 1's long run is the exception: a midweek rebuild starts next Monday and
// cannot see it, so the stored plan speaks for itself, with no fix.
export function liveHorizon(
  plan: { weeks: PlanWeek[]; startLongKm?: number; horizon?: HorizonCheck } | null,
  rebuilt: () => HorizonCheck | undefined,
  today = ymd(new Date()),
): HorizonCheck | null {
  if (!plan?.horizon || plan.horizon.dismissed || !breaksRamp(plan, today)) return null;
  return rebuilt() ?? (steepStart(plan, today) ? { challenging: true, start: true } : null);
}

// Onboarding's summary already showed the note, so the plan it saves arrives with it read.
export const seenHorizon = <P extends { horizon?: HorizonCheck | undefined }>(plan: P): P =>
  plan.horizon ? { ...plan, horizon: { ...plan.horizon, dismissed: true } } : plan;
