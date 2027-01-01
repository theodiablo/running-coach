import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPlan, carryProgress } from "./plan";
import { addDays } from "./format";
import { validatePlan } from "./coachValidation";
import type { Plan } from "../types";

// A race added for a day still ahead this week sits before the rebuilt plan's first Monday.
// It used to be dropped without a word: the runner tapped "Add to plan" and nothing showed.

// Tue / Thu / Sun
const DAYS = [{ dayOffset: 1, minutes: 40 }, { dayOffset: 3, minutes: 40 }, { dayOffset: 6, minutes: 70 }];
const MONDAY = "2026-12-14";
const at = (offset: number) => addDays(MONDAY, offset);
const pin = (day: string) => vi.setSystemTime(new Date(day + "T10:00:00"));
const race = (date: string, editionId = "local-5k") => ({ editionId, date, distanceKm: 5, elevation: 0 });
const build = (races: ReturnType<typeof race>[] = [], opts: Record<string, unknown> = {}) =>
  buildPlan(addDays(MONDAY, 7 * 14 + 6), 7200, DAYS, 21.1, 0, { style: "balanced", level: "some", races, ...opts }) as unknown as Plan;
const sessions = (p: Plan) => p.weeks.flatMap(w => w.sessions);
const raceIn = (p: Plan) => sessions(p).find(s => s.editionId === "local-5k");

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe.each([
  ["a Wednesday, race tomorrow", 2, 3],
  ["a Saturday, race on Sunday", 5, 6],
  ["a Sunday, race today", 6, 6],
])("a race this week: %s", (_label, todayOff, raceOff) => {
  // The plan was built the week before, so its current week is lived-in.
  const old = () => { pin(at(-3)); const p = build(); pin(at(todayOff)); return p; };

  it("lands in the current week of the rebuilt plan", () => {
    const before = old();
    const next = carryProgress(before, build([race(at(raceOff))]), "rebuild");
    const s = raceIn(next);
    expect(s).toMatchObject({ type: "RACE", date: at(raceOff), km: 5, done: false });
    const week = next.weeks.find(w => w.sessions.includes(s!))!;
    expect(week.startDate).toBe(at(todayOff - (todayOff % 7)));
    // One session that day, and the days before it untouched.
    expect(week.sessions.filter(x => x.date === at(raceOff))).toHaveLength(1);
    const lived = (p: Plan) => sessions(p).filter(x => x.date < at(todayOff)).map(x => [x.date, x.type, x.km]);
    expect(lived(next)).toEqual(lived(before));
    expect(next.weeks.map(w => w.weekNumber)).toEqual(next.weeks.map((_, i) => i + 1));
    expect(new Set(sessions(next).map(x => x.id)).size).toBe(sessions(next).length);
    const today = at(todayOff);
    expect(validatePlan(next as never, { today }).errors).toEqual(validatePlan(carryProgress(before, build(), "rebuild") as never, { today }).errors);
  });

  it("leaves again when the race is taken off the plan, and survives another rebuild meanwhile", () => {
    const withRace = carryProgress(old(), build([race(at(raceOff))]), "rebuild");
    const again = carryProgress(withRace, build([race(at(raceOff))]), "rebuild");
    expect(sessions(again).filter(s => s.editionId === "local-5k")).toHaveLength(1);
    const without = carryProgress(again, build(), "rebuild");
    expect(raceIn(without)).toBeUndefined();
  });

  it("keeps a session already done on the race's day", () => {
    const before = old();
    const day = sessions(before).find(s => s.date === at(raceOff))!;
    expect(day).toBeDefined();
    const ticked = { ...before, weeks: before.weeks.map(w => ({ ...w, sessions: w.sessions.map(s => s === day ? { ...s, done: true, runId: "r1" } : s) })) };
    const next = carryProgress(ticked, build([race(at(raceOff))]), "rebuild");
    expect(sessions(next).filter(s => s.date === at(raceOff)).map(s => s.type).sort()).toEqual([day.type, "RACE"].sort());
  });
});

describe("a race this week with no current week to join", () => {
  it("gets a part-week of its own on a first plan", () => {
    pin(at(2));
    const p = build([race(at(5))], { startNow: true });
    expect(p.weeks[0]).toMatchObject({ weekNumber: 1, startDate: MONDAY, leadIn: true });
    expect(p.weeks[0]!.sessions.map(s => [s.type, s.date])).toEqual([["RACE", at(5)]]);
    expect(p.weeks[1]).toMatchObject({ weekNumber: 2, startDate: at(7) });
    expect("earlyRaces" in p).toBe(false);
  });

  it("is ignored once its day has passed", () => {
    pin(at(4));
    expect(raceIn(build([race(at(3))]))).toBeUndefined();
  });

  it("leaves no empty week behind when the race comes off a first plan", () => {
    pin(at(2));
    const first = build([race(at(5))]);
    expect(first.weeks[0]!.sessions.map(x => x.type)).toEqual(["RACE"]);
    const without = carryProgress(first, build(), "rebuild");
    expect(without.weeks.every(w => w.sessions.length > 0)).toBe(true);
    expect(without.weeks[0]).toMatchObject({ weekNumber: 1 });
  });

  it("never names the part-week the race week, even with the main race next week", () => {
    pin(at(2));
    const p = buildPlan(at(13), 7200, DAYS, 21.1, 0, { style: "balanced", level: "some", races: [race(at(3))] }) as unknown as Plan;
    expect(p.weeks[0]).toMatchObject({ leadIn: true });
    expect(p.weeks[0]!.phase).not.toBe("RACE");
    expect(p.weeks.filter(w => w.phase === "RACE")).toHaveLength(1);
  });
});

describe("a race this week across later rebuilds", () => {
  const old = () => { pin(at(-3)); const p = build(); pin(at(0)); return p; };
  const mark = (p: Plan, patch: Record<string, unknown>) =>
    ({ ...p, weeks: p.weeks.map(w => ({ ...w, sessions: w.sessions.map(s => s.editionId === "local-5k" ? { ...s, ...patch } : s) })) });

  it("keeps the runner's skip", () => {
    const withRace = carryProgress(old(), build([race(at(5))]), "rebuild");
    pin(at(2));
    const next = carryProgress(mark(withRace, { skipped: true }), build([race(at(5))]), "rebuild");
    expect(sessions(next).filter(s => s.editionId === "local-5k")).toMatchObject([{ date: at(5), skipped: true }]);
  });

  it("follows a race moved to later in the week, after its first day went by", () => {
    const withRace = carryProgress(old(), build([race(at(1))]), "rebuild");
    pin(at(2));
    const next = carryProgress(withRace, build([race(at(5))]), "rebuild");
    expect(sessions(next).filter(s => s.editionId === "local-5k" && s.date >= at(2)).map(s => s.date)).toEqual([at(5)]);
    expect(new Set(sessions(next).map(x => x.id)).size).toBe(sessions(next).length);
    // And once the whole week is history.
    pin(at(8));
    const later = carryProgress(next, build([race(at(5))]), "rebuild");
    expect(sessions(later).filter(s => s.editionId === "local-5k").map(s => s.date)).toEqual([at(1), at(5)]);
    expect(new Set(sessions(later).map(x => x.id)).size).toBe(sessions(later).length);
  });
});
