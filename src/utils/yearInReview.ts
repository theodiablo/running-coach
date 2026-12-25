// Year in review (premium, client-only): one calendar year of the runner's own log. docs/monetization.md.
import { isCrossTraining } from "../types";
import type { Run } from "../types";
import { weekKey } from "./format";
import { periodStats } from "./periodCompare";
import { pbProgression } from "./pbProgression";
import type { BestEffortKey } from "./bestEfforts";

export type YearSummary = {
  year: number;
  runs: number;
  crossRuns: number;
  km: number;
  timeSec: number;
  elevation: number;
  longestKm: number | null;
  // 1-12 by running distance; null without any.
  busiestMonth: number | null;
  activeWeeks: number;
  pbs: { key: BestEffortKey; estimated: boolean }[];
};

export const runYear = (r: Run) => Number(r.date.slice(0, 4));

// Newest first.
export function yearsWithRuns(runs: Run[]): number[] {
  return [...new Set(runs.map(runYear).filter(Number.isFinite))].sort((a, b) => b - a);
}

export function yearInReview(runs: Run[], year: number): YearSummary {
  const s = periodStats(runs, { from: `${year}-01-01`, to: `${year}-12-31` });
  const inYear = runs.filter(r => runYear(r) === year);
  const running = inYear.filter(r => !isCrossTraining(r));
  const monthKm = new Array<number>(12).fill(0);
  for (const r of running) monthKm[Number(r.date.slice(5, 7)) - 1]! += Number(r.km) || 0;
  const top = Math.max(...monthKm);
  const pbs = pbProgression(runs).flatMap(d =>
    d.steps.filter(st => st.gainSec != null && runYear({ date: st.date } as Run) === year).map(st => ({ key: d.key, estimated: st.estimated })));
  return {
    year,
    runs: s.runs,
    crossRuns: s.crossRuns,
    km: s.km,
    timeSec: s.timeSec,
    elevation: running.reduce((a, r) => a + (Number(r.elevation) || 0), 0),
    longestKm: s.longestKm,
    busiestMonth: top > 0 ? monthKm.indexOf(top) + 1 : null,
    activeWeeks: new Set(inYear.map(r => weekKey(r.date))).size,
    pbs,
  };
}
