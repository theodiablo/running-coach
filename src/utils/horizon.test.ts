import { describe, it, expect } from "vitest";
import { seenHorizon, withMoreDays } from "./horizon";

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

describe("seenHorizon", () => {
  it("marks a flagged plan read and leaves a clean one alone", () => {
    expect(seenHorizon({ horizon: { challenging: true as const } }).horizon).toEqual({ challenging: true, dismissed: true });
    const clean: { weeks: never[]; horizon?: undefined } = { weeks: [] };
    expect(seenHorizon(clean)).toBe(clean);
  });
});
