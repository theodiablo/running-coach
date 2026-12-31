// A stopped recording measured ONCE: every figure, stream and instant a saved run is built from
// comes from this one window, so none can describe the standing around it (docs/live-tracking.md).
import { distanceKm, elevGainM, type TrackPointOrGap } from "./geo";
import { idleBounds, pausesClosed, trimIdleEnds } from "./idleEdges";
import type { PauseWindow } from "./pauses";
import { avgPaceOf, departureIndex, waitingStats, waitingTrail, type LiveStats } from "../../supabase/functions/_shared/liveDeparture.ts";
import { inWindow } from "../../supabase/functions/_shared/coach/runWindow.ts";

export type RawRecording<S extends { t: number }> = {
  points: TrackPointOrGap[];
  hrSamples: S[];
  movingSec: number;
  startedAt: number | null;
  stoppedAt: number;
  pauses: readonly PauseWindow[];
};

export type FinishedRecording<S extends { t: number }> = {
  points: TrackPointOrGap[];
  hrSamples: S[];
  km: number;
  durationSec: number;
  trimmedSec: number;
  elevation: number;
  startMs: number;
  endMs: number;
};

export function finishRecording<S extends { t: number }>(raw: RawRecording<S>): FinishedRecording<S> {
  const { startMs, endMs, points, durationSec, trimmedSec } =
    trimIdleEnds(raw.movingSec, raw.points, raw.startedAt, raw.stoppedAt, raw.pauses);
  const start = startMs ?? points.find(Boolean)?.[2] ?? raw.hrSamples[0]?.t ?? raw.stoppedAt;
  const end = endMs ?? raw.stoppedAt;
  return {
    points, durationSec, trimmedSec, startMs: start, endMs: end,
    hrSamples: inWindow(raw.hrSamples, start, end),
    km: distanceKm(points),
    elevation: Math.round(elevGainM(points)),
  };
}

// A recording still going on, as watchers see it: the same start the saved run will have, nothing cut
// at the end. `raw` is what the recorder shows its own runner (docs/live-sharing.md).
export function liveRecording(
  raw: Omit<RawRecording<never>, "hrSamples" | "stoppedAt"> & { now: number; km: number; elevation: number; curPace: number },
): { points: TrackPointOrGap[]; stats: LiveStats } {
  if (!idleBounds(raw.points, raw.pauses) && departureIndex(pausesClosed(raw.points, raw.pauses)) === null) return { points: waitingTrail(raw.points), stats: waitingStats() };
  const { points, durationSec } = trimIdleEnds(raw.movingSec, raw.points, raw.startedAt, raw.now, raw.pauses, "start");
  const km = distanceKm(points), elevation = Math.round(elevGainM(points));
  return {
    points,
    stats: {
      km: +km.toFixed(2), durationSec, elevation, avgPace: avgPaceOf(km, durationSec), curPace: Math.round(raw.curPace),
      lead: {
        km: Math.max(0, raw.km - km), durationSec: raw.movingSec - durationSec, elevation: Math.max(0, raw.elevation - elevation),
      },
    },
  };
}
