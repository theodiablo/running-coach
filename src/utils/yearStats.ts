// Totals for one stretch of the runner's own log (a year, or everything): the stats and year cards read these.
import { isCrossTraining } from "../types";
import type { Run } from "../types";
import { weekKey } from "./format";
import { periodStats } from "./periodCompare";

export type PeriodTotals = {
  km: number;
  runs: number;
  crossSessions: number;
  timeSec: number;
  // Null when too little of the running km carries a climb figure to call the total the period's.
  elevation: number | null;
  activeWeeks: number;
  longest: { km: number; date: string } | null;
};

// Elevation 0 and "never measured" look alike in the log, so a total needs most of the distance to vouch for it.
export const ELEVATION_MIN_COVERAGE = 0.5;

export function periodTotals(runs: Run[], range: { from?: string; to?: string } = {}): PeriodTotals {
  const from = range.from ?? "0000-01-01";
  const to = range.to ?? "9999-12-31";
  const s = periodStats(runs, { from, to });
  const inRange = runs.filter(r => r.date >= from && r.date <= to);
  const running = inRange.filter(r => !isCrossTraining(r));
  const climb = running.reduce((a, r) => a + (Number(r.elevation) > 0 ? Number(r.elevation) : 0), 0);
  const knownKm = running.reduce((a, r) => a + (Number(r.elevation) > 0 ? Number(r.km) || 0 : 0), 0);
  let longest: PeriodTotals["longest"] = null;
  for (const r of running) {
    const km = Number(r.km) || 0;
    if (km > 0 && (!longest || km > longest.km || (km === longest.km && r.date < longest.date))) longest = { km, date: r.date };
  }
  return {
    km: s.km,
    runs: s.runs,
    crossSessions: s.crossRuns,
    timeSec: s.timeSec,
    elevation: climb > 0 && knownKm >= s.km * ELEVATION_MIN_COVERAGE ? climb : null,
    activeWeeks: new Set(inRange.map(r => weekKey(r.date))).size,
    longest,
  };
}

// 1 Jan of `year` through the earlier of 31 Dec and `today` (YYYY-MM-DD, passed in: no clock reads here).
export function yearStats(runs: Run[], year: number, today: string): PeriodTotals {
  const end = `${year}-12-31`;
  return periodTotals(runs, { from: `${year}-01-01`, to: today < end ? today : end });
}

export const allTimeStats = (runs: Run[]): PeriodTotals => periodTotals(runs);
