import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { comparePeriods, periodStats, presetRanges } from "./periodCompare";
import { ymd } from "./format";
import type { Run } from "../types";

const run = (date: string, km: number, durationSec: number, extra: Partial<Run> = {}): Run =>
  ({ id: date + km, date, type: "EASY", km, durationSec, ...extra } as unknown as Run);

const NOW = new Date("2026-06-10T09:00:00");
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };

describe("periodStats", () => {
  const range = { from: "2026-05-01", to: "2026-05-31" };
  it("includes both boundary days and excludes the days outside", () => {
    const s = periodStats([run("2026-04-30", 5, 1500), run("2026-05-01", 5, 1500), run("2026-05-31", 5, 1500), run("2026-06-01", 5, 1500)], range);
    expect(s.runs).toBe(2);
    expect(s.km).toBe(10);
  });
  it("counts cross-training in time and its own count, never distance or pace", () => {
    const s = periodStats([run("2026-05-02", 10, 3000), run("2026-05-03", 0, 3600, { type: "OTHER" })], range);
    expect(s.km).toBe(10);
    expect(s.runs).toBe(1);
    expect(s.crossRuns).toBe(1);
    expect(s.timeSec).toBe(6600);
    expect(s.paceSecPerKm).toBe(300);
    expect(s.longestKm).toBe(10);
  });
  it("degrades to null with no running distance", () => {
    const s = periodStats([run("2026-05-03", 0, 3600, { type: "OTHER", hr: 120 })], range);
    expect(s.km).toBe(0);
    expect(s.paceSecPerKm).toBeNull();
    expect(s.longestKm).toBeNull();
    expect(s.avgHr).toBeNull();
  });
  it("pace is total time over total distance, not a mean of paces", () => {
    const s = periodStats([run("2026-05-02", 1, 300), run("2026-05-03", 9, 3600)], range);
    expect(s.paceSecPerKm).toBe(390);
  });
  it("needs a few runs with heart rate", () => {
    const two = [run("2026-05-02", 5, 1500, { hr: 140 }), run("2026-05-03", 5, 1500, { hr: 150 })];
    expect(periodStats(two, range).avgHr).toBeNull();
    expect(periodStats([...two, run("2026-05-04", 5, 1500, { hr: 160 })], range).avgHr).toBe(150);
  });
});

describe("comparePeriods", () => {
  const cur = { from: "2026-05-01", to: "2026-05-31" }, prev = { from: "2026-04-01", to: "2026-04-30" };
  it("states absolute and percent change", () => {
    const c = comparePeriods([run("2026-04-10", 10, 3000), run("2026-05-10", 15, 4500)], cur, prev);
    expect(c.changes.km).toEqual({ abs: 5, pct: 50 });
    expect(c.changes.paceSecPerKm).toEqual({ abs: 0, pct: 0 });
    expect(c.previousEmpty).toBe(false);
  });
  it("is null throughout when the earlier period is empty", () => {
    const c = comparePeriods([run("2026-05-10", 15, 4500)], cur, prev);
    expect(c.previousEmpty).toBe(true);
    expect(Object.values(c.changes).every(v => v === null)).toBe(true);
  });
  it("keeps a negative change as a plain number", () => {
    const c = comparePeriods([run("2026-04-10", 20, 6000), run("2026-05-10", 10, 3000)], cur, prev);
    expect(c.changes.km).toEqual({ abs: -10, pct: -50 });
  });
  it("has no percent when the earlier value is zero", () => {
    const c = comparePeriods([run("2026-04-10", 0, 3000, { type: "OTHER" }), run("2026-05-10", 5, 1500)], cur, prev);
    expect(c.changes.km).toEqual({ abs: 5, pct: null });
    expect(c.changes.paceSecPerKm).toBeNull();
  });
});

describe("presetRanges", () => {
  it("4w covers 28 days ending today and the 28 before", () => {
    const { current, previous } = presetRanges("4w", new Date());
    expect(current).toEqual({ from: daysAgo(27), to: daysAgo(0) });
    expect(previous).toEqual({ from: daysAgo(55), to: daysAgo(28) });
  });
  it("12w covers 84 days and the 84 before, with no gap or overlap", () => {
    const { current, previous } = presetRanges("12w", new Date());
    expect(current.from).toBe(daysAgo(83));
    expect(previous).toEqual({ from: daysAgo(167), to: daysAgo(84) });
  });
  it("year over year runs Jan 1 to today against the same dates last year", () => {
    const { current, previous } = presetRanges("yoy", new Date());
    const y = new Date().getFullYear();
    expect(current).toEqual({ from: `${y}-01-01`, to: ymd(new Date()) });
    expect(previous).toEqual({ from: `${y - 1}-01-01`, to: `${y - 1}-06-10` });
  });
  it("clamps Feb 29 to Feb 28 last year, and keeps a leap day in the span", () => {
    vi.setSystemTime(new Date("2028-02-29T09:00:00"));
    const { previous } = presetRanges("yoy", new Date());
    expect(previous).toEqual({ from: "2027-01-01", to: "2027-02-28" });
    vi.setSystemTime(new Date("2028-03-01T09:00:00"));
    expect(presetRanges("yoy", new Date()).previous.to).toBe("2027-03-01");
    vi.setSystemTime(new Date("2029-03-01T09:00:00"));
    expect(presetRanges("yoy", new Date()).previous).toEqual({ from: "2028-01-01", to: "2028-03-01" });
  });
});
