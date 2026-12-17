import { makeCloudOauth } from "../cloudOauth";
import { activityToRun } from "../../utils/gpx";
import { normalizeRoutePoints, normalizeHrSamples } from "../series";
import type { ImportProvider, ImportedRun } from "../types";
import type { Run } from "../../types";

// Garmin Connect import: Garmin PUSHES activities to `garmin-webhook`, which stages them; this client drains the staging
// through `garmin-import` and maps each with the app's own track math. Dormant until VITE_GARMIN_CLIENT_ID.
// Push-only Starter tier, attribution, calibration points: docs/integrations-garmin.md.

const GARMIN_CLIENT_ID = import.meta.env?.VITE_GARMIN_CLIENT_ID as string | undefined;

const oauth = makeCloudOauth({
  provider: "garmin",
  authUrl: "https://connect.garmin.com/oauth2Confirm",
  clientId: GARMIN_CLIENT_ID,
  // Garmin's scope is fixed per app; the user picks permissions on the consent screen.
  scope: "",
  pkce: true,
  functionName: "garmin-import",
});

export const garminEnabled = oauth.enabled;
export const completeGarminAuth = oauth.completeAuth;

const EXT_PREFIX = "garmin:";
const MAX_PAGES_PER_SCAN = 10;
const ANOMALY_MIN_FETCHED = 3;

// The staged shape normalizeActivity (supabase/functions/_shared/garmin/activity.mjs) writes.
export type GarminWorkout = {
  key: string;
  startTime: number;
  utcOffsetMin?: number | null;
  sport?: "run" | "walk" | null;
  indoor?: boolean;
  manual?: boolean;
  device?: string;
  distanceM?: number | null;
  durationSec?: number | null;
  hrAvg?: number | null;
  hrMax?: number | null;
  elevationGainM?: number | null;
  detail?: boolean;
  points?: [number, number, number, number | null][];
  hr?: [number, number][];
};

type SyncRes = {
  connected?: boolean;
  error?: string;
  skipped?: string;
  workouts?: GarminWorkout[];
  next?: string;
  hasMore?: boolean;
};

const num = (v: number | null | undefined): number | null =>
  v != null && Number.isFinite(Number(v)) ? Number(v) : null;
const pos = (v: number | null | undefined): number | null => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};

// No start, or none of the fields a run is built from: the normalizer no longer recognises the record.
const isUnrecognised = (w: GarminWorkout): boolean =>
  !w?.key || !w.startTime || (w.distanceM == null && w.durationSec == null && !w.points?.length);

export function garminWorkoutToRun(w: GarminWorkout): ImportedRun | null {
  if (!w?.key || !w.startTime) return null;
  // Typed into Garmin Connect by hand: no device recorded it.
  const device = w.manual ? "Garmin Connect" : w.device || "Garmin";
  const offsetMin = num(w.utcOffsetMin);
  // Calendar date on the WATCH's clock, so a run abroad near midnight still ticks the right plan day.
  // eslint-disable-next-line seams/no-iso-date-slice -- shifted by the run's own UTC offset first
  const date = new Date(w.startTime + (offsetMin ?? 0) * 60_000).toISOString().slice(0, 10);
  const base = {
    type: w.sport === "walk" ? "WALK" : "EASY",
    source: "watch",
    notes: `Imported from ${device}`,
    device,
    extId: EXT_PREFIX + w.key,
    startedAt: new Date(w.startTime).toISOString(),
    effort: null,
  };
  const hrSamples = normalizeHrSamples((w.hr || []).map(([t, bpm]) => ({ t, bpm })));
  const points = normalizeRoutePoints(w.points);
  const duration = pos(w.durationSec);
  const elevation = num(w.elevationGainM);

  if (points.length >= 2) {
    const res = activityToRun(points, hrSamples, "");
    if ("run" in res && res.run) {
      // Distance from the trace (one definition app-wide); the watch's own timer, HR and barometric climb win.
      return {
        ...res.run,
        ...base,
        date,
        ...(duration ? { durationSec: Math.round(duration) } : {}),
        hr: pos(w.hrAvg) ?? res.run.hr ?? null,
        hrMax: pos(w.hrMax) ?? res.run.hrMax ?? null,
        // A reported 0 over a trace usually means no barometer reading: the trace's own climb stands.
        ...(elevation ? { elevation: Math.round(elevation) } : {}),
      };
    }
  }

  const km = Math.round((num(w.distanceM) || 0) / 1000 * 100) / 100;
  if (km < 0.05) return null;
  return {
    ...base,
    date,
    km,
    durationSec: Math.round(duration || 0),
    hr: pos(w.hrAvg),
    hrMax: pos(w.hrMax),
    ...(elevation != null ? { elevation: Math.round(elevation) } : {}),
    ...(hrSamples.length ? { hrSamples } : {}),
  };
}

// Deferred ack: staged rows are only dropped once RunningCoach confirms the runs were saved.
let pendingKeys: string[] = [];
let backfillPending = false;

export const garminBackfillPending = (): boolean => backfillPending;

export async function commitGarminScan(): Promise<void> {
  const keys = pendingKeys;
  pendingKeys = [];
  if (!keys.length) return;
  await oauth.invoke({ action: "ack", stagedKeys: keys });
}

const progress = (fetched: number, done: boolean) => {
  try {
    window.dispatchEvent(new CustomEvent("rc-cloud-sync-progress", { detail: { id: "garmin", fetched, done } }));
  } catch { /* no window (tests) */ }
};

async function scan(runs: Run[]): Promise<ImportedRun[]> {
  if (!garminEnabled) return [];
  pendingKeys = [];
  backfillPending = false;
  const knownKeys = (runs || [])
    .map(r => r.extId)
    .filter((id): id is string => !!id && id.startsWith(EXT_PREFIX))
    .map(id => id.slice(EXT_PREFIX.length));
  const out: ImportedRun[] = [];
  const keys: string[] = [];
  let after = "";
  try {
    for (let page = 0; page < MAX_PAGES_PER_SCAN; page++) {
      const res = await oauth.invoke<SyncRes>({ action: "sync", knownKeys, after });
      if (!res || res.error || res.skipped || !res.connected || !Array.isArray(res.workouts)) break;
      const pageStart = keys.length;
      let unrecognised = 0;
      for (const w of res.workouts) {
        const run = garminWorkoutToRun(w);
        if (run) out.push(run); else if (isUnrecognised(w)) unrecognised++;
        keys.push(w.key);
      }
      progress(out.length, false);
      // Every record unreadable: a payload-shape change, not a page of zero-distance starts. Keep it staged for the fix.
      if (res.workouts.length >= ANOMALY_MIN_FETCHED && unrecognised === res.workouts.length) {
        console.warn(`garmin scan: page had ${unrecognised}/${res.workouts.length} unrecognised workouts — possible schema mismatch, not acking`);
        pendingKeys = keys.slice(0, pageStart);
        return out;
      }
      if (!res.hasMore || !res.next || res.next === after) {
        pendingKeys = keys;
        if (!out.length) await commitGarminScan();
        return out;
      }
      after = res.next;
    }
    pendingKeys = keys;
    if (!out.length) await commitGarminScan();
    // Only a continuation that can make progress: unsaved runs would just be re-served.
    backfillPending = !out.length;
    return out;
  } finally {
    progress(out.length, true);
  }
}

// Garmin requires deregistration on disconnect, so account deletion does it too (before the rows cascade away).
export async function deregisterGarmin(): Promise<void> {
  if (garminEnabled) await oauth.invoke({ action: "disconnect" }).catch(() => null);
}

export const garminProvider: ImportProvider = {
  id: "garmin",
  label: "Garmin Connect",
  kind: "cloud",
  platform: "both",
  isAvailable: () => garminEnabled,
  isConnected: async () => {
    if (!garminEnabled) return false;
    const res = await oauth.invoke<{ connected?: boolean }>({ action: "status" });
    if (!res) throw new Error("status call failed");
    return !!res.connected;
  },
  connect: oauth.connect,
  disconnect: () => {
    pendingKeys = [];
    backfillPending = false;
    void oauth.invoke({ action: "disconnect" });
  },
  scan,
  help:
    "Connect your Garmin Connect account to import finished runs (route, pace, elevation and heart rate) " +
    "recorded on your Garmin watch, even when you leave your phone at home. Runs arrive once your watch syncs.",
};
