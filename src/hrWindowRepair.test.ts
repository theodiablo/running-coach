// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const getRoute = vi.fn();
vi.mock("./routes", () => ({ getRoute: (...a: unknown[]) => getRoute(...a) }));

import { applyHrPatches, hrPatchFor, hrRepairDone, markHrRepairDone, repairHrWindows } from "./hrWindowRepair";
import type { Run } from "./types";

const T0 = 1_700_000_000_000;
const beats = (from: number, sec: number, bpm: number) => Array.from({ length: sec }, (_, i) => ({ bpm, t: from + i * 1000 }));
// 800 s standing at 100 bpm, then a 600 s race at 180: the whole stream averages 134.
const route = (lead = 800) => ({
  points: Array.from({ length: 61 }, (_, i) => [43 + i * 0.0003, 2, T0 + i * 10_000, null]) as never,
  stats: { durationSec: 600, hrSamples: [...beats(T0 - lead * 1000, lead, 100), ...beats(T0, 601, 180)] },
});
const run = (extra: Partial<Run> = {}): Run => ({
  id: "r1", date: "2026-07-01", km: 2, durationSec: 600, source: "gps", routeId: "x", hr: 134, hrMax: 183,
  startedAt: new Date(T0 - 800_000).toISOString(), ...extra,
});

beforeEach(() => { localStorage.clear(); getRoute.mockReset(); });

describe("hrPatchFor", () => {
  it("replaces an average taken over the whole recording, keeping a peak hit in the run", () => {
    expect(hrPatchFor(run(), route())).toEqual({ id: "r1", was: 134, wasMax: 183, hr: 180, hrMax: 183 });
  });
  it("replaces a peak hit while standing, never one the runner typed", () => {
    const r = route();
    r.stats.hrSamples[5]!.bpm = 199;
    expect(hrPatchFor(run({ hrMax: 199 }), r)).toMatchObject({ hr: 180, hrMax: 180 });
    expect(hrPatchFor(run({ hrMax: 188 }), r)).toMatchObject({ hr: 180, hrMax: 188 });
  });
  it("leaves a value the runner typed, and a run that is already right", () => {
    expect(hrPatchFor(run({ hr: 150 }), route())).toBeNull();
    expect(hrPatchFor(run({ hr: 180 }), route())).toBeNull();
    expect(hrPatchFor(run({ hr: 180, startedAt: new Date(T0).toISOString() }), route(0))).toBeNull();
  });
});

describe("repairHrWindows", () => {
  it("runs once per user, and again only after a failed read", async () => {
    getRoute.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(route());
    expect(await repairHrWindows([run()])).toEqual({ patches: [], complete: false });
    expect(await repairHrWindows([run()])).toMatchObject({ patches: [{ id: "r1" }], complete: true });
    // Reading is not keeping: only the caller, once its write is accepted, ends the pass.
    expect(hrRepairDone("u")).toBe(false);
    markHrRepairDone("u");
    expect(hrRepairDone("u")).toBe(true);
    expect(hrRepairDone("other")).toBe(false);
  });
  it("never overwrites an average edited while the pass was running", () => {
    const patch = { id: "r1", was: 134, wasMax: 183, hr: 180, hrMax: 181 };
    expect(applyHrPatches([run({ hrMax: 190 })], [patch])[0]).toMatchObject({ hr: 180, hrMax: 190 });
    expect(applyHrPatches([run()], [patch])[0]!.hr).toBe(180);
    expect(applyHrPatches([run({ hr: 171 })], [patch])[0]!.hr).toBe(171);
  });
});
