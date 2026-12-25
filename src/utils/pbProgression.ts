// PB progression (premium, client-only): how the runner's best at each standard distance has moved. docs/monetization.md.
import { BEST_EFFORT_DISTANCES, effortsFor, rankRunEfforts, type BestEffortKey } from "./bestEfforts";
import type { Run } from "../types";

export type PbStep = {
  date: string;
  sec: number;
  runId: string | null;
  estimated: boolean;
  // Seconds faster than the best before; null for the first effort, which is a first time, not a PB.
  gainSec: number | null;
};
export type DistanceProgression = {
  key: BestEffortKey;
  km: number;
  steps: PbStep[];
  firstSec: number;
  bestSec: number;
  // First effort minus current best; 0 with a single step.
  totalGainSec: number;
};

export function pbProgression(runs: Run[]): DistanceProgression[] {
  const ordered = runs.map((run, i) => ({ run, i })).sort((a, b) => a.run.date.localeCompare(b.run.date) || a.i - b.i);
  const out: DistanceProgression[] = [];
  for (const { key, km } of BEST_EFFORT_DISTANCES) {
    const steps: PbStep[] = [];
    let best = Infinity;
    for (const { run } of ordered) {
      const sec = effortsFor(run)[key];
      if (sec == null || sec >= best) continue;
      const rank = rankRunEfforts(run, [run]).find(e => e.key === key);
      steps.push({ date: run.date, sec, runId: run.id ?? null, estimated: rank?.estimated ?? false, gainSec: steps.length ? best - sec : null });
      best = sec;
    }
    if (!steps.length) continue;
    out.push({ key, km, steps, firstSec: steps[0]!.sec, bestSec: best, totalGainSec: steps[0]!.sec - best });
  }
  return out;
}
