// When a shared run really starts: watchers see the run, not the standing before it
// (docs/live-sharing.md, "The clock starts when the runner does"). The recorder decides from its
// full trace; live-publish decides from the stored points while the phone's screen is off.
import { PUBLISH_MAX_POINTS } from "./livePublish.ts";
import { elevGainM, flattenTrack, haversineM, idleBounds, type TrackPointOrGap } from "./coach/runDigest.ts";

// What the recorder's own totals had counted when the runner set off.
export type LiveLead = { km: number; durationSec: number; elevation: number };
// `waiting`: recording, but not set off yet.
export type LiveStats = {
  km: number; durationSec: number; elevation: number; avgPace: number; curPace: number;
  waiting?: boolean; lead?: LiveLead;
};
type RawStats = { [K in "km" | "durationSec" | "elevation" | "avgPace" | "curPace"]: number | null };

// Getting this far from the first fix is setting off, however slowly: drift doesn't travel.
const AWAY_M = 200;
// Fixes kept on the wire before the start: enough to recognise a departure already under way.
const WAITING_TRAIL_MS = 120_000;

// Index into `points` of the fix the runner set off from (0: moving from the first), or null while
// they haven't. A late answer only: movement has to hold before it counts.
export function departureIndex(points: TrackPointOrGap[]): number | null {
  const edges = idleBounds(points);
  const real = points.flatMap((p, i) => (p ? [{ p, i }] : []));
  if (edges) return edges.depart === 0 ? 0 : real[edges.depart]!.i;
  const first = real[0], last = real[real.length - 1];
  return first && last && haversineM(first.p, last.p) >= AWAY_M ? 0 : null;
}

export const waitingStats = (): LiveStats =>
  ({ km: 0, durationSec: 0, elevation: 0, avgPace: 0, curPace: 0, waiting: true });

export function waitingTrail<P extends TrackPointOrGap>(points: P[]): P[] {
  const lastT = points.reduce((t, p) => (p ? Number(p[2]) : t), 0);
  const from = points.findIndex((p) => p && Number(p[2]) >= lastT - WAITING_TRAIL_MS);
  return from < 0 ? [] : points.slice(from);
}

export const avgPaceOf = (km: number, durationSec: number): number =>
  km > 0.01 && durationSec > 0 ? Math.round(durationSec / km) : 0;

// Whether an append's answer calls for looking. A full batch may be a backlog, whose totals run ahead
// of its last fix: the difference would be taken for time before the start, for good.
export const shouldLookForDeparture = (answer: { live?: unknown; waiting?: unknown } | null, sent: unknown): boolean =>
  answer?.live === true && answer.waiting === true && Array.isArray(sent) && sent.length < PUBLISH_MAX_POINTS;

// The row once the runner has set off, from the stored points and the phone's running totals.
// Null while they haven't, or when the totals can't be split yet.
export function departedRow(points: TrackPointOrGap[], raw: RawStats): { points: TrackPointOrGap[]; stats: LiveStats } | null {
  const at = departureIndex(points);
  if (at === null || raw.km === null || raw.durationSec === null) return null;
  const run = points.slice(at);
  const track = flattenTrack(run);
  const first = track[0], last = track[track.length - 1];
  if (!first || !last || last.t <= first.t) return null;
  const km = Math.min(raw.km, last.cumKm);
  const durationSec = Math.min(raw.durationSec, Math.round((last.t - first.t) / 1000));
  const elevation = Math.min(raw.elevation ?? 0, Math.round(elevGainM(track)));
  return {
    points: run,
    stats: {
      km: Math.round(km * 100) / 100, durationSec, elevation,
      avgPace: avgPaceOf(km, durationSec), curPace: raw.curPace ?? 0,
      lead: { km: raw.km - km, durationSec: raw.durationSec - durationSec, elevation: (raw.elevation ?? 0) - elevation },
    },
  };
}

// `lead` is bookkeeping between the phone and the server, not something a watcher needs.
export function watcherStats(stats: unknown): Record<string, unknown> {
  if (!stats || typeof stats !== "object") return {};
  const { lead: _lead, ...shown } = stats as Record<string, unknown>;
  return shown;
}
