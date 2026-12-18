import { describe, it, expect } from "vitest";
import { raceWeekLinkSpent, raceWeekTarget } from "./raceWeekLink";
import { addDays } from "./format";
import type { Participation, Plan, SettingsState } from "../types";

const TODAY = "2026-10-14";
const shift = addDays;
const settings = { raceDate: "", distanceKm: "", goalSec: "" } as unknown as SettingsState;
const planRacing = (date: string, editionId?: string) => ({
  raceDate: date,
  weeks: [{ weekNumber: 1, startDate: shift(date, -3), phase: "Race",
    sessions: [{ id: "race", date, type: "RACE", km: 10, desc: "", pace: "", done: false, ...(editionId ? { editionId } : {}) }] }],
}) as unknown as Plan;
const wish = (raceDate: string, editionId = "e1"): Participation => ({ editionId, label: "x", raceDate, distanceKm: 10, status: "wishlist" });
const target = (plan: Plan | null, parts: Participation[] = []) =>
  raceWeekTarget({ plan, settings, participations: parts, runs: [] }, TODAY);

describe("raceWeekTarget", () => {
  it("covers today through 7 days ahead for the plan's race", () => {
    for (const n of [0, 1, 7]) expect(target(planRacing(shift(TODAY, n)))).toMatchObject({ date: shift(TODAY, n), days: n });
  });

  it("is quiet 8 days out, after the race, and with no race at all", () => {
    expect(target(planRacing(shift(TODAY, 8)))).toBeNull();
    expect(target(planRacing(shift(TODAY, -1)))).toBeNull();
    expect(target(null)).toBeNull();
  });

  it("reads a listed participation when there is no plan", () => {
    expect(target(null, [wish(shift(TODAY, 3))])).toMatchObject({ key: "e1", days: 3 });
    expect(target(null, [wish(shift(TODAY, 9))])).toBeNull();
    expect(target(null, [{ ...wish(shift(TODAY, 3)), status: "skipped" } as Participation])).toBeNull();
  });

  it("keys the plan's race by its edition, else its date, and takes the sooner of two races", () => {
    expect(target(planRacing(shift(TODAY, 2), "ed-9"))?.key).toBe("ed-9");
    expect(target(planRacing(shift(TODAY, 2)))?.key).toBe(shift(TODAY, 2));
    expect(target(planRacing(shift(TODAY, 6)), [wish(shift(TODAY, 2), "e2")])?.key).toBe("e2");
  });

  it("is spent once per race key", () => {
    const spent = { raceLinkAsk: { key: "e1", outcome: "seen" as const } };
    expect(raceWeekLinkSpent(spent, "e1")).toBe(true);
    expect(raceWeekLinkSpent(spent, "e2")).toBe(false);
    expect(raceWeekLinkSpent({}, "e1")).toBe(false);
  });
});
