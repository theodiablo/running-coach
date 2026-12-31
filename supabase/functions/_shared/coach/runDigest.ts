// Server-side run-detail digest for get_run_detail: collapses a run_routes row into a
// ~1-2KB coordinate-free summary. Ports src/utils/{geo,pauses,runSeries,runSplits,hr}.ts; keep in
// sync (runDigest.test.ts). flattenTrack never emits lat/lng, so a digest cannot leak
// location. Imports only runnerFacts.ts and runWindow.ts.

import { runnerAge } from "./runnerFacts.ts";
import { clipToRun } from "./runWindow.ts";

export type TrackPoint = readonly (number | null | undefined)[];
export type TrackPointOrGap = TrackPoint | null;
export type HrSample = { bpm: number; t: number };
type Pause = [number, number];
export type PauseWindow = readonly [number, number];
export type FlatRow = { t: number; alt: number | null; cumKm: number; segStart: boolean };
export type AltRow = { alt: number | null; segStart?: boolean };
export type SeriesRow = {
  distKm: number;
  tSec: number;
  elevM: number | null;
  paceSecPerKm: number | null;
  hr: number | null;
};
export type SplitRow = {
  km: number;
  distKm: number;
  durationSec: number;
  paceSecPerKm: number;
  elevGainM: number;
  avgHr: number | null;
};
export type DownsampledRow = {
  distKm?: number;
  tSec?: number;
  paceSecPerKm: number | null;
  elevM: number | null;
  hr: number | null;
};
export type DigestSplit = { k: number; p: number; e: number; h: number | null; d?: number };
export type DigestSeriesPoint = { d: number; p: number | null; e: number | null; h: number | null };
export type DigestHrSeriesPoint = { t: number; h: number | null };
export type DigestHrZone = { zone: string; label: string; sec: number; pctTime: number };
export type RunDigest = {
  runId: unknown;
  date: unknown;
  type: unknown;
  distKm: number | null;
  durationSec: number | null;
  avgHr: number | null;
  maxHr: number | null;
  effort: number | null;
  notes: string[];
  elevGainM?: number;
  splits?: DigestSplit[];
  series?: (DigestSeriesPoint | DigestHrSeriesPoint)[];
  hrZones?: DigestHrZone[];
};
export type HrSettings = { maxHR?: number | null; restHR?: number | null; birthYear?: number | null; [k: string]: unknown };
export type DigestRun = {
  id?: unknown;
  date?: unknown;
  type?: unknown;
  km?: number | null;
  durationSec?: number | null;
  hr?: number | null;
  hrMax?: number | null;
  effort?: number | null;
  startedAt?: unknown;
};

const R = 6371000; // Earth's mean radius, metres
const rad = (d: number) => (d * Math.PI) / 180;

// Great-circle (haversine) distance between two stored points, in metres.
// Port of geo.ts haversineM, array-tuple form only.
export function haversineM(a: TrackPoint, b: TrackPoint): number {
  const dLat = rad(Number(b[0]) - Number(a[0])), dLng = rad(Number(b[1]) - Number(a[1]));
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(Number(a[0]))) * Math.cos(rad(Number(b[0]))) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Port of geo.ts altitudeGate: drops altitude readings that move faster
// vertically than a runner can (GPS altitude glitches).
const ALT_MAX_RATE_MPS = 1;
const ALT_SLACK_M = 15;
function altitudeGate() {
  let lastAlt: number | null = null, lastT = 0;
  return (alt: number, t: number): boolean => {
    if (lastAlt != null && Number.isFinite(t) &&
        Math.abs(alt - lastAlt) > ALT_SLACK_M + ALT_MAX_RATE_MPS * Math.max(0, t - lastT) / 1000) return false;
    lastAlt = alt; lastT = t;
    return true;
  };
}

// Port of pauses.ts (readPauses, pausedMsBefore, tracePausesRemoved, samplesPausesRemoved):
// analysis runs on the moving clock, a pause between two fixes becoming a gap marker.
export function readPauses(raw: unknown): Pause[] {
  if (!Array.isArray(raw)) return [];
  const sorted = raw
    .filter((w: unknown) => Array.isArray(w) && w.length >= 2 && Number.isFinite(w[0]) && Number.isFinite(w[1]) && w[1] > w[0])
    .map((w): Pause => [Number(w[0]), Number(w[1])])
    .sort((a, b) => a[0] - b[0]);
  const merged: Pause[] = [];
  for (const w of sorted) {
    const last = merged[merged.length - 1];
    if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
    else merged.push(w);
  }
  return merged;
}

function pausedMsBefore(pauses: readonly PauseWindow[], t: number): number {
  let ms = 0;
  for (const [a, b] of pauses) {
    if (a >= t) break;
    ms += Math.min(b, t) - a;
  }
  return ms;
}

export function tracePausesRemoved(points: TrackPointOrGap[], pauses: readonly PauseWindow[]): TrackPointOrGap[] {
  if (!pauses.length) return points;
  const out: TrackPointOrGap[] = [];
  let prevT: number | null = null;
  for (const p of points) {
    if (!p) { if (out.length && out[out.length - 1] != null) out.push(null); continue; }
    const t = Number(p[2]);
    const before = prevT;
    if (before != null && out[out.length - 1] != null && pauses.some(([a, b]) => a < t && b > before)) out.push(null);
    out.push([p[0], p[1], t - pausedMsBefore(pauses, t), p[3] ?? null]);
    prevT = t;
  }
  return out;
}

export function samplesPausesRemoved<S extends { t: number }>(samples: S[], pauses: readonly PauseWindow[]): S[] {
  if (!pauses.length) return samples;
  return samples.map((s) => ({ ...s, t: s.t - pausedMsBefore(pauses, s.t) }));
}

// Port of geo.ts flattenTrack (walkTrack: jitter-gated, gaps bridged by the
// straight line) minus the coordinates: rows are { t, alt, cumKm, segStart }.
export function flattenTrack(points: TrackPointOrGap[], jitterM = 3): FlatRow[] {
  const out: FlatRow[] = [];
  const altOk = altitudeGate();
  let cumM = 0, prev: TrackPoint | null = null, newSeg = true;
  for (const p of points) {
    if (!p) { newSeg = true; continue; } // gap: new segment, distance bridged
    if (prev) { const d = haversineM(prev, p); if (d >= jitterM) cumM += d; }
    const t = Number(p[2]), alt = p[3] == null ? null : Number(p[3]);
    out.push({ t, alt: alt != null && altOk(alt, t) ? alt : null, cumKm: cumM / 1000, segStart: newSeg });
    prev = p; newSeg = false;
  }
  return out;
}

// Port of geo.ts elevGainM over flattened rows (alt-only, +/-minM hysteresis; null
// altitudes skipped). geo.ts resets the band at `null` gap markers; flattenTrack drops
// those, so a row with segStart resets instead. Rows without segStart (per-split slices)
// never reset, matching buildSplits.
export function elevGainM(rows: readonly (AltRow | null)[], minM = 5): number {
  let gain = 0, prev: number | null = null;
  for (const r of rows) {
    if (!r || r.segStart) prev = null;
    if (!r) continue;
    const alt = r.alt;
    if (alt == null) continue;
    if (prev != null) {
      const diff = alt - prev;
      if (diff >= minM) { gain += diff; prev = alt; }
      else if (diff <= -minM) { prev = alt; }
      // within the noise band: keep prev (hysteresis)
    } else {
      prev = alt;
    }
  }
  return gain;
}

// Nearest sample bpm to time `t` within ±windowMs (samples time-sorted).
// Port of runSeries.ts avgBpmIn.
function avgBpmIn(samples: readonly HrSample[], from: number, to: number): number | null {
  let lo = 0, hi = samples.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.t < from) lo = mid + 1;
    else hi = mid - 1;
  }
  let sum = 0, n = 0;
  for (let i = lo; i < samples.length && samples[i]!.t <= to; i++) { sum += samples[i]!.bpm; n++; }
  return n ? Math.round(sum / n) : null;
}

// Port of hr.ts expandHrSamples: refill a stored (change-point + keep-alive)
// stream to 1Hz; gaps past the keep-alive stay dropouts.
const HR_KEEPALIVE_MS = 5000;
export function expandHrSamples(samples: HrSample[] | null | undefined, stepMs = 1000): HrSample[] {
  if (!samples || samples.length < 2) return samples ? samples.slice() : [];
  const out: HrSample[] = [];
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i]!, b = samples[i + 1];
    out.push(a);
    if (!b || b.t - a.t > HR_KEEPALIVE_MS) continue;
    for (let t = a.t + stepMs; t < b.t - stepMs / 2; t += stepMs) out.push({ bpm: a.bpm, t });
  }
  return out;
}

// Port of runSeries.ts buildRunSeries: one row per real point with cumulative
// distance, rolling ~200m distance-window pace, altitude, and HR averaged over
// the point's own time slice. Rows are { distKm, tSec, elevM, paceSecPerKm, hr }.
export function buildSeriesRows(
  points: TrackPointOrGap[],
  hrSamples?: readonly HrSample[] | null,
  opts?: { paceWindowM?: number; jitterM?: number; hrWindowMs?: number; hrSliceMaxMs?: number },
): SeriesRow[] {
  const paceWindowM = opts?.paceWindowM ?? 200;
  const jitterM = opts?.jitterM ?? 3;
  const hrWindowMs = opts?.hrWindowMs ?? 4000;
  const hrSliceMaxMs = opts?.hrSliceMaxMs ?? 30000;
  const hr = hrSamples && hrSamples.length ? hrSamples : null;

  const flat = flattenTrack(points, jitterM);
  if (!flat.length) return [];
  const t0 = flat[0]!.t;

  const rows: SeriesRow[] = [];
  let segStartIdx = 0;
  for (let i = 0; i < flat.length; i++) {
    const f = flat[i]!;
    if (f.segStart) segStartIdx = i;
    // Rolling DISTANCE window (not time) — stored points are Douglas-Peucker
    // thinned, so a time window leaves pace null on straight sparse stretches.
    let pace: number | null = null;
    if (i > segStartIdx) {
      let w = i - 1;
      while (w > segStartIdx && (f.cumKm - flat[w - 1]!.cumKm) * 1000 <= paceWindowM) w--;
      const dt = (f.t - flat[w]!.t) / 1000;
      const dkm = f.cumKm - flat[w]!.cumKm;
      if (dt > 0 && dkm > 0) pace = dt / dkm;
    }
    // The point's own slice: halfway to each neighbour, never across a gap,
    // floored so dense points still catch a sample and capped so a sparse
    // stretch stays local.
    let hrBpm: number | null = null;
    if (hr) {
      const prev = i > segStartIdx ? flat[i - 1]! : null;
      const next = i + 1 < flat.length && !flat[i + 1]!.segStart ? flat[i + 1]! : null;
      const back = Math.max(hrWindowMs, Math.min(prev ? (f.t - prev.t) / 2 : 0, hrSliceMaxMs));
      const fwd = Math.max(hrWindowMs, Math.min(next ? (next.t - f.t) / 2 : 0, hrSliceMaxMs));
      hrBpm = avgBpmIn(hr, f.t - back, f.t + fwd);
    }

    rows.push({
      distKm: f.cumKm,
      tSec: (f.t - t0) / 1000,
      elevM: f.alt,
      paceSecPerKm: pace,
      hr: hrBpm,
    });
  }
  return rows;
}

// Linear-interpolated time (epoch ms) at a cumulative-km mark. Port of
// runSplits.ts timeAtKm.
function timeAtKm(pts: readonly FlatRow[], km: number): number {
  if (!pts.length) return 0;
  if (km <= pts[0]!.cumKm) return pts[0]!.t;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i]!.cumKm >= km) {
      const a = pts[i - 1]!, b = pts[i]!;
      const span = b.cumKm - a.cumKm;
      if (span <= 0) return b.t;
      return a.t + ((km - a.cumKm) / span) * (b.t - a.t);
    }
  }
  return pts[pts.length - 1]!.t;
}

// Port of idleEdges.ts idleBounds: indices (into the real fixes) of the fix the
// runner set off from and the one they stopped at for good; null if never moved.
const IDLE_WINDOW_MS = 60_000, IDLE_MOVING_MPS = 0.5, IDLE_OWN_PACE_SHARE = 0.4;
const legMps = (a: TrackPoint, b: TrackPoint) => haversineM(a, b) / ((Number(b[2]) - Number(a[2])) / 1000);
function heldMps(points: TrackPointOrGap[]): number {
  const legs: { v: number; dt: number }[] = [];
  let prev: TrackPointOrGap = null, total = 0;
  for (const p of points) {
    if (prev && p && Number(p[2]) > Number(prev[2])) {
      const dt = Number(p[2]) - Number(prev[2]);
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
export function idleBounds(points: TrackPointOrGap[]): { depart: number; arrive: number } | null {
  const pts = points.filter((p): p is TrackPoint => !!p);
  const n = pts.length;
  if (n < 2) return null;
  const minMps = Math.max(IDLE_MOVING_MPS, IDLE_OWN_PACE_SHARE * heldMps(points));
  const t = (i: number) => Number(pts[i]![2]);
  const moving = (i: number, j: number) => t(j) > t(i) && legMps(pts[i]!, pts[j]!) >= minMps;

  let d = -1;
  for (let i = 0, k = 0; i < n; i++) {
    while (k < n && t(k) < t(i) + IDLE_WINDOW_MS) k++;
    if (k >= n) break;
    if (moving(i, k)) { d = i; break; }
  }
  if (d < 0) return null;
  while (d + 1 < n && !moving(d, d + 1)) d++;

  let a = n;
  for (let j = n - 1, k = n - 1; j > d; j--) {
    while (k >= 0 && t(k) > t(j) - IDLE_WINDOW_MS) k--;
    if (k < 0) break;
    if (moving(k, j)) { a = j; break; }
  }
  if (a === n) a = n - 1;
  while (a - 1 > d && !moving(a - 1, a)) a--;
  return { depart: d, arrive: a };
}

// Port of runSplits.ts buildSplits, minus the fastest/slowest flags (the model
// can read them off the numbers). Rows are { km, distKm, durationSec,
// paceSecPerKm, elevGainM, avgHr }.
export function buildSplitRows(points: TrackPointOrGap[], hrSamples?: readonly HrSample[] | null, opts?: { jitterM?: number }): SplitRow[] {
  const hr = hrSamples && hrSamples.length ? hrSamples : null;
  const pts = flattenTrack(points, opts?.jitterM ?? 3);
  const totalKm = pts.length ? pts[pts.length - 1]!.cumKm : 0;
  if (pts.length < 2 || totalKm <= 0) return [];
  const edges = idleBounds(points);
  const from = (edges ? pts[edges.depart] : pts[0])!, to = (edges ? pts[edges.arrive] : pts[pts.length - 1])!;
  const movingT = (t: number) => Math.min(Math.max(t, from.t), to.t);

  const avgHrBetween = (t0: number, t1: number): number | null => {
    if (!hr) return null;
    let lo = 0, hi = hr.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (hr[m]!.t < t0) lo = m + 1; else hi = m - 1; }
    let sum = 0, n = 0;
    for (let i = lo; i < hr.length && hr[i]!.t <= t1; i++) { sum += hr[i]!.bpm; n++; }
    return n ? Math.round(sum / n) : null;
  };

  const splits: SplitRow[] = [];
  const nFull = Math.floor(totalKm);
  for (let k = 0; k < nFull || (k === nFull && totalKm - nFull > 0.001); k++) {
    const startKm = k;
    const endKm = Math.min(k + 1, totalKm);
    const tStart = movingT(timeAtKm(pts, startKm));
    const tEnd = movingT(timeAtKm(pts, endKm));
    const durationSec = (tEnd - tStart) / 1000;
    const distKm = endKm - startKm;
    const movingKm = Math.min(endKm, to.cumKm) - Math.max(startKm, from.cumKm);
    // Strip segStart so a mid-split gap doesn't reset the band — buildSplits
    // passes gap-free coordinate objects here, with no resets.
    const alts = pts.filter((pt) => pt.cumKm >= startKm && pt.cumKm <= endKm).map((pt) => ({ alt: pt.alt }));
    splits.push({
      km: k + 1,
      distKm,
      durationSec,
      paceSecPerKm: movingKm > 0 ? durationSec / movingKm : 0,
      elevGainM: Math.round(elevGainM(alts)),
      avgHr: avgHrBetween(tStart, tEnd),
    });
  }
  return splits;
}

// HR zone fractions of heart-rate reserve (Karvonen) — ports of hr.ts HR_ZONES
// (name/lo/hi only) and the zone math below it.
export const HR_ZONES = [
  { n: 1, name: "Recovery", lo: 0.50, hi: 0.60 },
  { n: 2, name: "Aerobic Base", lo: 0.60, hi: 0.70 },
  { n: 3, name: "Aerobic Tempo", lo: 0.70, hi: 0.80 },
  { n: 4, name: "Threshold", lo: 0.80, hi: 0.90 },
  { n: 5, name: "VO2 Max", lo: 0.90, hi: 1.00 },
];

export const tanakaMaxHR = (age: number) => Math.round(208 - 0.7 * age);

// Port of hr.ts effectiveMaxHR (`today` injectable for deterministic tests).
export function effectiveMaxHR(s: HrSettings, today?: Date): number {
  if (s.maxHR) return s.maxHR;
  const age = runnerAge(s, today);
  return age != null ? tanakaMaxHR(age) : 0;
}

function hrZoneBpm(loPct: number, hiPct: number, maxHR: number, restHR: number): { lo: number; hi: number } | null {
  if (!maxHR) return null;
  const hrr = maxHR - restHR;
  if (hrr <= 0) return null;
  return { lo: Math.round(hrr * loPct + restHR), hi: Math.round(hrr * hiPct + restHR) };
}

export function runZoneIndex(hr: number | null | undefined, maxHR: number, restHR: number): number | null {
  if (!hr || !maxHR) return null;
  const idx = HR_ZONES.findIndex((z, i) => {
    const r = hrZoneBpm(z.lo, z.hi, maxHR, restHR);
    if (!r) return false;
    return i === HR_ZONES.length - 1 ? hr >= r.lo : hr >= r.lo && hr < r.hi;
  });
  return idx >= 0 ? idx + 1 : null;
}

// Port of hr.ts timeInZones — per-zone seconds from a raw { bpm, t } stream,
// inter-sample gaps capped (default 10s) so pauses can't inflate a zone.
export function timeInZones(
  samples: readonly HrSample[] | null | undefined,
  maxHR: number,
  restHR: number,
  opts?: { capSec?: number },
): { zone: number; sec: number }[] {
  if (!maxHR || !samples || samples.length < 2) return [];
  const capMs = (opts?.capSec ?? 10) * 1000;
  const sec = [0, 0, 0, 0, 0];
  let any = false;
  for (let i = 1; i < samples.length; i++) {
    const dt = Math.min(Math.max(0, samples[i]!.t - samples[i - 1]!.t), capMs);
    const z = runZoneIndex(samples[i - 1]!.bpm, maxHR, restHR);
    if (z) { sec[z - 1]! += dt / 1000; any = true; }
  }
  return any ? sec.map((s, i) => ({ zone: i + 1, sec: s })) : [];
}

// Downsample series rows into ~n even buckets along `key` ("distKm" or "tSec"):
// median pace, mean HR, and last elevation per bucket — enough shape for the
// model to spot fades/spikes without hundreds of rows.
export function downsampleSeries(rows: DownsampledRow[], n = 60, key: "distKm" | "tSec" = "distKm"): DownsampledRow[] {
  if (!rows.length) return [];
  const span = rows[rows.length - 1]![key]! - rows[0]![key]!;
  if (span <= 0) return [rows[rows.length - 1]!];
  const start = rows[0]![key]!;
  const buckets: DownsampledRow[][] = Array.from({ length: n }, () => []);
  for (const r of rows) {
    const i = Math.min(n - 1, Math.floor(((r[key]! - start) / span) * n));
    buckets[i]!.push(r);
  }
  const median = (xs: number[]): number | null => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    return s[s.length >> 1]!;
  };
  const out: DownsampledRow[] = [];
  for (const b of buckets) {
    if (!b.length) continue;
    const last = b[b.length - 1]!;
    const paces = b.map((r) => r.paceSecPerKm).filter((p): p is number => p != null);
    const hrs = b.map((r) => r.hr).filter((h): h is number => h != null);
    out.push({
      [key]: last[key],
      paceSecPerKm: median(paces),
      elevM: last.elevM,
      hr: hrs.length ? hrs.reduce((a, h) => a + h, 0) / hrs.length : null,
    });
  }
  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

// Compose the digest the model sees. `run` is the rc_runs entry, `points` /
// `stats` the run_routes row, `settings` the rc_settings blob (for HR zones).
// Degenerate inputs produce a header + explanatory `notes`, never a throw.
// `today` is optional (tests inject it for a deterministic Tanaka estimate).
export function buildRunDigest({ run, points, stats, settings, today = undefined }: {
  run: DigestRun;
  points: unknown;
  stats?: { pauses?: unknown; hrSamples?: unknown; durationSec?: unknown } | null;
  settings?: HrSettings | null;
  today?: Date | undefined;
}): RunDigest {
  const pauses = readPauses(stats?.pauses);
  const pts = tracePausesRemoved(Array.isArray(points) ? points : [], pauses);
  const start = typeof run.startedAt === "string" ? Date.parse(run.startedAt) : NaN;
  const hrSamples = clipToRun(
    samplesPausesRemoved(expandHrSamples(Array.isArray(stats?.hrSamples) ? stats.hrSamples : []), pauses), pts,
    { startMs: Number.isFinite(start) ? start - pausedMsBefore(pauses, start) : null, durationSec: Number(stats?.durationSec) || 0 },
  );
  const maxHR = effectiveMaxHR(settings ?? {}, today);
  const restHR = (settings?.restHR) || 60; // match every other zone call site's fallback

  const notes: string[] = [];
  const digest: RunDigest = {
    runId: run.id,
    date: run.date,
    type: run.type,
    distKm: run.km ?? null,
    durationSec: run.durationSec ?? null,
    avgHr: run.hr ?? null,
    maxHr: run.hrMax ?? null,
    effort: run.effort ?? null,
    notes,
  };

  if (!pts.length && !hrSamples.length) {
    notes.push("no detailed data recorded for this run — advise from the summary fields above");
    return digest;
  }

  if (pts.length) {
    const flat = flattenTrack(pts);
    const hasAlt = flat.some((f) => f.alt != null);
    if (hasAlt) digest.elevGainM = Math.round(elevGainM(flat));
    // Compact keys keep a marathon-scale digest well under the size budget:
    // splits {k: split #, d: partial-km length (full kms omit it), p: pace
    // sec/km, e: elev gain m, h: avg hr}; series {d: cum km, p, e, h}. The
    // engine's tool_result framing line explains them to the model.
    const seriesRows = buildSeriesRows(pts, hrSamples);
    const allSplits = buildSplitRows(pts, hrSamples);
    digest.splits = allSplits.slice(0, 45).map((s) => {
      const row: DigestSplit = { k: s.km, p: Math.round(s.paceSecPerKm), e: s.elevGainM, h: s.avgHr };
      if (s.distKm < 0.995) row.d = round2(s.distKm);
      return row;
    });
    if (allSplits.length > 45) {
      notes.push(`splits truncated to the first 45 of ${allSplits.length} km — the downsampled series still covers the whole run`);
    }
    digest.series = downsampleSeries(seriesRows, 50, "distKm").map((r) => ({
      d: round2(r.distKm!),
      p: r.paceSecPerKm == null ? null : Math.round(r.paceSecPerKm),
      e: r.elevM == null ? null : Math.round(r.elevM),
      h: r.hr == null ? null : Math.round(r.hr),
    }));
    if (!hasAlt) notes.push("no altitude data recorded (elevation unavailable)");
  } else {
    // HR-only route (e.g. a watch import without GPS): time-indexed HR series.
    notes.push("GPS was not recorded for this run — heart-rate detail only");
    const rows = hrSamples.map((s) => ({ tSec: (s.t - hrSamples[0]!.t) / 1000, hr: s.bpm, paceSecPerKm: null, elevM: null }));
    digest.series = downsampleSeries(rows, 50, "tSec").map((r) => ({
      t: Math.round(r.tSec!),
      h: r.hr == null ? null : Math.round(r.hr),
    }));
  }

  if (hrSamples.length) {
    const zones = timeInZones(hrSamples, maxHR, restHR);
    if (zones.length) {
      const total = zones.reduce((a, z) => a + z.sec, 0) || 1;
      digest.hrZones = zones.map((z) => ({
        zone: `Z${z.zone}`,
        label: HR_ZONES[z.zone - 1]!.name,
        sec: Math.round(z.sec),
        pctTime: Math.round((z.sec / total) * 100),
      }));
    } else if (!maxHR) {
      notes.push("HR zones unavailable: the runner has not set a max heart rate");
    } else {
      // maxHR is set but zones still failed: an unusable reserve (restHR >=
      // maxHR) or too few samples — do NOT tell the model max HR is missing.
      notes.push("HR zones unavailable (too few samples or an unusable HR profile)");
    }
  } else {
    notes.push("no heart-rate data recorded for this run");
  }

  return digest;
}
