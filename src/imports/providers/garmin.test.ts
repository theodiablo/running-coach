import { beforeEach, describe, it, expect, vi } from "vitest";
import {
  readNotification, normalizeActivity, garminSport, deviceLabel, canExportActivities, MAX_SAMPLES, MAX_RECORDS,
  // @ts-expect-error — plain ESM module shared with the garmin-webhook edge function.
} from "../../../supabase/functions/_shared/garmin/activity.mjs";

const { invokeMock, specs } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  specs: [] as { provider: string; clientId?: string; authUrl?: string; scope?: string; pkce?: boolean }[],
}));
vi.mock("../cloudOauth", () => ({
  makeCloudOauth: (spec: { provider: string; clientId?: string; authUrl?: string; scope?: string; pkce?: boolean }) => {
    specs.push(spec);
    return {
      enabled: true,
      connect: vi.fn(),
      completeAuth: vi.fn(),
      invoke: (body: Record<string, unknown>) => invokeMock(body),
      expectedStates: (nonce: string) => [nonce],
    };
  },
}));

import { garminWorkoutToRun, garminProvider, commitGarminScan, garminBackfillPending, type GarminWorkout } from "./garmin";
import type { Run } from "../../types";

// 2026-03-01T07:00:00Z, a Paris runner (UTC+1).
const START = 1772348400;
const summary = {
  activityId: 9001,
  activityType: "RUNNING",
  startTimeInSeconds: START,
  startTimeOffsetInSeconds: 3600,
  durationInSeconds: 1500,
  distanceInMeters: 5012.4,
  averageHeartRateInBeatsPerMinute: 148,
  maxHeartRateInBeatsPerMinute: 171,
  totalElevationGainInMeters: 42,
  deviceName: "forerunner965",
};
// ~111 m per 0.001° of latitude: a straight 1.1 km north at one sample a minute.
const samples = Array.from({ length: 11 }, (_, i) => ({
  startTimeInSeconds: START + i * 60,
  latitudeInDegree: 48.85 + i * 0.001,
  longitudeInDegree: 2.35,
  elevationInMeters: 35 + i,
  heartRate: 140 + i,
}));
const detailRecord = { userId: "g-user", summaryId: "9001-detail", activityId: 9001, summary, samples };

describe("garmin activity vocabulary", () => {
  it("sorts activity families into run, walk or nothing", () => {
    expect(garminSport("TRAIL_RUNNING")).toBe("run");
    expect(garminSport("TREADMILL_RUNNING")).toBe("run");
    expect(garminSport("ULTRA_RUN")).toBe("run");
    expect(garminSport("HIKING")).toBe("walk");
    expect(garminSport("SPEED_WALKING")).toBe("walk");
    expect(garminSport("ROAD_BIKING")).toBeNull();
    expect(garminSport(undefined)).toBeNull();
  });

  it("labels the device the way the brand guidelines require", () => {
    expect(deviceLabel("forerunner965")).toBe("Garmin Forerunner 965");
    expect(deviceLabel("Garmin fenix 7")).toBe("Garmin Fenix 7");
    expect(deviceLabel("unknown")).toBe("Garmin");
    expect(deviceLabel(null)).toBe("Garmin");
  });

  it("normalizes a details record: summary fields, compact trace and HR series", () => {
    const w = normalizeActivity(detailRecord)!;
    expect(w).toMatchObject({
      key: "9001", startTime: START * 1000, utcOffsetMin: 60, sport: "run", indoor: false,
      device: "Garmin Forerunner 965", distanceM: 5012.4, durationSec: 1500, hrAvg: 148, hrMax: 171,
      elevationGainM: 42, detail: true,
    });
    expect(w.points).toHaveLength(11);
    expect(w.points[0]).toEqual([48.85, 2.35, START * 1000, 35]);
    expect(w.hr[10]).toEqual([(START + 600) * 1000, 150]);
  });

  it("drops samples without a fix from the trace but keeps their heart rate", () => {
    const w = normalizeActivity({ ...detailRecord, samples: [{ startTimeInSeconds: START, heartRate: 120 }, { startTimeInSeconds: START + 1, latitudeInDegree: 0, longitudeInDegree: 0 }] })!;
    expect(w.points).toEqual([]);
    expect(w.hr).toEqual([[START * 1000, 120]]);
  });

  it("keeps an oversized sample series as a summary instead of parsing it", () => {
    const huge = Array.from({ length: MAX_SAMPLES + 1 }, (_, i) => ({ startTimeInSeconds: START + i, heartRate: 140 }));
    const w = normalizeActivity({ ...detailRecord, samples: huge })!;
    expect(w).toMatchObject({ key: "9001", detail: false, distanceM: 5012.4 });
    expect(w.points).toEqual([]);
  });

  it("caps how many records one push is read for", () => {
    const flat = { userId: "g-user", summaryId: "9001", ...summary };
    const note = readNotification({ activities: Array.from({ length: MAX_RECORDS + 3 }, () => flat) });
    expect(note.workouts).toHaveLength(MAX_RECORDS);
    expect(note.skipped).toBe(3);
  });

  it("strips control characters Postgres would refuse from the key and device name", () => {
    const w = normalizeActivity({ ...summary, activityId: "90\u000001", deviceName: "forerunner\u0000965" })!;
    expect(w.key).toBe("9001");
    expect(w.device).toBe("Garmin Forerunner 965");
  });

  it("skips user ids that aren't an opaque token, and lone surrogates in stored strings", () => {
    const note = readNotification({
      activities: [{ ...summary, userId: 'g"x' }, { ...summary, userId: "g-ok", deviceName: "fenix\ud800" }],
      deregistrations: [{ userId: "a\u0000b" }],
      userPermissionsChange: [{ userId: "", permissions: [] }],
    });
    expect(note.workouts.map((w: { userId: string }) => w.userId)).toEqual(["g-ok"]);
    expect(note.workouts[0].workout.device).toBe("Garmin Fenix");
    expect(note.skipped).toBe(1);
    expect(note.deregistered).toEqual([]);
    expect(note.permissions).toEqual([]);
  });

  it("caps deregistrations and permission changes per push too", () => {
    const many = Array.from({ length: MAX_RECORDS + 5 }, (_, i) => ({ userId: `g-${i}`, permissions: [] }));
    const note = readNotification({ deregistrations: many, userPermissionsChange: many });
    expect(note.deregistered).toHaveLength(MAX_RECORDS);
    expect(note.permissions).toHaveLength(MAX_RECORDS);
  });

  it("reads a flat summary record as summary-only", () => {
    const w = normalizeActivity({ userId: "g-user", summaryId: "9001", ...summary })!;
    expect(w.detail).toBe(false);
    expect(w.key).toBe("9001");
  });

  it("sorts a push body into workouts, deregistrations and permission changes", () => {
    const note = readNotification({
      activityDetails: [detailRecord, { ...detailRecord, summary: { ...summary, activityType: "CYCLING" } }],
      activities: [{ userId: "g-user", callbackURL: "https://apis.garmin.com/x" }],
      deregistrations: [{ userId: "g-gone" }],
      userPermissionsChange: [{ userId: "g-user", permissions: ["WORKOUT_IMPORT"] }],
    });
    expect(note.workouts).toHaveLength(1);
    expect(note.workouts[0].userId).toBe("g-user");
    expect(note.skipped).toBe(1);
    expect(note.pings).toBe(1);
    expect(note.deregistered).toEqual(["g-gone"]);
    expect(canExportActivities(note.permissions[0].permissions)).toBe(false);
    expect(readNotification(null).workouts).toEqual([]);
  });
});

describe("garmin oauth spec", () => {
  it("uses Garmin's PKCE consent page and the garmin-import function", () => {
    const spec = specs.find(s => s.provider === "garmin")!;
    expect(spec.authUrl).toBe("https://connect.garmin.com/oauth2Confirm");
    expect(spec.pkce).toBe(true);
    expect(spec.scope).toBe("");
    expect(garminProvider.kind).toBe("cloud");
  });
});

describe("garminWorkoutToRun", () => {
  it("maps a detailed run: trace distance, watch timer/HR/climb, device attribution", () => {
    const run = garminWorkoutToRun(normalizeActivity(detailRecord) as GarminWorkout)!;
    expect(run.km).toBeGreaterThan(1.05);
    expect(run.km).toBeLessThan(1.15);
    expect(run).toMatchObject({
      date: "2026-03-01", type: "EASY", source: "watch", durationSec: 1500, hr: 148, hrMax: 171,
      elevation: 42, extId: "garmin:9001", device: "Garmin Forerunner 965",
      notes: "Imported from Garmin Forerunner 965", startedAt: new Date(START * 1000).toISOString(),
    });
    expect(run.points).toHaveLength(11);
    expect(run.hrSamples).toHaveLength(11);
  });

  it("uses the watch's clock for the calendar date", () => {
    const lateStart = Date.UTC(2026, 2, 1, 23, 30) / 1000;
    const run = garminWorkoutToRun(normalizeActivity({ ...summary, startTimeInSeconds: lateStart }) as GarminWorkout)!;
    expect(run.date).toBe("2026-03-02");
  });

  it("falls back to the summary for a treadmill run with no trace", () => {
    const run = garminWorkoutToRun(normalizeActivity({ ...summary, activityType: "TREADMILL_RUNNING" }) as GarminWorkout)!;
    expect(run).toMatchObject({ km: 5.01, durationSec: 1500, hr: 148, elevation: 42 });
    expect(run.points).toBeUndefined();
  });

  it("keeps the trace's own climb when the watch reports 0 over a trace", () => {
    const run = garminWorkoutToRun(normalizeActivity({ ...detailRecord, summary: { ...summary, totalElevationGainInMeters: 0 } }) as GarminWorkout)!;
    expect(run.elevation).toBeGreaterThan(0);
  });

  it("credits a run typed into Garmin Connect to Garmin Connect, not a device", () => {
    const run = garminWorkoutToRun(normalizeActivity({ ...summary, manual: true }) as GarminWorkout)!;
    expect(run.device).toBe("Garmin Connect");
    expect(run.notes).toBe("Imported from Garmin Connect");
  });

  it("maps walks and refuses a record with no distance", () => {
    expect(garminWorkoutToRun(normalizeActivity({ ...summary, activityType: "WALKING" }) as GarminWorkout)!.type).toBe("WALK");
    expect(garminWorkoutToRun(normalizeActivity({ ...summary, distanceInMeters: 0 }) as GarminWorkout)).toBeNull();
  });
});

describe("garmin scan", () => {
  const w = (key: string, extra: Partial<GarminWorkout> = {}): GarminWorkout =>
    ({ ...(normalizeActivity({ ...summary, activityId: key }) as GarminWorkout), ...extra });

  beforeEach(async () => {
    invokeMock.mockReset();
    await commitGarminScan();
    invokeMock.mockReset();
  });

  it("defers the ack until the runs are saved", async () => {
    invokeMock.mockResolvedValueOnce({ connected: true, workouts: [w("a"), w("b")], next: "b", hasMore: false });
    const out = await garminProvider.scan!([]);
    expect(out.map(r => r.extId)).toEqual(["garmin:a", "garmin:b"]);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    invokeMock.mockResolvedValueOnce({ ok: true });
    await commitGarminScan();
    expect(invokeMock).toHaveBeenLastCalledWith({ action: "ack", stagedKeys: ["a", "b"] });
  });

  it("pages with the keyset cursor and sends already-imported keys", async () => {
    invokeMock
      .mockResolvedValueOnce({ connected: true, workouts: [w("a")], next: "a", hasMore: true })
      .mockResolvedValueOnce({ connected: true, workouts: [w("b")], next: "b", hasMore: false });
    const runs = [{ date: "2026-01-01", km: 5, extId: "garmin:old" }] as Run[];
    await garminProvider.scan!(runs);
    expect(invokeMock.mock.calls[0]![0]).toEqual({ action: "sync", knownKeys: ["old"], after: "" });
    expect(invokeMock.mock.calls[1]![0]).toMatchObject({ action: "sync", after: "a" });
  });

  it("acks straight away when nothing needs confirming", async () => {
    invokeMock
      .mockResolvedValueOnce({ connected: true, workouts: [w("z", { distanceM: 0 })], next: "z", hasMore: false })
      .mockResolvedValueOnce({ ok: true });
    expect(await garminProvider.scan!([])).toEqual([]);
    expect(invokeMock).toHaveBeenLastCalledWith({ action: "ack", stagedKeys: ["z"] });
  });

  it("keeps a page staged when no record is recognisable (schema tripwire)", async () => {
    const bad = ["x", "y", "z"].map(k => w(k, { distanceM: null, durationSec: null, points: [] }));
    invokeMock.mockResolvedValueOnce({ connected: true, workouts: bad, next: "z", hasMore: false });
    expect(await garminProvider.scan!([])).toEqual([]);
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("acks a page of zero-distance starts rather than stalling the scan on it", async () => {
    const starts = ["x", "y", "z"].map(k => w(k, { distanceM: 0 }));
    invokeMock
      .mockResolvedValueOnce({ connected: true, workouts: starts, next: "z", hasMore: true })
      .mockResolvedValueOnce({ connected: true, workouts: [w("zz")], next: "zz", hasMore: false });
    expect((await garminProvider.scan!([])).map(r => r.extId)).toEqual(["garmin:zz"]);
    invokeMock.mockResolvedValueOnce({ ok: true });
    await commitGarminScan();
    expect(invokeMock).toHaveBeenLastCalledWith({ action: "ack", stagedKeys: ["x", "y", "z", "zz"] });
  });

  it("flags a capped backfill only when no import awaits confirmation", async () => {
    invokeMock.mockImplementation(async (b: { action: string; after?: string }) =>
      b.action === "sync" ? { connected: true, workouts: [w("q" + b.after, { distanceM: 0 }), w("r" + b.after)], next: "n" + (b.after || ""), hasMore: true } : { ok: true });
    await garminProvider.scan!([]);
    expect(garminBackfillPending()).toBe(false);
  });

  it("imports nothing when the edge function is unconfigured", async () => {
    invokeMock.mockResolvedValueOnce({ skipped: "garmin not configured", connected: false });
    expect(await garminProvider.scan!([])).toEqual([]);
  });
});
