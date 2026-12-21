import { describe, it, expect } from "vitest";
import { goalProjection, raceClock, PROJECTION_MIN_RUNS } from "./goalProjection";
import { addDays } from "./format";
import type { Run, SettingsState } from "../types";

const today = "2026-03-10";
const day = (offset: number) => addDays(today, offset);
// A half marathon in six weeks with a 2:00 goal.
const settings = { raceDate: day(42), distanceKm: 21.1, goalSec: 7200, raceElevation: 0 } as unknown as SettingsState;
const run = (offset: number, km: number, paceSec: number, extra: Partial<Run> = {}) =>
  ({ id: "r" + offset, date: day(offset), type: "EASY", km, durationSec: Math.round(km * paceSec), ...extra }) as Run;
// Four timed runs in the last four weeks at the given pace, the newest a week old.
const block = (paceSec: number) => [run(-7, 10, paceSec), run(-12, 8, paceSec + 10), run(-17, 8, paceSec + 10), run(-22, 6, paceSec + 15)];
const project = (runs: Run[], s = settings) => goalProjection({ runs, settings: s, today });

describe("goalProjection", () => {
  it("puts the estimate beside the goal", () => {
    const got = project(block(330))!;
    expect(got.goalSec).toBe(7200);
    // 10 km in 55:00 projects to just over two hours for a half.
    expect(got.estSec).toBeGreaterThan(7200);
    expect(got.estSec).toBeLessThan(7800);
    expect(got.over).toBe(true);
  });

  it("says the goal is covered when the estimate is under it", () => {
    expect(project(block(300))!.over).toBe(false);
  });

  it("measures what the last four weeks gained", () => {
    const older = [run(-30, 10, 360), run(-35, 8, 365), run(-40, 8, 365), run(-45, 6, 370)];
    const got = project([...block(330), ...older])!;
    expect(got.gainedSec).toBeGreaterThan(60);
    expect(got.gainedSec).toBeLessThan(900);
    // Nothing older to compare with: no gain is claimed.
    expect(project(block(330))!.gainedSec).toBe(0);
  });

  it("never reports a loss as a gain", () => {
    const faster = [run(-30, 10, 330), run(-35, 8, 335), run(-40, 8, 335), run(-45, 6, 340)];
    expect(project([...block(360), ...faster])!.gainedSec).toBe(0);
  });

  it("claims no gain against a month that had too little to judge", () => {
    // One slow jog before a break is not a baseline.
    expect(project([...block(330), run(-40, 3, 480)])!.gainedSec).toBe(0);
  });

  it("needs four timed runs of 3 km in four weeks", () => {
    expect(block(330)).toHaveLength(PROJECTION_MIN_RUNS);
    expect(project(block(330).slice(1))).toBeNull();
    expect(project([...block(330).slice(1), run(-3, 2, 330)])).toBeNull();
    expect(project([...block(330).slice(1), run(-3, 20, 120, { type: "OTHER" })])).toBeNull();
  });

  it("needs a run in the last two weeks", () => {
    expect(project([run(-15, 10, 330), run(-18, 8, 340), run(-21, 8, 340), run(-24, 6, 345)])).toBeNull();
  });

  it("needs a goal time and a race ahead", () => {
    expect(project(block(330), { ...settings, goalSec: "" } as unknown as SettingsState)).toBeNull();
    expect(project(block(330), { ...settings, raceDate: "" } as unknown as SettingsState)).toBeNull();
    expect(project(block(330), { ...settings, raceDate: day(-1) } as unknown as SettingsState)).toBeNull();
  });
});

describe("raceClock", () => {
  it("reads as a runner says it", () => {
    expect(raceClock(7200)).toBe("2:00");
    expect(raceClock(8069)).toBe("2:14");
    expect(raceClock(3599.6)).toBe("1:00");
    expect(raceClock(1500)).toBe("25:00");
  });
});
