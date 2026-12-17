// Race-day pacing plan (premium, client-only): by-time splits for a finish time. docs/monetization.md.
export type PacingStrategy = "even" | "negative";
export type CheckpointKey = "5k" | "10k" | "half" | "30k" | "finish";

export type Split = { index: number; fromKm: number; km: number; sec: number; paceSecPerKm: number; cumSec: number };
export type Checkpoint = { key: CheckpointKey; km: number; cumSec: number };
export type PacingPlan = {
  strategy: PacingStrategy;
  targetSec: number;
  avgPaceSecPerKm: number;
  splits: Split[];
  checkpoints: Checkpoint[];
  // Enough climb that single kilometres will drift from the table; the app has no per-km profile.
  hilly: boolean;
};

// First half this much slower than average, second half this much faster.
export const NEGATIVE_SPLIT = 0.015;
export const HILLY_M_PER_KM = 8;

const MARKS: [CheckpointKey, number][] = [["5k", 5], ["10k", 10], ["half", 21.0975], ["30k", 30]];
// A mark this close to the finish is the finish.
const NEAR_FINISH_KM = 0.05;

export const hillsMatter = (distanceKm: number, elevation: number | null | undefined) =>
  distanceKm > 0 && Number(elevation) / distanceKm >= HILLY_M_PER_KM;

// Which time to plan: the runner's goal, else the projection (labelled as one); null = nothing to plan.
export function pacingTarget(goalSec: number | null | undefined, projectedSec: number | null | undefined): { sec: number; projected: boolean } | null {
  const goal = Math.round(Number(goalSec));
  if (goal > 0) return { sec: goal, projected: false };
  const proj = Math.round(Number(projectedSec));
  return proj > 0 ? { sec: proj, projected: true } : null;
}

export function pacingPlan(
  distanceKm: number,
  targetSec: number,
  strategy: PacingStrategy,
  elevation?: number | null,
): PacingPlan | null {
  const total = Math.round(targetSec);
  if (!(distanceKm > 0) || !(total > 0)) return null;
  const avg = total / distanceKm;
  const half = distanceKm / 2;
  const d = strategy === "negative" ? NEGATIVE_SPLIT : 0;
  // Time at distance x: slower than average over the first half, faster over the second, equal halves cancel.
  const timeAt = (x: number) => x >= distanceKm ? total : avg * (x + d * Math.min(x, half) - d * Math.max(0, x - half));

  const splits: Split[] = [];
  let prev = 0;
  for (let from = 0; from < distanceKm - 1e-9; from += 1) {
    const to = Math.min(from + 1, distanceKm);
    const cumSec = timeAt(to);
    splits.push({ index: splits.length + 1, fromKm: from, km: to - from, sec: cumSec - prev, paceSecPerKm: (cumSec - prev) / (to - from), cumSec });
    prev = cumSec;
  }

  const checkpoints: Checkpoint[] = MARKS
    .filter(([, km]) => km < distanceKm - NEAR_FINISH_KM)
    .map(([key, km]) => ({ key, km, cumSec: timeAt(km) }));
  checkpoints.push({ key: "finish", km: distanceKm, cumSec: total });

  return { strategy, targetSec: total, avgPaceSecPerKm: avg, splits, checkpoints, hilly: hillsMatter(distanceKm, elevation) };
}
