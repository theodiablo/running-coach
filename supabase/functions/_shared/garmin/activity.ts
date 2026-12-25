// The one place that knows Garmin's Activity API vocabulary (push payloads, field
// names, units). Vitest covers it (src/imports/garminActivity.test.ts);
// garmin-webhook stages what normalizeActivity returns. docs/integrations-garmin.md.

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round = (v: number, dp: number): number => Math.round(v * 10 ** dp) / 10 ** dp;

// Push caps: ~14 h of 1 Hz samples per activity, and a generous batch per push.
export const MAX_SAMPLES = 50_000;
export const MAX_RECORDS = 500;
// Postgres refuses NUL in text and jsonb: one such string would fail the whole push's write, on every redelivery.
// deno-lint-ignore no-control-regex
const clean = (v: unknown): string => String(v).replace(/[\u0000-\u001f\u007f\ud800-\udfff]/g, "");
// A Garmin user id is an opaque token; anything else is skipped rather than sent into a query that would fail.
const garminId = (v: unknown): string => (v != null && /^[A-Za-z0-9_-]{1,128}$/.test(String(v)) ? String(v) : "");

// activityType is an open enum (RUNNING, TRAIL_RUNNING, TREADMILL_RUNNING,
// ULTRA_RUN, WALKING, HIKING, …), so match families rather than a closed list.
export function garminSport(activityType: unknown): "walk" | "run" | null {
  const t = String(activityType ?? "").toUpperCase();
  if (!t) return null;
  if (/WALK|HIKING/.test(t)) return "walk";
  if (/RUN/.test(t)) return "run";
  return null;
}

export const isIndoorType = (activityType: unknown): boolean =>
  /TREADMILL|INDOOR|VIRTUAL/.test(String(activityType ?? "").toUpperCase());

// Brand guidelines require "Garmin [device model]" wherever the data shows.
// deviceName arrives as a slug ("forerunner965"); "Garmin" alone when unknown.
export function deviceLabel(deviceName: unknown): string {
  const s = String(deviceName ?? "").trim();
  if (!s || /^unknown/i.test(s)) return "Garmin";
  const pretty = s
    .replace(/^garmin[\s_-]*/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])(\d)/gi, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, c => c.toUpperCase());
  return pretty ? `Garmin ${pretty}` : "Garmin";
}

// One activity summary or activity-details record → our staged shape, or null
// when it is not an importable run/walk. A details record nests the summary
// under `summary` and adds `samples`; a summary record is flat.
export type GarminWorkout = {
  key: string;
  startTime: number;
  utcOffsetMin: number | null;
  sport: "walk" | "run";
  indoor: boolean;
  manual: boolean;
  device: string;
  distanceM: number | null;
  durationSec: number | null;
  hrAvg: number | null;
  hrMax: number | null;
  elevationGainM: number | null;
  detail: boolean;
  points: [number, number, number, number | null][];
  hr: [number, number][];
};

type Json = Record<string, unknown>;

export function normalizeActivity(input: unknown): GarminWorkout | null {
  if (!input || typeof input !== "object") return null;
  const item = input as Json;
  const s = (item.summary && typeof item.summary === "object" ? item.summary : item) as Json;
  const sport = garminSport(s.activityType);
  if (!sport) return null;
  const rawId = item.activityId ?? s.activityId
    ?? (item.summaryId != null ? String(item.summaryId).replace(/-detail$/, "") : null);
  const key = rawId != null ? clean(rawId) : "";
  if (!key) return null;
  const startSec = num(s.startTimeInSeconds);
  if (!startSec) return null;
  const offsetSec = num(s.startTimeOffsetInSeconds);

  // An oversized series is kept as a summary rather than parsed.
  const samples: unknown[] | null = Array.isArray(item.samples) && item.samples.length <= MAX_SAMPLES ? item.samples : null;
  const points: GarminWorkout["points"] = [];
  const hr: GarminWorkout["hr"] = [];
  for (const raw of samples || []) {
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Json;
    let t = num(p.startTimeInSeconds);
    if (t == null) continue;
    // CALIBRATE: documented as epoch seconds; a small value is read as an offset.
    if (t < 1e9) t += startSec;
    const tMs = Math.round(t * 1000);
    const lat = num(p.latitudeInDegree);
    const lng = num(p.longitudeInDegree);
    if (lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
      const alt = num(p.elevationInMeters);
      points.push([round(lat, 6), round(lng, 6), tMs, alt == null ? null : round(alt, 1)]);
    }
    const bpm = num(p.heartRate);
    if (bpm != null && bpm > 0 && bpm < 255) hr.push([tMs, Math.round(bpm)]);
  }
  points.sort((a, b) => a[2] - b[2]);
  hr.sort((a, b) => a[0] - b[0]);

  return {
    key,
    startTime: startSec * 1000,
    utcOffsetMin: offsetSec == null ? null : Math.round(offsetSec / 60),
    sport,
    indoor: isIndoorType(s.activityType),
    manual: s.manual === true,
    device: deviceLabel(s.deviceName == null ? s.deviceName : clean(s.deviceName)),
    distanceM: num(s.distanceInMeters),
    durationSec: num(s.durationInSeconds),
    hrAvg: num(s.averageHeartRateInBeatsPerMinute),
    hrMax: num(s.maxHeartRateInBeatsPerMinute),
    elevationGainM: num(s.totalElevationGainInMeters),
    detail: samples != null,
    points,
    hr,
  };
}

// Payload keys a push notification can carry, by whether the record has samples.
const ACTIVITY_FEEDS: [string, boolean][] = [["activityDetails", true], ["activities", false], ["manuallyUpdatedActivities", false]];

// Sort one push body into what garmin-webhook acts on. `pings` counts records
// carrying a callbackURL (Ping/Pull mode, Enterprise only) — not handled yet.
export type GarminNotification = {
  workouts: { userId: string; workout: GarminWorkout }[];
  deregistered: string[];
  permissions: { userId: string; permissions: string[] }[];
  skipped: number;
  pings: number;
};

export function readNotification(input: unknown): GarminNotification {
  const out: GarminNotification = { workouts: [], deregistered: [], permissions: [], skipped: 0, pings: 0 };
  if (!input || typeof input !== "object") return out;
  const body = input as Json;
  let seen = 0;
  for (const [feed] of ACTIVITY_FEEDS) {
    const feedList = body[feed];
    const list: Json[] = Array.isArray(feedList) ? feedList : [];
    for (const item of list) {
      if (++seen > MAX_RECORDS) { out.skipped++; continue; }
      const userId = garminId(item?.userId);
      if (!userId) { out.skipped++; continue; }
      if (typeof item.callbackURL === "string") { out.pings++; continue; }
      const workout = normalizeActivity(item);
      if (workout) out.workouts.push({ userId, workout });
      else out.skipped++;
    }
  }
  for (const item of (Array.isArray(body.deregistrations) ? body.deregistrations as Json[] : []).slice(0, MAX_RECORDS)) {
    if (garminId(item?.userId)) out.deregistered.push(garminId(item.userId));
  }
  for (const item of (Array.isArray(body.userPermissionsChange) ? body.userPermissionsChange as Json[] : []).slice(0, MAX_RECORDS)) {
    if (!garminId(item?.userId)) continue;
    const permissions = Array.isArray(item.permissions) ? item.permissions.map(String) : [];
    out.permissions.push({ userId: garminId(item.userId), permissions });
  }
  return out;
}

export const canExportActivities = (permissions: unknown): boolean =>
  Array.isArray(permissions) && permissions.includes("ACTIVITY_EXPORT");
