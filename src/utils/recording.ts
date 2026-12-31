// A stopped recording measured ONCE: every figure, stream and instant a saved run is built from
// comes from this one window, so none can describe the standing around it (docs/live-tracking.md).
import { distanceKm, elevGainM, type TrackPointOrGap } from "./geo";
import { trimIdleEnds } from "./idleEdges";
import type { PauseWindow } from "./pauses";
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
