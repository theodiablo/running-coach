import { describe, expect, it } from "vitest";
import { bucketSeries, delta, isValidRange, presetRange, previousRange, rangeDays, utcDay, type PresetId } from "./periods";

const prev = (id: PresetId, today: string) => previousRange({ id, range: presetRange(id, today) });

describe("presetRange", () => {
  // A Tuesday, a Monday and a Sunday: the week presets turn on the weekday.
  it.each([
    ["2026-12-22", { from: "2026-12-14", to: "2026-12-20" }],
    ["2026-12-21", { from: "2026-12-14", to: "2026-12-20" }],
    ["2026-12-20", { from: "2026-12-07", to: "2026-12-13" }],
  ])("last week before %s is the last full Monday to Sunday", (today, range) => {
    expect(presetRange("lastWeek", today)).toEqual(range);
  });

  it("counts rolling windows with today included", () => {
    expect(presetRange("last7", "2026-12-22")).toEqual({ from: "2026-12-16", to: "2026-12-22" });
    expect(rangeDays(presetRange("last30", "2026-12-22"))).toBe(30);
    expect(rangeDays(presetRange("last90", "2026-03-01"))).toBe(90);
  });

  it("handles month and year edges", () => {
    expect(presetRange("lastMonth", "2027-01-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(presetRange("lastMonth", "2028-03-31")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(presetRange("thisMonth", "2026-12-01")).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(presetRange("thisYear", "2027-01-01")).toEqual({ from: "2027-01-01", to: "2027-01-01" });
    expect(presetRange("lastYear", "2027-06-10")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
});

describe("previousRange", () => {
  it("puts a rolling or custom window right before itself, same length", () => {
    expect(prev("last7", "2026-12-22")).toEqual({ from: "2026-12-09", to: "2026-12-15" });
    expect(previousRange({ id: "custom", range: { from: "2026-12-10", to: "2026-12-10" } })).toEqual({ from: "2026-12-09", to: "2026-12-09" });
    expect(prev("lastWeek", "2026-12-22")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
  });

  it("compares a month with the month before, to the same day when in progress", () => {
    expect(prev("lastMonth", "2026-12-22")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(prev("thisMonth", "2026-12-22")).toEqual({ from: "2026-11-01", to: "2026-11-22" });
    // 31 March has no twin in February.
    expect(prev("thisMonth", "2027-03-31")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(prev("thisMonth", "2027-01-10")).toEqual({ from: "2026-12-01", to: "2026-12-10" });
  });

  it("compares a year with the year before", () => {
    expect(prev("thisYear", "2026-12-22")).toEqual({ from: "2025-01-01", to: "2025-12-22" });
    expect(prev("thisYear", "2028-02-29")).toEqual({ from: "2027-01-01", to: "2027-02-28" });
    expect(prev("lastYear", "2026-12-22")).toEqual({ from: "2024-01-01", to: "2024-12-31" });
  });
});

describe("range helpers", () => {
  it("reads today in UTC, not in the browser's zone", () => {
    expect(utcDay(new Date("2026-12-22T23:30:00-05:00"))).toBe("2026-12-23");
  });

  it("refuses a reversed, malformed or oversized range", () => {
    expect(isValidRange({ from: "2026-12-01", to: "2026-12-22" })).toBe(true);
    expect(isValidRange({ from: "2026-12-22", to: "2026-12-01" })).toBe(false);
    expect(isValidRange({ from: "", to: "2026-12-01" })).toBe(false);
    expect(isValidRange({ from: "2020-01-01", to: "2026-12-01" })).toBe(false);
  });

  it("buckets by day, then week, then month, without losing a count", () => {
    const days = (n: number) => Array.from({ length: n }, (_, i) => ({
      d: utcDay(new Date(Date.UTC(2026, 0, 1 + i))), signups: 1, runs: 2,
    }));
    const total = (n: number) => bucketSeries(days(n)).reduce((s, b) => s + b.runs, 0);
    expect(bucketSeries(days(30))).toHaveLength(30);
    expect(bucketSeries(days(90))[0]!.label).toBe("2025-12-29");
    expect(bucketSeries(days(400)).map((b) => b.label).slice(0, 2)).toEqual(["2026-01", "2026-02"]);
    expect([total(30), total(90), total(400)]).toEqual([60, 180, 800]);
  });

  it("says nothing without a baseline and avoids dividing by zero", () => {
    expect(delta(5, undefined)).toBeNull();
    expect(delta(5, 0)).toEqual({ pct: null, dir: "up" });
    expect(delta(0, 0)).toEqual({ pct: null, dir: "flat" });
    expect(delta(6, 4)).toEqual({ pct: 50, dir: "up" });
    expect(delta(3, 4)).toEqual({ pct: -25, dir: "down" });
  });
});
