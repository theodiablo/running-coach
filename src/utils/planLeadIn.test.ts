import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPlan, carryProgress } from "./plan";
import { buildOpenPlan } from "./openPlan";
import { breaksRamp } from "./horizon";
import { addDays, ymd } from "./format";
import { STYLE_IDS } from "./planStyles";
import { validatePlan, steepStart } from "./coachValidation";
import type { Plan } from "../types";

// Tue / Thu / Sun
const DAYS = [{ dayOffset: 1, minutes: 40 }, { dayOffset: 3, minutes: 40 }, { dayOffset: 6, minutes: 70 }];
const MONDAY = "2026-12-14";
const at = (offset: number) => addDays(MONDAY, offset);
const pin = (day: string) => vi.setSystemTime(new Date(day + "T10:00:00"));
const build = (opts: Record<string, unknown> = {}) =>
  buildPlan(addDays(MONDAY, 7 * 14 + 6), 7200, DAYS, 21.1, 0, { style: "balanced", level: "some", startNow: true, ...opts });
const dates = (p: { weeks: { sessions: { date: string }[] }[] }) => p.weeks[0]!.sessions.map(s => s.date);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("a first plan starts this week", () => {
  it("opens on today's session when today is a training day", () => {
    pin(at(1));
    const p = build();
    expect(p.weeks[0]).toMatchObject({ weekNumber: 1, startDate: MONDAY, leadIn: true });
    expect(dates(p)).toEqual([at(1), at(3), at(6)]);
    expect(p.weeks[1]).toMatchObject({ weekNumber: 2, startDate: at(7) });
  });

  it("keeps only the days still ahead", () => {
    pin(at(4));
    expect(dates(build())).toEqual([at(6)]);
  });

  it("copies week 1's sessions, so the part-week is no harder than the first full one", () => {
    pin(at(2));
    const p = build(), plain = build({ startNow: false });
    expect(p.weeks[0]!.sessions.map(s => [s.type, s.km])).toEqual(plain.weeks[0]!.sessions.slice(1).map(s => [s.type, s.km]));
    expect(p.weeks.slice(1).map(w => w.sessions.map(s => [s.date, s.type, s.km])))
      .toEqual(plain.weeks.map(w => w.sessions.map(s => [s.date, s.type, s.km])));
  });

  it("adds nothing on a Monday, or when no training day is left", () => {
    pin(MONDAY);
    expect(build()!.weeks[0]!.leadIn).toBeUndefined();
    pin(at(5));
    const p = buildPlan(addDays(MONDAY, 7 * 14 + 6), 7200, [{ dayOffset: 1, minutes: 40 }, { dayOffset: 3, minutes: 60 }], 21.1, 0,
      { style: "balanced", startNow: true });
    expect(p.weeks[0]!.leadIn).toBeUndefined();
    expect(p.weeks[0]!.startDate).toBe(at(7));
  });

  it("leaves a rest day after a run logged today or yesterday", () => {
    pin(at(1));
    expect(dates(build({ recentRuns: [{ date: at(1), km: 5 }] }))).toEqual([at(3), at(6)]);
    expect(dates(build({ recentRuns: [{ date: at(0), km: 5 }] }))).toEqual([at(3), at(6)]);
    pin(at(3));
    expect(dates(build({ recentRuns: [{ date: at(2), km: 5 }] }))).toEqual([at(6)]);
    expect(dates(build({ recentRuns: [{ date: at(1), km: 5 }] }))).toEqual([at(3), at(6)]);
  });

  it("does not count a cross-training entry as a run", () => {
    pin(at(1));
    expect(dates(build({ recentRuns: [{ date: at(0), km: 0, type: "OTHER" }] }))).toEqual([at(1), at(3), at(6)]);
  });

  it("brings no training forward when a race is already entered for this week: the part-week holds the race alone", () => {
    pin(at(1));
    const p = build({ races: [{ editionId: "e1", date: at(5), distanceKm: 10 }] });
    expect(p.weeks[0]!.sessions.map(s => [s.type, s.date])).toEqual([["RACE", at(5)]]);
  });

  it("never brings a steep first long run forward", () => {
    pin(at(1));
    const close = (startNow: boolean) => buildPlan(at(7 * 5 + 6), 7200, [...DAYS.slice(0, 2), { dayOffset: 6, minutes: 90 }], 21.1, 0,
      { style: "balanced", level: "none", startNow });
    expect(close(false)!.weeks[0]!.phase).toBe("BASE");
    expect(steepStart(close(false), at(1))).toBe(true);
    expect(close(true).weeks.map(w => w.sessions.map(s => [s.date, s.km]))).toEqual(close(false).weeks.map(w => w.sessions.map(s => [s.date, s.km])));
  });

  it("holds an edited part-week long run to the steep-start line", () => {
    pin(at(1));
    const p = build({ level: "none" }) as unknown as Plan;
    expect(breaksRamp(p, at(1))).toBe(false);
    const long = p.weeks[0]!.sessions.find(s => s.type === "LONG")!;
    long.km = 30;
    expect(breaksRamp(p, at(1))).toBe(true);
  });

  it("is off unless asked for", () => {
    pin(at(1));
    expect(build({ startNow: false })!.weeks[0]!.startDate).toBe(at(7));
  });

  it("opens a block plan the same way", () => {
    pin(at(1));
    const p = buildOpenPlan({ planSessions: DAYS, planStyle: "balanced", trainingLevel: "some" },
      { kind: "block", target: "further", distanceKm: 5 }, { runs: [], startNow: true });
    expect(p.weeks[0]).toMatchObject({ startDate: MONDAY, leadIn: true });
    expect(p.goal?.startDate).toBe(at(7));
  });

  describe.each(STYLE_IDS.map(s => [s]))("style %s", style => {
    it.each([1, 3, 6])("validates clean and unflagged from weekday offset %i", off => {
      pin(at(off));
      const p = build({ style });
      const plain = build({ style, startNow: false });
      const ids = p.weeks.flatMap(w => w.sessions.map(s => s.id));
      expect(new Set(ids).size).toBe(ids.length);
      const today = ymd(new Date());
      expect(validatePlan(p, { today }).errors).toEqual(validatePlan(plain, { today }).errors);
      expect(breaksRamp(p as unknown as Plan, today)).toBe(breaksRamp(plain as unknown as Plan, today));
    });
  });

  it("survives a rebuild later in the same week as history", () => {
    pin(at(1));
    const first = build() as unknown as Plan;
    first.weeks[0]!.sessions[0]!.done = true;
    pin(at(2));
    const next = carryProgress(first, build({ startNow: false }) as unknown as Plan, "rebuild");
    expect(next.weeks[0]).toMatchObject({ startDate: MONDAY, leadIn: true });
    expect(next.weeks[0]!.sessions[0]).toMatchObject({ id: "past-w1d1", done: true });
    expect(validatePlan(next, { today: at(2) }).errors).toEqual([]);
  });
});
