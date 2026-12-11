import { describe, it, expect } from "vitest";
import { seenHorizon, withMoreDays, type HorizonCheck } from "./horizon";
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
