import { describe, it, expect } from "vitest";
import { pacingPlan, pacingTarget, hillsMatter, NEGATIVE_SPLIT } from "./pacingPlan";

const keys = (p: NonNullable<ReturnType<typeof pacingPlan>>) => p.checkpoints.map(c => c.key);

describe("pacingPlan", () => {
  it("holds the average pace on every kilometre of an even plan", () => {
    const p = pacingPlan(10, 3000, "even")!;
    expect(p.splits).toHaveLength(10);
    expect(p.splits.every(s => Math.abs(s.paceSecPerKm - 300) < 1e-9)).toBe(true);
    expect(p.avgPaceSecPerKm).toBe(300);
  });

  it("ends a half marathon on a partial 0.0975 km split and the exact target", () => {
    const p = pacingPlan(21.0975, 6000, "even")!;
    expect(p.splits).toHaveLength(22);
    expect(p.splits[21]!.km).toBeCloseTo(0.0975, 9);
    expect(p.splits[21]!.cumSec).toBe(6000);
    expect(p.checkpoints.at(-1)).toEqual({ key: "finish", km: 21.0975, cumSec: 6000 });
  });

  it("negative split: first half 1.5% slower, second faster, same finish", () => {
    const p = pacingPlan(10, 3000, "negative")!;
    expect(p.splits[0]!.paceSecPerKm).toBeCloseTo(300 * (1 + NEGATIVE_SPLIT), 9);
    expect(p.splits[9]!.paceSecPerKm).toBeCloseTo(300 * (1 - NEGATIVE_SPLIT), 9);
    expect(p.splits[9]!.cumSec).toBe(3000);
    expect(p.splits[4]!.cumSec).toBeGreaterThan(1500);
  });

  it("blends the kilometre that straddles the midpoint of an odd distance", () => {
    const p = pacingPlan(21.0975, 6000, "negative")!;
    const mid = p.splits[10];
    const a = 6000 / 21.0975;
    expect(mid!.paceSecPerKm).toBeLessThan(a * (1 + NEGATIVE_SPLIT));
    expect(mid!.paceSecPerKm).toBeGreaterThan(a * (1 - NEGATIVE_SPLIT));
  });

  it("lists only the standard marks inside the distance, then the finish", () => {
    expect(keys(pacingPlan(5, 1500, "even")!)).toEqual(["finish"]);
    expect(keys(pacingPlan(10, 3000, "even")!)).toEqual(["5k", "finish"]);
    expect(keys(pacingPlan(21.0975, 6000, "even")!)).toEqual(["5k", "10k", "finish"]);
    expect(keys(pacingPlan(42.195, 12600, "even")!)).toEqual(["5k", "10k", "half", "30k", "finish"]);
    expect(keys(pacingPlan(15, 4500, "even")!)).toEqual(["5k", "10k", "finish"]);
  });

  it("puts the half mark at the right time on an even marathon", () => {
    const p = pacingPlan(42.195, 12600, "even")!;
    expect(p.checkpoints.find(c => c.key === "half")!.cumSec).toBeCloseTo(12600 * 21.0975 / 42.195, 6);
  });

  it("rounds a fractional target to whole seconds and refuses nonsense", () => {
    expect(pacingPlan(10, 2999.6, "even")!.targetSec).toBe(3000);
    expect(pacingPlan(0, 3000, "even")).toBeNull();
    expect(pacingPlan(10, 0, "even")).toBeNull();
    expect(pacingPlan(10, NaN, "even")).toBeNull();
  });

  it("flags hills only from a known, significant climb", () => {
    expect(hillsMatter(21.1, 400)).toBe(true);
    expect(hillsMatter(21.1, 40)).toBe(false);
    expect(hillsMatter(21.1, null)).toBe(false);
    expect(pacingPlan(21.1, 6000, "even", 400)!.hilly).toBe(true);
    expect(pacingPlan(21.1, 6000, "even")!.hilly).toBe(false);
  });
});

describe("pacingTarget", () => {
  it("prefers the goal, falls back to a labelled projection, else nothing", () => {
    expect(pacingTarget(6000, 5900)).toEqual({ sec: 6000, projected: false });
    expect(pacingTarget(0, 5900)).toEqual({ sec: 5900, projected: true });
    expect(pacingTarget("" as unknown as number, 5900.4)).toEqual({ sec: 5900, projected: true });
    expect(pacingTarget(0, null)).toBeNull();
  });
});
