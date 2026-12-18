import { describe, it, expect } from "vitest";
import { yearInReview, yearsWithRuns } from "./yearInReview";
import type { Run } from "../types";

const run = (id: string, date: string, km: number, durationSec: number, extra: Partial<Run> = {}): Run =>
  ({ id, date, type: "EASY", km, durationSec, ...extra } as unknown as Run);

describe("yearsWithRuns", () => {
  it("lists distinct years, newest first", () => {
    expect(yearsWithRuns([run("a", "2024-05-01", 5, 1500), run("b", "2026-01-01", 5, 1500), run("c", "2024-06-01", 5, 1500)])).toEqual([2026, 2024]);
  });
});

describe("yearInReview", () => {
  const runs = [
    run("a", "2025-12-31", 20, 6000),
    run("b", "2026-01-05", 5, 1500, { elevation: 30 }),
    run("c", "2026-01-06", 10, 3300, { elevation: 70 }),
    run("d", "2026-03-02", 8, 2700),
    run("e", "2026-03-04", 0, 3600, { type: "OTHER", activity: "bike" } as Partial<Run>),
  ];

  it("totals the year and counts cross-training toward time only", () => {
    const s = yearInReview(runs, 2026);
    expect(s.runs).toBe(3);
    expect(s.crossRuns).toBe(1);
    expect(s.km).toBe(23);
    expect(s.timeSec).toBe(1500 + 3300 + 2700 + 3600);
    expect(s.elevation).toBe(100);
    expect(s.longestKm).toBe(10);
  });

  it("busiest month is by running distance, active weeks are distinct Mon-Sun weeks", () => {
    const s = yearInReview(runs, 2026);
    expect(s.busiestMonth).toBe(1);
    expect(s.activeWeeks).toBe(2);
  });

  it("counts PBs set in the year, not first times", () => {
    const log = [run("a", "2025-02-01", 5, 1600), run("b", "2026-02-01", 5, 1500), run("c", "2026-06-01", 5, 1400), run("d", "2026-07-01", 10, 3000)];
    const s = yearInReview(log, 2026);
    expect(s.pbs.map(p => p.key)).toEqual(["5k", "5k"]);
    expect(yearInReview(log, 2025).pbs).toEqual([]);
  });

  it("a year with no runs is zeros and nulls", () => {
    const s = yearInReview(runs, 2020);
    expect(s).toMatchObject({ runs: 0, km: 0, longestKm: null, busiestMonth: null, activeWeeks: 0, pbs: [] });
  });
});
