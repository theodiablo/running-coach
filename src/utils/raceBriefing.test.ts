import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { buildPlan } from "./plan";
import { addDays } from "./format";
import { raceBriefing } from "./raceBriefing";
import type { Participation, Plan, Run, SettingsState } from "../types";

const ANCHORS: [string, string][] = [
  ["monday anchor", "2026-09-14"],
  ["midweek anchor", "2026-09-16"],
];
const sessions = [{ dayOffset: 2, minutes: 45 }, { dayOffset: 4, minutes: 45 }, { dayOffset: 6, minutes: 90 }];
const PRED_RUN = (date: string): Run => ({ id: "p", date, type: "EASY", km: 10, durationSec: 3000 } as Run);

describe.each(ANCHORS)("raceBriefing (%s)", (_label, anchor) => {
  beforeEach(() => { vi.setSystemTime(new Date(anchor + "T09:00:00")); });
  afterAll(() => { vi.useRealTimers(); });

  const raceDate = addDays(anchor, 70);
  const plan = () => buildPlan(raceDate, 6300, sessions, 21.0975, 0) as unknown as Plan;
  const settings = (over: Record<string, unknown> = {}) =>
    ({ raceDate, distanceKm: 21.0975, goalSec: 6300, raceElevation: 0, targetEditionId: "ed-1", ...over }) as unknown as SettingsState;
  const parts: Participation[] = [{ editionId: "ed-1", status: "wishlist", raceDate, distanceKm: 21.0975, label: "City Half" } as unknown as Participation];
  const inWeek = addDays(raceDate, -4);
  const start = (p: Plan) => String(p.weeks[0]!.startDate);
  const runsFor = (p: Plan): Run[] => [
    { id: "a", date: addDays(start(p), 1), type: "EASY", km: 8, durationSec: 2900 },
    { id: "b", date: addDays(start(p), 3), type: "LONG", km: 18, durationSec: 6500 },
    { id: "c", date: addDays(start(p), 4), type: "OTHER", activity: "bike", km: 0, durationSec: 3000 },
    PRED_RUN(addDays(raceDate, -10)),
  ] as Run[];

  it("assembles every section with full data", () => {
    const p = plan();
    const b = raceBriefing({ plan: p, settings: settings(), participations: parts, runs: runsFor(p), today: inWeek })!;
    expect(b.race).toMatchObject({ name: "City Half", date: raceDate, daysToGo: 4, distanceKm: 21.0975, elevation: { known: false, m: 0 } });
    expect(b.goal?.goalSec).toBe(6300);
    expect(b.goal?.relation).not.toBeNull();
    expect(b.pacing).toMatchObject({ targetSec: 6300, projected: false, strategy: "even" });
    expect(b.pacing?.firstCheckpoint?.key).toBe("5k");
    expect(b.remaining!.sessions.every(s => s.date >= inWeek && s.date < raceDate && s.type !== "RACE")).toBe(true);
    expect(b.taper?.pctOfPeak).toBeLessThanOrEqual(100);
    expect(b.built).toMatchObject({ longestKm: 18, runs: 3 });
    expect(b.reminders.length).toBeGreaterThan(0);
  });

  it("is null outside race week, and with no plan", () => {
    const p = plan();
    expect(raceBriefing({ plan: p, settings: settings(), participations: parts, runs: [], today: addDays(raceDate, -20) })).toBeNull();
    expect(raceBriefing({ plan: null, settings: settings(), runs: [], today: inWeek })).toBeNull();
  });

  it("omits the goal and pacing off a goal, uses the prediction when there is one", () => {
    const p = plan();
    const noGoal = raceBriefing({ plan: p, settings: settings({ goalSec: "" }), participations: parts, runs: [], today: inWeek })!;
    expect(noGoal.goal).toBeNull();
    expect(noGoal.prediction).toBeNull();
    expect(noGoal.pacing).toBeNull();
    const withPred = raceBriefing({ plan: p, settings: settings({ goalSec: "" }), participations: parts, runs: [PRED_RUN(addDays(inWeek, -5))], today: inWeek })!;
    expect(withPred.prediction?.predictedSec).toBeGreaterThan(0);
    expect(withPred.pacing?.projected).toBe(true);
  });

  it("says nothing about a gap when there is no prediction", () => {
    const b = raceBriefing({ plan: plan(), settings: settings(), participations: parts, runs: [], today: inWeek })!;
    expect(b.goal).toMatchObject({ goalSec: 6300, predictedSec: null, relation: null });
  });

  it("words goal against prediction as ahead / in line / behind", () => {
    const p = plan();
    const runs = [PRED_RUN(addDays(inWeek, -5))];
    const rel = (goalSec: number) => raceBriefing({ plan: p, settings: settings({ goalSec }), participations: parts, runs, today: inWeek })!.goal!.relation;
    const pred = raceBriefing({ plan: p, settings: settings({ goalSec: "" }), participations: parts, runs, today: inWeek })!.prediction!.predictedSec;
    expect(rel(Math.round(pred * 0.9))).toBe("ahead");
    expect(rel(pred)).toBe("inLine");
    expect(rel(Math.round(pred * 1.1))).toBe("behind");
  });

  it("keeps flat and unknown elevation apart", () => {
    const p = plan();
    const known = raceBriefing({ plan: p, settings: settings({ raceElevation: 300 }), participations: parts, runs: [], today: inWeek })!;
    expect(known.race.elevation).toEqual({ known: true, m: 300 });
    expect(known.pacing?.hilly).toBe(true);
    const viaCatalogue = raceBriefing({ plan: p, settings: settings(), participations: parts, runs: [], today: inWeek, elevationOf: () => 120 })!;
    expect(viaCatalogue.race.elevation).toEqual({ known: true, m: 120 });
  });

  it("omits what you've done with no running logged, ignoring cross-training", () => {
    const p = plan();
    const cross = [{ id: "x", date: addDays(start(p), 2), type: "OTHER", activity: "bike", km: 0, durationSec: 3600 }] as Run[];
    expect(raceBriefing({ plan: p, settings: settings(), participations: parts, runs: [], today: inWeek })!.built).toBeNull();
    expect(raceBriefing({ plan: p, settings: settings(), participations: parts, runs: cross, today: inWeek })!.built).toBeNull();
  });

  it("does not list ticked or skipped sessions as still to come", () => {
    const p = plan();
    const all = raceBriefing({ plan: p, settings: settings(), participations: parts, runs: [], today: inWeek })!.remaining!.sessions;
    expect(all.length).toBeGreaterThan(0);
    const ticked = JSON.parse(JSON.stringify(p)) as Plan;
    for (const w of ticked.weeks) for (const s of w.sessions) if (s.id === all[0]!.id) s.done = true;
    const left = raceBriefing({ plan: ticked, settings: settings(), participations: parts, runs: [], today: inWeek })!.remaining!.sessions;
    expect(left.map(s => s.id)).not.toContain(all[0]!.id);
  });

  it("guards empty race fields", () => {
    expect(raceBriefing({ plan: plan(), settings: settings({ raceDate: "", distanceKm: "" }), runs: [], today: inWeek })).not.toBeUndefined();
  });

  it("has no taper line when the race week plans nothing but the race", () => {
    const dow = (d: string) => new Date(d + "T00:00:00").getDay();
    let thu = addDays(anchor, 70);
    while (dow(thu) !== 4) thu = addDays(thu, 1);
    const p = buildPlan(thu, 6300, [{ dayOffset: 4, minutes: 45 }, { dayOffset: 6, minutes: 90 }], 21.0975, 0) as unknown as Plan;
    const raceWeek = p.weeks.find(w => w.sessions.some(s => s.type === "RACE"))!;
    const nonRaceKm = raceWeek.sessions.filter(s => s.type !== "RACE").reduce((a, s) => a + (Number(s.km) || 0), 0);
    expect(nonRaceKm).toBe(0);
    const tapers = [3, 2, 1, 0].map(n => raceBriefing({ plan: p, settings: settings({ raceDate: thu }), participations: parts, runs: [], today: addDays(thu, -n) }))
      .filter((b): b is NonNullable<typeof b> => b !== null).map(b => b.taper);
    expect(tapers.length).toBeGreaterThan(0);
    for (const t of tapers) expect(t).toBeNull();
  });
});
