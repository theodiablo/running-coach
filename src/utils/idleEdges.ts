// Standing still at the start line and after the finish, with the clock
// running, is not run time. Mid-run stops (aid stations) stay counted, like an
// official race time. The tracker drops stationary fixes as jitter, so idling
// shows up as a slow leg (or silence) at either end of the trace.
import { haversineM, type StoredTrackPoint, type TrackPointOrGap } from "./geo";
import { pausedMsBefore, readPauses, type PauseWindow } from "./pauses";

const WINDOW_MS = 60_000; // sustained movement needed to call it a departure/arrival
const MOVING_MPS = 0.5;   // floor: below a steep hike, above stationary GPS drift
// Warm-up GPS drift can read 0.7-0.9 m/s, so the bar also scales with the run's
// own pace: 40% of the speed it held for three quarters of its time.
const OWN_PACE_SHARE = 0.4;

const legMps = (a: StoredTrackPoint, b: StoredTrackPoint) => haversineM(a, b) / ((b[2] - a[2]) / 1000);

// Time-weighted 25th-percentile leg speed, legs across a gap marker excluded.
function heldMps(points: TrackPointOrGap[]) {
  const legs: { v: number; dt: number }[] = [];
  let prev: StoredTrackPoint | null = null, total = 0;
  for (const p of points as (StoredTrackPoint | null)[]) {
    if (prev && p && p[2] > prev[2]) {
      const dt = p[2] - prev[2];
      legs.push({ v: legMps(prev, p), dt });
      total += dt;
    }
    prev = p;
  }
  legs.sort((a, b) => a.v - b.v);
  let acc = 0;
  for (const l of legs) if ((acc += l.dt) >= total / 4) return l.v;
  return 0;
}

// The trace as if it had never been paused: no time and no ground covered across a pause, so
// one near an end neither slows the running next to it nor passes a stroll for it.
export function pausesClosed(points: TrackPointOrGap[], pauses: readonly PauseWindow[]): TrackPointOrGap[] {
  if (!pauses.length) return points;
  let prev: StoredTrackPoint | null = null, lat = 0, lng = 0, paused = 0;
  return (points as (StoredTrackPoint | null)[]).map(p => {
    if (!p) return p;
    const ms = pausedMsBefore(pauses, p[2]);
    if (prev && ms > paused) { lat += p[0] - prev[0]; lng += p[1] - prev[1]; }
    prev = p; paused = ms;
    return [p[0] - lat, p[1] - lng, p[2] - ms, p[3] ?? null];
  });
}

// The fix the runner set off from and the one they stopped at, as indices into the
// trace's real fixes (gap markers dropped, matching flattenTrack's rows). An end already
// moving at its first/last fix stays there, so GPS warm-up while running isn't read as
// standing still. Null when the trace never really moved.
export function idleBounds(points: TrackPointOrGap[], pauses: readonly PauseWindow[] = []) {
  const run = pausesClosed(points, pauses);
  const pts = run.filter((p): p is StoredTrackPoint => !!p);
  const n = pts.length;
  if (n < 2) return null;
  const minMps = Math.max(MOVING_MPS, OWN_PACE_SHARE * heldMps(run));
  const moving = (a: StoredTrackPoint, b: StoredTrackPoint) => b[2] > a[2] && legMps(a, b) >= minMps;

  let d = -1;
  for (let i = 0, k = 0; i < n; i++) {
    while (k < n && pts[k]![2] < pts[i]![2] + WINDOW_MS) k++;
    if (k >= n) break;
    if (moving(pts[i]!, pts[k]!)) { d = i; break; }
  }
  if (d < 0) return null;
  while (d + 1 < n && !moving(pts[d]!, pts[d + 1]!)) d++;

  let a = n;
  for (let j = n - 1, k = n - 1; j > d; j--) {
    while (k >= 0 && pts[k]![2] > pts[j]![2] - WINDOW_MS) k--;
    if (k < 0) break;
    if (moving(pts[k]!, pts[j]!)) { a = j; break; }
  }
  if (a === n) a = n - 1;
  while (a - 1 > d && !moving(pts[a - 1]!, pts[a]!)) a--;

  return { pts: points.filter((p): p is StoredTrackPoint => !!p), depart: d, arrive: a };
}

// Which ends to cut: a run still going on has only a start (docs/live-sharing.md).
export type IdleEnds = "both" | "start";

// Idle seconds before the runner set off and after they stopped for good.
export function idleEdgesSec(points: TrackPointOrGap[], startedAt: number | null, stoppedAt: number | null, pauses: readonly PauseWindow[] = [], ends: IdleEnds = "both") {
  const b = startedAt && stoppedAt ? idleBounds(points, pauses) : null;
  if (!b || !startedAt || !stoppedAt) return { leadSec: 0, tailSec: 0 };
  const { pts, depart: d, arrive: a } = b;
  return {
    leadSec: d === 0 ? 0 : Math.max(0, (pts[d]![2] - startedAt) / 1000),
    tailSec: ends === "start" || a === pts.length - 1 ? 0 : Math.max(0, (stoppedAt - pts[a]![2]) / 1000),
  };
}

// Moving seconds minus the idle ends. A pause inside an idle end already stopped the clock, so it
// is not trimmed again; paused time with no known position (older recordings) is credited in full.
export function trimmedMovingSec(movingSec: number, points: TrackPointOrGap[], startedAt: number | null, stoppedAt: number | null, pauses: readonly PauseWindow[] = [], ends: IdleEnds = "both") {
  const { leadSec, tailSec } = idleEdgesSec(points, startedAt, stoppedAt, pauses, ends);
  if (!startedAt || !stoppedAt) return { durationSec: movingSec, trimmedSec: 0 };
  const pausedSec = (from: number, to: number) => Math.max(0, pausedMsBefore(pauses, to) - pausedMsBefore(pauses, from)) / 1000;
  const lead = leadSec - pausedSec(startedAt, startedAt + leadSec * 1000);
  const tail = tailSec - pausedSec(stoppedAt - tailSec * 1000, stoppedAt);
  const unlocatedSec = Math.max(0, (stoppedAt - startedAt) / 1000 - movingSec - pausedSec(startedAt, stoppedAt));
  const trimmedSec = Math.round(Math.min(Math.max(0, lead + tail - unlocatedSec), movingSec));
  return { durationSec: movingSec - trimmedSec, trimmedSec };
}

// The run as it saves: the trimmed clock, the trace cut to the fixes it departed from and
// arrived at, and the instants of those edges (an untrimmed edge is Start or Stop itself).
export function trimIdleEnds(movingSec: number, points: TrackPointOrGap[], startedAt: number | null, stoppedAt: number | null, pauses: readonly PauseWindow[] = [], ends: IdleEnds = "both") {
  const time = trimmedMovingSec(movingSec, points, startedAt, stoppedAt, pauses, ends);
  const b = startedAt && stoppedAt ? idleBounds(points, pauses) : null;
  // Paused at the line and stopped later: the run ended with the pause (a recovery adds a second one touching it).
  const pausedAt = stoppedAt && readPauses(pauses).find(([from, to]) => from < stoppedAt && to >= stoppedAt)?.[0];
  const lastFix = points.reduce((t, p) => (p ? Number(p[2]) : t), 0);
  const ended = pausedAt ? Math.max(pausedAt, lastFix) : stoppedAt;
  if (!b) return { ...time, points, startMs: startedAt, endMs: ended };
  const arrive = ends === "start" ? b.pts.length - 1 : b.arrive;
  let from = 0, to = points.length - 1;
  for (let i = 0, real = 0; i < points.length; i++) {
    if (!points[i]) continue;
    if (real === b.depart) from = i;
    if (real === arrive) to = i;
    real++;
  }
  return {
    ...time, points: points.slice(from, to + 1),
    startMs: b.depart === 0 ? startedAt : b.pts[b.depart]![2],
    endMs: arrive === b.pts.length - 1 ? ended : b.pts[arrive]![2],
  };
}
