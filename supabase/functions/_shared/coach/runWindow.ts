// The stretch of a recording that is the run (docs/live-tracking.md, "One window").
type Timed = { t: number };
type TracePoint = readonly (number | null | undefined)[] | null;

const TOLERANCE_SEC = 5;

export const inWindow = <S extends Timed>(samples: readonly S[], startMs: number, endMs: number): S[] =>
  samples.filter((s) => s.t >= startMs && s.t <= endMs);

// Drops what a stored stream recorded outside its run. Everything is on the moving clock, and
// `durationSec` is the route's own. Time the trace doesn't span was running without a fix, so an
// end keeps its samples as far as the duration accounts for it; past that, it was trimmed.
export function clipToRun<S extends Timed>(
  samples: S[],
  points: readonly TracePoint[],
  { startMs, durationSec }: { startMs: number | null; durationSec: number },
): S[] {
  const times = points.flatMap((p) => (p ? [Number(p[2])] : []));
  const first = times[0], last = times[times.length - 1];
  if (first === undefined || last === undefined || !(durationSec > 0) || !samples.length) return samples;
  let spareSec = Math.max(0, durationSec - (last - first) / 1000);
  let from = first;
  if (startMs != null && Number.isFinite(startMs) && startMs < first) {
    const leadSec = (first - startMs) / 1000;
    if (leadSec <= spareSec + TOLERANCE_SEC) { from = startMs; spareSec = Math.max(0, spareSec - leadSec); }
  }
  return inWindow(samples, from, last + spareSec * 1000);
}
