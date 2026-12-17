import { describe, it, expect } from "vitest";
import { breaksRamp, liveHorizon, seenHorizon, withMoreDays, type HorizonCheck } from "./horizon";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import { addDays } from "../../supabase/functions/_shared/coach/weeks.mjs";
import { carryProgress } from "./plan";
import type { Plan } from "../types";

describe("withMoreDays", () => {
  it("adds the days furthest from the ones already picked, up to three", () => {
    expect(withMoreDays([{ dayOffset: 6, minutes: 90 }], 21.1).map(s => s.dayOffset)).toEqual([2, 4, 6]);
    expect(withMoreDays([{ dayOffset: 2, minutes: 45 }, { dayOffset: 6, minutes: 90 }], 21.1).map(s => s.dayOffset)).toEqual([2, 4, 6]);
  });

  // buildPlan puts the long run on the longest day, so a new day must stay shorter.
  it("keeps the long run on the day the runner chose", () => {
    const out = withMoreDays([{ dayOffset: 6, minutes: 30 }], 42.2);
    const longest = Math.max(...out.map(s => s.minutes));
    expect(out.filter(s => s.minutes === longest).map(s => s.dayOffset)).toEqual([6]);
  });

  it("leaves three or more days alone", () => {
    const three = [{ dayOffset: 0, minutes: 30 }, { dayOffset: 2, minutes: 30 }, { dayOffset: 6, minutes: 60 }];
    expect(withMoreDays(three, 10)).toEqual(three);
  });
});

describe("withMoreDays at the shortest long day", () => {
  // No session option is shorter than 20 min, so a new day would tie the long one and could take the long run.
  it("offers no days when none can stay shorter than the long one", () => {
    expect(withMoreDays([{ dayOffset: 6, minutes: 20 }], 21.1)).toEqual([{ dayOffset: 6, minutes: 20 }]);
  });
});

describe("seenHorizon", () => {
  it("marks a flagged plan read and leaves a clean one alone", () => {
    expect(seenHorizon({ horizon: { challenging: true as const } }).horizon).toEqual({ challenging: true, dismissed: true });
    const clean: { weeks: never[]; horizon?: undefined } = { weeks: [] };
    expect(seenHorizon(clean)).toBe(clean);
  });
});

describe("carryProgress and the horizon note", () => {
  const plan = (horizon?: HorizonCheck) => ({ weeks: [], ...(horizon ? { horizon } : {}) }) as unknown as Plan;

  it("keeps 'Keep my plan' through a rebuild that is still steep", () => {
    expect(carryProgress(plan({ challenging: true, dismissed: true }), plan({ challenging: true, goalSec: 9000 }), "rebuild").horizon)
      .toEqual({ challenging: true, goalSec: 9000, dismissed: true });
  });

  it("drops the note when the rebuild is no longer steep, and never dismisses an unread one", () => {
    expect(carryProgress(plan({ challenging: true, dismissed: true }), plan(), "rebuild").horizon).toBeUndefined();
    expect(carryProgress(plan({ challenging: true }), plan({ challenging: true }), "rebuild").horizon?.dismissed).toBeUndefined();
  });
});

// A hand-made plan, so the rule is read off its inputs and not off buildPlan's current tuning.
describe("breaksRamp on a runway with no build", () => {
  const week = (weekNumber: number, startDate: string, phase: string, longKm: number, extra: object = {}) => ({
    weekNumber, startDate, phase,
    sessions: [
      { id: `w${weekNumber}d1`, date: startDate, type: "EASY", desc: "", km: 5, pace: 400, done: false },
      { id: `w${weekNumber}d6`, date: addDays(startDate, 5), type: "LONG", desc: "", km: longKm, pace: 420, done: false, ...extra },
    ],
  });
  const MON = "2026-10-19";
  const close = (startLongKm: number | undefined, extra: object = {}) => ({
    raceDate: addDays(MON, 20), ...(startLongKm ? { startLongKm } : {}),
    weeks: [week(1, MON, "TAPER", 16, extra), week(2, addDays(MON, 7), "TAPER", 12), week(3, addDays(MON, 14), "TAPER", 8)],
  }) as unknown as Plan;
  const today = addDays(MON, -3);

  it("is steep when week 1's long run is far above the runner's start, and only then", () => {
    expect(breaksRamp(close(4.5), today)).toBe(true);
    expect(breaksRamp(close(12), today)).toBe(false);
    // 16 km sits exactly on 10 x 1.3 + 3: on the line is not over it.
    expect(breaksRamp(close(10), today)).toBe(false);
    expect(breaksRamp(close(9.9), today)).toBe(true);
  });

  it("stops warning once that long run is behind the runner", () => {
    expect(breaksRamp(close(4.5), addDays(MON, 6))).toBe(true);
    expect(breaksRamp(close(4.5), addDays(MON, 7))).toBe(false);
    expect(breaksRamp(close(4.5, { done: true }), today)).toBe(false);
    expect(breaksRamp(close(4.5, { skipped: true }), today)).toBe(false);
  });

  it("says nothing about a plan built before the start was recorded", () => {
    expect(breaksRamp(close(undefined), today)).toBe(false);
  });

  // From Tuesday of week 1 a rebuild starts next Monday, so it cannot see the long run the note is about.
  it("keeps the Plan tab's note through week 1 when a rebuild today no longer reaches it", () => {
    const flagged = { ...close(4.5), horizon: { challenging: true as const, start: true as const } };
    const midweek = addDays(MON, 2);
    expect(liveHorizon(flagged, () => undefined, midweek)).toEqual({ challenging: true, start: true });
    // A rebuild that is steep itself still supplies the note, fixes included.
    expect(liveHorizon(flagged, () => ({ challenging: true, goalSec: 9000 }), midweek)).toEqual({ challenging: true, goalSec: 9000 });
    expect(liveHorizon(flagged, () => undefined, addDays(MON, 7))).toBeNull();
    expect(liveHorizon({ ...flagged, horizon: { ...flagged.horizon, dismissed: true } }, () => undefined, midweek)).toBeNull();
    expect(liveHorizon(close(4.5), () => undefined, midweek)).toBeNull();
  });

  it("skips a history week emptied of its sessions", () => {
    const plan = close(4.5);
    const emptied = { weekNumber: 1, startDate: addDays(MON, -7), phase: "BUILD", sessions: [] };
    expect(breaksRamp({ ...plan, weeks: [emptied, ...plan.weeks] } as unknown as Plan, today)).toBe(true);
  });

  it("does not read week 2 as the first when the runner emptied week 1", () => {
    const plan = close(4.5);
    const weeks = [{ ...plan.weeks[0], sessions: [] }, ...plan.weeks.slice(1)];
    expect(breaksRamp({ ...plan, weeks } as unknown as Plan, today)).toBe(false);
  });

  it("reads the first week the rebuild wrote, not the history carried in front of it", () => {
    const past = { ...week(1, addDays(MON, -7), "BUILD", 30), sessions: [{ id: "past-w1d6", date: addDays(MON, -2), type: "LONG", desc: "", km: 30, pace: 420, done: true }] };
    const plan = close(4.5);
    expect(breaksRamp({ ...plan, weeks: [past, ...plan.weeks] } as unknown as Plan, today)).toBe(true);
    expect(breaksRamp({ ...close(12), weeks: [past, ...close(12).weeks] } as unknown as Plan, today)).toBe(false);
  });
});
