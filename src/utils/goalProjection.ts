import { isCrossTraining } from "../types";
import type { Participation, Run, SettingsState } from "../types";
import { VERT_COST } from "../constants";
import { addDays, p2 } from "./format";
import { effectiveMaxHR } from "./hr";
import { bestEffortAnchor, hrModelAnchor, hrModelUsable, riegel } from "./predictions";
import { goalGap, raceTargets } from "./raceTargets";

// Where the training is heading against the goal, for a reminder (docs/motivation.md, Part 5).
// The models Progress → Stats uses, over a fixed window; null unless the log supports saying anything.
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

// Enough recent evidence, as of `asOf`, to say anything about that moment.
function supported(runs: readonly Run[], asOf: string): boolean {
  const recent = runs.filter(r => timed(r) && r.date <= asOf);
  return recent.filter(r => r.date > addDays(asOf, -PROJECTION_RECENT_DAYS)).length >= PROJECTION_MIN_RUNS
    && recent.some(r => r.date > addDays(asOf, -PROJECTION_FRESH_DAYS));
}

// Both models' estimates for `dEq` flat-equivalent km from the window ending on `asOf` (hr null when unusable).
function estimates(runs: readonly Run[], settings: SettingsState, asOf: string, dEq: number): { best: number; hr: number | null } | null {
  const from = addDays(asOf, -PROJECTION_WINDOW_DAYS);
  const all = runs.filter(r => r.date > from && r.date <= asOf);
  const window = all.filter(r => !isCrossTraining(r));
  const best = bestEffortAnchor(window);
  if (!best) return null;
  // Observed max HR counts every activity, as Stats does.
  const effMax = effectiveMaxHR(settings) || all.reduce((m, r) => Math.max(m, r.hrMax || r.hr || 0), 0);
  const hr = hrModelAnchor(window, effMax, settings.restHR || 60, best);
  return { best: riegel(best.durationSec, best.km, dEq), hr: hrModelUsable(hr) ? riegel(hr.durationSec, hr.km, dEq) : null };
}

export function goalProjection({ runs, settings, participations, today, elevationOf }: Args): GoalProjection | null {
  const target = raceTargets(participations, settings, today, elevationOf).find(t => t.isGoal);
  if (!target || !supported(runs, today)) return null;
  const dEq = target.distanceKm + VERT_COST * target.elevation / 1000;
  const now = estimates(runs, settings, today, dEq);
  const est = now ? now.hr ?? now.best : null;
  const gap = est ? goalGap(settings, target, est) : null;
  if (!now || !est || !gap) return null;
  // A gain compares like with like: the same model at both ends, and an earlier month that had the runs too.
  const then = addDays(today, -PROJECTION_RECENT_DAYS);
  const before = supported(runs, then) ? estimates(runs, settings, then, dEq) : null;
  const gained = !before ? 0 : now.hr !== null && before.hr !== null ? before.hr - now.hr : before.best - now.best;
  return { goalSec: gap.goalSec, estSec: Math.round(est), over: gap.over, gainedSec: gained >= PROJECTION_MIN_GAIN_SEC ? Math.round(gained) : 0 };
}

// A finish time as a runner says it: "2:14" from an hour up, "48:30" below.
export function raceClock(sec: number): string {
  const s = Math.round(sec);
  if (s >= 3600) { const m = Math.round(s / 60); return Math.floor(m / 60) + ":" + p2(m % 60); }
  return Math.floor(s / 60) + ":" + p2(s % 60);
}
