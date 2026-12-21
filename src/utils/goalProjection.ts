import { isCrossTraining } from "../types";
import type { Participation, Run, SettingsState } from "../types";
import { VERT_COST } from "../constants";
import { addDays, p2 } from "./format";
import { effectiveMaxHR } from "./hr";
import { bestEffortAnchor, hrModelAnchor, hrModelUsable, riegel } from "./predictions";
import { goalGap, raceTargets } from "./raceTargets";

// Where the training is heading against the goal, for a reminder (docs/motivation.md, Part 5).
// The same estimate Progress → Stats shows; null unless the log supports saying anything.
export const PROJECTION_WINDOW_DAYS = 84;
export const PROJECTION_MIN_RUNS = 4;
export const PROJECTION_RECENT_DAYS = 28;
export const PROJECTION_FRESH_DAYS = 14;
// A gain smaller than this is noise, not progress.
export const PROJECTION_MIN_GAIN_SEC = 60;

export type GoalProjection = { goalSec: number; estSec: number; over: boolean; gainedSec: number };

type Args = {
  runs: readonly Run[];
  settings: SettingsState;
  participations?: Participation[] | null | undefined;
  today: string;
  elevationOf?: (editionId?: string | null) => number | null;
};

const timed = (r: Run) => !isCrossTraining(r) && (Number(r.km) || 0) >= 3 && (r.durationSec ?? 0) > 0;

// The estimate for `dEq` flat-equivalent km from the runs of the window ending on `asOf`.
function estimate(runs: readonly Run[], settings: SettingsState, asOf: string, dEq: number): number | null {
  const from = addDays(asOf, -PROJECTION_WINDOW_DAYS);
  const window = runs.filter(r => !isCrossTraining(r) && r.date > from && r.date <= asOf);
  const best = bestEffortAnchor(window);
  if (!best) return null;
  const effMax = effectiveMaxHR(settings) || window.reduce((m, r) => Math.max(m, r.hrMax || r.hr || 0), 0);
  const hr = hrModelAnchor(window, effMax, settings.restHR || 60, best);
  return hrModelUsable(hr) ? riegel(hr.durationSec, hr.km, dEq) : riegel(best.durationSec, best.km, dEq);
}

export function goalProjection({ runs, settings, participations, today, elevationOf }: Args): GoalProjection | null {
  const target = raceTargets(participations, settings, today, elevationOf).find(t => t.isGoal);
  if (!target) return null;
  const recent = runs.filter(r => timed(r) && r.date <= today);
  if (recent.filter(r => r.date > addDays(today, -PROJECTION_RECENT_DAYS)).length < PROJECTION_MIN_RUNS) return null;
  if (!recent.some(r => r.date > addDays(today, -PROJECTION_FRESH_DAYS))) return null;
  const dEq = target.distanceKm + VERT_COST * target.elevation / 1000;
  const est = estimate(runs, settings, today, dEq);
  const gap = est ? goalGap(settings, target, est) : null;
  if (!est || !gap) return null;
  const before = estimate(runs, settings, addDays(today, -PROJECTION_RECENT_DAYS), dEq);
  const gained = before ? Math.round(before - est) : 0;
  return { goalSec: gap.goalSec, estSec: Math.round(est), over: gap.over, gainedSec: gained >= PROJECTION_MIN_GAIN_SEC ? gained : 0 };
}

// A finish time as a runner says it: "2:14" from an hour up, "48:30" below.
export function raceClock(sec: number): string {
  const s = Math.round(sec);
  if (s >= 3600) { const m = Math.round(s / 60); return Math.floor(m / 60) + ":" + p2(m % 60); }
  return Math.floor(s / 60) + ":" + p2(s % 60);
}
