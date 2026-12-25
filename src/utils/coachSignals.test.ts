import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildPlan } from "./plan";
import { ymd } from "./format";
import { overdueSessions } from "./overdue";
import { coachSignals, SIGNAL_SAME_KIND_DAYS } from "./coachSignals";
import type { Plan, Run } from "../types";
import type { PlanSessionInput } from "./plan";

const SESSIONS: PlanSessionInput[] = [{ dayOffset: 1, minutes: 40 }, { dayOffset: 3, minutes: 40 }, { dayOffset: 6, minutes: 75 }];
const ANCHORS: [string, string][] = [["monday anchor", "2026-09-14"], ["midweek anchor", "2026-09-16"]];
const addDays = (s: string, n: number) => { const d = new Date(s + "T00:00:00"); d.setDate(d.getDate() + n); return ymd(d); };

describe.each(ANCHORS)("coachSignals (%s)", (_label, anchor) => {
  // Built on the anchor day; "today" is 4 weeks on, a Monday-or-midweek day with real elapsed weeks behind it.
  let plan: Plan; let todayStr: string; let today: Date;
  const run = (date: string, km: number, extra: Partial<Run> = {}) =>
    ({ id: `r-${date}-${km}-${Object.keys(extra).join("")}`, date, type: "EASY", km, durationSec: km * 360, ...extra }) as Run;
  // Every elapsed session handled, so (a) stays silent unless a case unticks some.
  const settle = (p: Plan, keep = 0): Plan => {
    let left = keep;
    return { ...p, weeks: p.weeks.map(w => ({ ...w, sessions: w.sessions.map(s =>
      s.date < todayStr && !s.done ? (left-- > 0 ? s : { ...s, done: true }) : s) })) } as Plan;
  };

  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(anchor + "T10:00:00"));
    plan = buildPlan(addDays(anchor, 16 * 7), 6000, SESSIONS, 21.1, 0, {}) as unknown as Plan;
    todayStr = addDays(anchor, 28); today = new Date(todayStr + "T09:00:00");
    vi.setSystemTime(today);
  });
  afterEach(() => vi.useRealTimers());

  describe("(a) sessions piling up", () => {
    it("fires on three or more open sessions and counts them as the overdue card does", () => {
      const expected = overdueSessions(plan, today).length;
      expect(expected).toBeGreaterThanOrEqual(3);
      expect(coachSignals([], plan, {}, today)).toEqual({ kind: "overdue", count: expected });
    });
    it("stays silent on two", () => {
      expect(coachSignals([], settle(plan, 2), {}, today)).toBeNull();
    });
  });

  describe("(b) a steep ramp in logged running", () => {
    const base = () => [run(addDays(todayStr, -8), 7), run(addDays(todayStr, -10), 6), run(addDays(todayStr, -12), 7)];
    it("fires past the coach's ramp ceiling", () => {
      const runs = [...base(), run(addDays(todayStr, -1), 12), run(addDays(todayStr, -3), 10), run(addDays(todayStr, -5), 8)];
      // 30 km this week against a 20 km reference: 20 * 1.3 + 3 = 29.
      expect(coachSignals(runs, settle(plan), {}, today)).toEqual({ kind: "load", weekKm: 30, refKm: 20 });
    });
    it("stays silent at the ceiling, on a thin base, or when the week holds a race", () => {
      const atCeiling = [...base(), run(addDays(todayStr, -1), 12), run(addDays(todayStr, -3), 10), run(addDays(todayStr, -5), 7)];
      expect(coachSignals(atCeiling, settle(plan), {}, today)).toBeNull();
      const thin = [run(addDays(todayStr, -9), 4), run(addDays(todayStr, -1), 14)];
      expect(coachSignals(thin, settle(plan), {}, today)).toBeNull();
      const raced = [...base(), run(addDays(todayStr, -1), 21, { type: "RACE" }), run(addDays(todayStr, -4), 10)];
      expect(coachSignals(raced, settle(plan), {}, today)).toBeNull();
    });
    it("ignores cross-training volume", () => {
      const runs = [...base(), run(addDays(todayStr, -1), 0, { type: "OTHER", durationSec: 7200 }), run(addDays(todayStr, -2), 5)];
      expect(coachSignals(runs, settle(plan), {}, today)).toBeNull();
    });
  });

  describe("(c) heart rate drifting up at the same easy pace", () => {
    // Weekly volume stays flat so (b) cannot fire alongside.
    const easy = (offset: number, hr: number | undefined, extra: Partial<Run> = {}) =>
      run(addDays(todayStr, -offset), 5, { ...(hr !== undefined && { hr }), durationSec: 5 * 360, ...extra });
    const earlier = () => [30, 36, 43, 50, 57].map(o => easy(o, 140));
    it("fires when recent easy runs sit well above the runner's own earlier ones", () => {
      const runs = [...earlier(), easy(2, 148), easy(9, 147), easy(16, 149)];
      expect(coachSignals(runs, settle(plan), {}, today)).toEqual({ kind: "hr", bpm: 8 });
    });
    it("stays silent on a small rise, too few runs on either side, or runs without hr", () => {
      expect(coachSignals([...earlier(), easy(2, 144), easy(9, 145), easy(16, 144)], settle(plan), {}, today)).toBeNull();
      expect(coachSignals([...earlier(), easy(2, 150), easy(9, 150)], settle(plan), {}, today)).toBeNull();
      expect(coachSignals([...earlier().slice(0, 3), easy(2, 150), easy(9, 150), easy(16, 150)], settle(plan), {}, today)).toBeNull();
      expect(coachSignals([...earlier(), easy(2, undefined), easy(9, undefined), easy(16, undefined)], settle(plan), {}, today)).toBeNull();
    });
    it("compares like with like: slower recent runs are not set against faster baselines", () => {
      const slow = (o: number) => easy(o, 150, { durationSec: 5 * 420 });
      expect(coachSignals([...earlier(), slow(2), slow(9), slow(16)], settle(plan), {}, today)).toBeNull();
    });
  });

  describe("priority, the weekly review and the marker", () => {
    const spikeRuns = () => [run(addDays(todayStr, -8), 7), run(addDays(todayStr, -10), 6), run(addDays(todayStr, -12), 7),
      run(addDays(todayStr, -1), 12), run(addDays(todayStr, -3), 10), run(addDays(todayStr, -5), 8)];
    let spike: Run[];
    beforeEach(() => { spike = spikeRuns(); });
    it("puts open sessions before load, and load before heart rate", () => {
      expect(coachSignals(spike, plan, {}, today)?.kind).toBe("overdue");
      const hr = [30, 36, 43, 50, 57].map(o => run(addDays(todayStr, -o), 5, { hr: 140 }));
      const both = [...hr, ...spike.map(r => ({ ...r, hr: 150 }))];
      expect(coachSignals(both, settle(plan), {}, today)?.kind).toBe("load");
    });
    it("stays quiet while the weekly review owns the week", () => {
      expect(coachSignals([], plan, {}, today, { reviewWeek: true })).toBeNull();
    });
    it("is silent for the rest of the week once answered, whatever the cause", () => {
      const monday = addDays(todayStr, -((today.getDay() + 6) % 7));
      expect(coachSignals(spike, plan, { coachSignalSeen: { kind: "hr", week: monday } }, today)).toBeNull();
    });
    it("does not repeat the same cause for three weeks, but another cause may speak next week", () => {
      const monday = addDays(todayStr, -((today.getDay() + 6) % 7));
      const lastWeek = addDays(monday, -7);
      expect(coachSignals([], plan, { coachSignalSeen: { kind: "overdue", week: lastWeek } }, today)).toBeNull();
      expect(coachSignals(spike, plan, { coachSignalSeen: { kind: "overdue", week: lastWeek } }, today)?.kind).toBe("load");
      const old = addDays(monday, -SIGNAL_SAME_KIND_DAYS);
      expect(coachSignals([], plan, { coachSignalSeen: { kind: "overdue", week: old } }, today)?.kind).toBe("overdue");
    });
    it("needs a plan", () => {
      expect(coachSignals(spike, null, {}, today)).toBeNull();
    });
  });
});
