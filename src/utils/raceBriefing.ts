// Race-week briefing (premium, client-only, deterministic): structured facts the sheet words via i18n.
// Every section is null when its data is missing. docs/monetization.md ("Race-week briefing").
import { isCrossTraining } from "../types";
import type { Participation, Plan, PlanSession, Run, SettingsState } from "../types";
import { planPhase } from "./planPhase";
import { raceTargets, daysBetween } from "./raceTargets";
import { predictRaceSec, roundGoal } from "./raceGoal";
import { pacingPlan, pacingTarget, type CheckpointKey, type PacingStrategy } from "./pacingPlan";
import { addDays } from "./format";

// A goal within this share of the prediction reads as in line with it.
export const IN_LINE_TOLERANCE = 0.02;
const HISTORY_PREFIX = "past-";

export type GoalRelation = "ahead" | "inLine" | "behind";
export type BriefingReminder = "nothingNew" | "kit" | "early";
export const BRIEFING_REMINDERS: BriefingReminder[] = ["nothingNew", "kit", "early"];

export type RaceBriefing = {
  race: {
    name: string;
    date: string;
    daysToGo: number;
    distanceKm: number;
    // known = false means "we don't know", which is not the same as flat.
    elevation: { known: boolean; m: number };
  };
  goal: { goalSec: number; predictedSec: number | null; relation: GoalRelation | null } | null;
  // Only a prediction, when no goal is set and one exists.
  prediction: { predictedSec: number } | null;
  pacing: {
    targetSec: number;
    projected: boolean;
    strategy: PacingStrategy;
    avgPaceSecPerKm: number;
    firstCheckpoint: { key: CheckpointKey; km: number; cumSec: number } | null;
    hilly: boolean;
  } | null;
  remaining: { sessions: { id: string; date: string; type: string; km: number }[] } | null;
  taper: { weekKm: number; peakKm: number; pctOfPeak: number } | null;
  built: { longestKm: number; totalKm: number; runs: number } | null;
  reminders: BriefingReminder[];
};

export type BriefingInput = {
  plan: Plan | null | undefined;
  settings: SettingsState;
  participations?: Participation[] | null;
  runs: Run[] | null | undefined;
  today: string;
  raceName?: string;
  // The catalogue's climb for an edition; null when it has none on record.
  elevationOf?: (editionId?: string | null) => number | null;
};

const kmOf = (s: PlanSession) => Number(s.km) || 0;
const plannedKm = (sessions: PlanSession[]) => sessions.filter(s => s.type !== "RACE").reduce((a, s) => a + kmOf(s), 0);

export function raceBriefing(input: BriefingInput): RaceBriefing | null {
  const { plan, settings, runs, today } = input;
  const participations = input.participations ?? [];
  if (!plan || !Array.isArray(plan.weeks)) return null;
  const phase = planPhase({ plan, settings, participations, runs }, today);
  if (!phase || phase.phase !== "raceWeek") return null;

  const date = phase.race.date;
  const distanceKm = Number(settings.distanceKm) > 0 ? Number(settings.distanceKm) : phase.race.km;
  if (!date || !(distanceKm > 0)) return null;

  const target = raceTargets(participations, settings, today, input.elevationOf).find(t => t.isGoal && t.date === date);
  const elevation = target ? { known: target.elevationKnown, m: target.elevation }
    : { known: Number(settings.raceElevation) > 0, m: Number(settings.raceElevation) || 0 };
  const part = phase.race.editionId ? participations.find(p => p.editionId === phase.race.editionId) : undefined;
  const name = input.raceName || String(part?.label || "");

  const rawPred = predictRaceSec(runs, distanceKm, elevation.m, today);
  const predictedSec = rawPred == null ? null : roundGoal(rawPred);
  const goalSec = Number(settings.goalSec) > 0 ? Math.round(Number(settings.goalSec)) : 0;

  let goal: RaceBriefing["goal"] = null;
  let prediction: RaceBriefing["prediction"] = null;
  if (goalSec) {
    const relation: GoalRelation | null = predictedSec == null ? null
      : goalSec < predictedSec * (1 - IN_LINE_TOLERANCE) ? "ahead"
      : goalSec > predictedSec * (1 + IN_LINE_TOLERANCE) ? "behind" : "inLine";
    goal = { goalSec, predictedSec, relation };
  } else if (predictedSec != null) prediction = { predictedSec };

  let pacing: RaceBriefing["pacing"] = null;
  const pt = pacingTarget(goalSec, predictedSec);
  const pp = pt ? pacingPlan(distanceKm, pt.sec, "even", elevation.m) : null;
  if (pt && pp) {
    const first = pp.checkpoints[0];
    pacing = { targetSec: pp.targetSec, projected: pt.projected, strategy: pp.strategy, avgPaceSecPerKm: pp.avgPaceSecPerKm,
      firstCheckpoint: first && first.key !== "finish" ? { key: first.key, km: first.km, cumSec: first.cumSec } : null, hilly: pp.hilly };
  }

  const live = plan.weeks.filter(w => !String(w.sessions?.[0]?.id ?? "").startsWith(HISTORY_PREFIX));
  const left = live.flatMap(w => w.sessions || [])
    .filter(s => s.type !== "RACE" && !s.done && !s.skipped && s.date >= today && s.date < date && !String(s.id).startsWith(HISTORY_PREFIX))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(s => ({ id: s.id, date: s.date, type: String(s.type), km: kmOf(s) }));
  const remaining = { sessions: left };

  const thisWeek = live.find(w => w.startDate && w.startDate <= today && today < addDays(w.startDate, 7));
  const weekKms = live.filter(w => !w.sessions.some(s => s.type === "RACE")).map(w => plannedKm(w.sessions));
  const peakKm = Math.max(0, ...weekKms);
  const weekKm = thisWeek ? plannedKm(thisWeek.sessions) : 0;
  const taper = thisWeek && peakKm > 0 && weekKm > 0 ? { weekKm, peakKm, pctOfPeak: Math.round(weekKm / peakKm * 100) } : null;

  const starts = plan.weeks.map(w => w.startDate).filter((d): d is string => !!d).sort();
  const since = starts[0];
  const done = since ? (runs || []).filter(r => r.date >= since && r.date <= today && !isCrossTraining(r) && Number(r.km) > 0) : [];
  const built = done.length
    ? { longestKm: Math.max(...done.map(r => Number(r.km))), totalKm: done.reduce((a, r) => a + Number(r.km), 0), runs: done.length }
    : null;

  return {
    race: { name, date, daysToGo: daysBetween(today, date), distanceKm, elevation },
    goal, prediction, pacing, remaining, taper, built, reminders: BRIEFING_REMINDERS,
  };
}
