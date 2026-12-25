import { describe, it, expect } from "vitest";
import { runsLeft, RUNS_LEFT_WINDOW_DAYS } from "./runsLeft";
import type { Plan } from "../types";

const sess = (id: string, date: string, extra: Record<string, unknown> = {}) =>
  ({id, date, type: "EASY", desc: "Easy run 5km", km: 5, pace: 360, ...extra});
const planOf = (sessions: ReturnType<typeof sess>[]) =>
  ({weeks: [{weekNumber: 1, startDate: sessions[0]?.date || "", phase: "base", sessions}]} as unknown as Plan);
const race = sess("race", "2026-04-05", {type: "RACE", km: 21.1});

describe("runsLeft", () => {
  it("counts untouched runs from the given day up to the race, not the race itself", () => {
    const plan = planOf([sess("a", "2026-03-10"), sess("b", "2026-03-12"), sess("c", "2026-04-04"), race]);
    expect(runsLeft(plan, "2026-03-12")).toEqual({count: 2, raceDate: "2026-04-05"});
  });

  it("leaves out done, skipped and cross-training sessions", () => {
    const plan = planOf([sess("a", "2026-03-12", {done: true}), sess("b", "2026-03-13", {skipped: true}),
      sess("x", "2026-03-14", {type: "OTHER", km: 0}), sess("w", "2026-03-15", {type: "WALK"}), race]);
    expect(runsLeft(plan, "2026-03-10")?.count).toBe(1);
  });

  it("leaves out a session on race day itself", () => {
    expect(runsLeft(planOf([sess("a", "2026-03-12"), sess("same", "2026-04-05"), race]), "2026-03-10")?.count).toBe(1);
  });

  it("is null without a race ahead", () => {
    expect(runsLeft(planOf([sess("a", "2026-03-12")]), "2026-03-10")).toBeNull();
    expect(runsLeft(planOf([sess("a", "2026-03-12"), race]), "2026-04-06")).toBeNull();
    expect(runsLeft(null, "2026-03-10")).toBeNull();
  });

  it("is null until the race is inside the window", () => {
    const d = new Date(2026, 3, 5 - RUNS_LEFT_WINDOW_DAYS);
    const edge = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const plan = planOf([sess("a", "2026-03-12"), race]);
    expect(runsLeft(plan, edge)).not.toBeNull();
    expect(runsLeft(plan, "2026-02-01")).toBeNull();
  });
});
