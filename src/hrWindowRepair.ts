// One-time repair of GPS runs whose saved average heart rate covered the whole recording, standing
// before the start and after the finish included. Bounded, sequential, silent, once per user, like
// bestEffortsBackfill.ts. Returns patches; the owner of `runs` writes them.
import { getRoute } from "./routes";
import { HR_MIN_COVERAGE, hrCoverage, hrSummary } from "./utils/hr";
import { readRunTrace } from "./utils/runTrace";
import type { Run } from "./types";

const MARKER_PREFIX = "rc_hr_window_repair";
const MARKER_VERSION = "1";
export const REPAIR_LIMIT = 40;
const STORED_PEAK_LOSS = 5;

// `was` / `wasMax` are what the patch replaces: apply each only while the run still holds that value.
export type HrPatch = { id: string; was: number; wasMax: number | null; hr: number; hrMax: number | null };

const markerKey = (userId: string) => `${MARKER_PREFIX}:${userId}`;

// No storage or no user reads as done, or the pass would re-download streams on every boot.
export function hrRepairDone(userId?: string | null): boolean {
  if (!userId) return true;
  try { return localStorage.getItem(markerKey(userId)) === MARKER_VERSION; }
  catch { return true; }
}

type Trace = Awaited<ReturnType<typeof getRoute>>;

// Null unless the stored average is the whole stream's own: one the runner typed, or a
// device reported, is not ours to correct.
export function hrPatchFor(run: Run, route: Trace): HrPatch | null {
  if (!run.id || !run.hr || !route) return null;
  const { hrSamples, recordedHr } = readRunTrace(route, run.startedAt);
  if (hrSamples.length === recordedHr.length) return null;
  const all = hrSummary(recordedHr), own = hrSummary(hrSamples);
  if (all.hrAvg == null || own.hrAvg == null || own.hrAvg === run.hr) return null;
  if (Math.abs(all.hrAvg - run.hr) > 1) return null;
  if (hrCoverage(hrSamples, Number(route.stats?.durationSec) || 0) < HR_MIN_COVERAGE) return null;
  // The saved max stands unless it is the stream's own (storage averages a one-beat peak down) and was hit outside the run.
  const wasMax = run.hrMax ?? null;
  const streamed = wasMax == null || Math.abs(wasMax - all.hrMax!) <= STORED_PEAK_LOSS;
  const hrMax = wasMax == null || (streamed && own.hrMax! < all.hrMax!) ? own.hrMax : wasMax;
  return { id: run.id, was: run.hr, wasMax, hr: own.hrAvg, hrMax };
}

// `complete` false when a route couldn't be read: the caller marks the pass done only once its patches are kept.
export async function repairHrWindows(runs: Run[]): Promise<{ patches: HrPatch[]; complete: boolean }> {
  const patches: HrPatch[] = [];
  let failed = 0;
  for (const r of runs.filter(x => x.id && x.source === "gps" && x.routeId && x.hr).slice(0, REPAIR_LIMIT)) {
    try {
      const patch = hrPatchFor(r, await getRoute(r.routeId!));
      if (patch) patches.push(patch);
    } catch { failed++; }
  }
  return { patches, complete: !failed };
}

export function markHrRepairDone(userId?: string | null): void {
  if (!userId) return;
  try { localStorage.setItem(markerKey(userId), MARKER_VERSION); } catch { /* quota */ }
}

export const applyHrPatches = (runs: Run[], patches: HrPatch[]): Run[] => {
  const byId = new Map(patches.map(p => [p.id, p]));
  return runs.map(r => {
    const p = r.id ? byId.get(r.id) : undefined;
    return p && r.hr === p.was ? { ...r, hr: p.hr, ...((r.hrMax ?? null) === p.wasMax && { hrMax: p.hrMax }) } : r;
  });
};
