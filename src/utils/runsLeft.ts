import { mainRace } from "./planPhase";
import { daysBetween } from "./raceTargets";
import type { Plan, PlanSession } from "../types";

// "Runs left before the race" is shown only this close to it; further out the number is noise.
export const RUNS_LEFT_WINDOW_DAYS = 56;

// A plan session that counts as a run to get in: not the race itself, not cross-training.
export const isTrainingRun = (s: Pick<PlanSession, "type">) => s.type !== "RACE" && s.type !== "OTHER";

// Untouched training runs from `from` (inclusive, YYYY-MM-DD) up to the main race. Null without
// a race ahead or outside the window. The one definition for the reminder title and Home.
export function runsLeft(plan: Plan | null, from: string): { count: number; raceDate: string } | null {
  const race = mainRace(plan);
  const raceDate = race?.date;
  if (!plan?.weeks?.length || !raceDate || race.session.skipped || from > raceDate) return null;
  if (daysBetween(from, raceDate) > RUNS_LEFT_WINDOW_DAYS) return null;
  const count = plan.weeks.flatMap(w => w.sessions)
    .filter(s => isTrainingRun(s) && !s.done && !s.skipped && !!s.date && s.date >= from && s.date < raceDate).length;
  return { count, raceDate };
}
