import { describe, it, expect } from "vitest";
import type { Run } from "../types";
import { allTimeStats, periodTotals, yearStats } from "./yearStats";

const run = (date: string, km: number, over: Partial<Run> = {}): Run =>
  ({ id: date + km, date, type: "EASY", km, durationSec: km * 360, ...over } as unknown as Run);

describe("yearStats", () => {
  it("bounds a year by its first and last day", () => {
    const runs = [run("2025-12-31", 5), run("2026-01-01", 6), run("2026-12-31", 7), run("2027-01-01", 8)];
    const s = yearStats(runs, 2026, "2026-12-31");
    expect([s.km, s.runs]).toEqual([13, 2]);
  });

  it("stops at today inside the current year", () => {
    const runs = [run("2026-03-01", 5), run("2026-06-01", 6)];
    expect(yearStats(runs, 2026, "2026-04-01").km).toBe(5);
  });

  it("counts a week straddling 1 Jan once in each year it has an entry in", () => {
    // Mon 29 Dec 2025 week: Wed 31 Dec and Thu 1 Jan.
    const runs = [run("2025-12-31", 5), run("2026-01-01", 5)];
    expect(yearStats(runs, 2025, "2026-06-01").activeWeeks).toBe(1);
    expect(yearStats(runs, 2026, "2026-06-01").activeWeeks).toBe(1);
    expect(allTimeStats(runs).activeWeeks).toBe(1);
  });

  it("keeps cross-training out of distance, climb, runs and longest, but in time and weeks", () => {
    const runs = [
      run("2026-02-02", 10, { elevation: 100 }),
      run("2026-02-10", 0, { type: "OTHER", durationSec: 3600, elevation: 900 }),
    ];
    const s = yearStats(runs, 2026, "2026-12-31");
    expect(s).toMatchObject({ km: 10, runs: 1, crossSessions: 1, elevation: 100, activeWeeks: 2, longest: { km: 10, date: "2026-02-02" } });
    expect(s.timeSec).toBe(3600 + 3600);
  });

  it("counts walks as runs", () => {
    expect(yearStats([run("2026-02-02", 3, { type: "WALK" })], 2026, "2026-12-31").runs).toBe(1);
  });

  it("returns an empty shape for an empty log", () => {
    expect(allTimeStats([])).toEqual({ km: 0, runs: 0, crossSessions: 0, timeSec: 0, elevation: null, activeWeeks: 0, longest: null });
  });

  it("takes the earliest of equally long runs as the longest", () => {
    const runs = [run("2026-05-01", 12), run("2026-03-01", 12), run("2026-04-01", 9)];
    expect(yearStats(runs, 2026, "2026-12-31").longest).toEqual({ km: 12, date: "2026-03-01" });
  });
});

describe("elevation", () => {
  const all = { from: "2026-01-01", to: "2026-12-31" };
  it("is null when nothing carries a climb", () => {
    expect(periodTotals([run("2026-02-02", 10), run("2026-02-03", 10, { elevation: 0 })], all).elevation).toBeNull();
  });
  it("is the total when most of the distance carries one", () => {
    const runs = [run("2026-02-02", 10, { elevation: 120 }), run("2026-02-03", 10, { elevation: 80 }), run("2026-02-04", 5)];
    expect(periodTotals(runs, all).elevation).toBe(200);
  });
  it("is null when less than half the km vouches for it", () => {
    const runs = [run("2026-02-02", 4, { elevation: 300 }), run("2026-02-03", 10), run("2026-02-04", 10)];
    expect(periodTotals(runs, all).elevation).toBeNull();
  });
  it("accepts exactly half", () => {
    expect(periodTotals([run("2026-02-02", 5, { elevation: 40 }), run("2026-02-03", 5)], all).elevation).toBe(40);
  });
});
