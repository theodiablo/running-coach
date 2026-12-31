// The one reader of a stored route for analysis: trace and heart rate on the moving clock, both
// cut to the run's own window. Rows saved before the save clipped heart rate still hold the
// standing before the start and after the finish. Mirrored by buildRunDigest (runDigest.ts).
import { expandHrSamples } from "./hr";
import { pausedMsBefore, readPauses, samplesPausesRemoved, tracePausesRemoved } from "./pauses";
import type { TrackPointOrGap } from "./geo";
import type { HrSample } from "./runSeries";
import { clipToRun } from "../../supabase/functions/_shared/coach/runWindow.ts";

type StoredRoute = { points?: unknown; stats?: Record<string, unknown> | undefined } | null | undefined;

export function readRunTrace(route: StoredRoute, startedAt?: string | null) {
  const pauses = readPauses(route?.stats?.pauses);
  const points = tracePausesRemoved(Array.isArray(route?.points) ? route.points as TrackPointOrGap[] : [], pauses);
  const recorded = samplesPausesRemoved(expandHrSamples(route?.stats?.hrSamples as HrSample[] | undefined), pauses);
  const start = startedAt ? Date.parse(startedAt) : NaN;
  const hrSamples = clipToRun(recorded, points, {
    startMs: Number.isFinite(start) ? start - pausedMsBefore(pauses, start) : null,
    durationSec: Number(route?.stats?.durationSec) || 0,
  });
  return { points, hrSamples, recordedHr: recorded };
}
