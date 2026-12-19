import { describe, it, expect } from "vitest";
import { pbProgression } from "./pbProgression";
import type { Run } from "../types";

const run = (id: string, date: string, extra: Partial<Run> = {}): Run =>
  ({ id, date, type: "EASY", km: 8, durationSec: 3000, ...extra } as unknown as Run);
const five = (id: string, date: string, sec: number, extra: Partial<Run> = {}) => run(id, date, { km: 5, durationSec: sec, ...extra });

describe("pbProgression", () => {
  it("is empty without efforts", () => {
    expect(pbProgression([])).toEqual([]);
    expect(pbProgression([run("a", "2026-01-01")])).toEqual([]);
  });

  it("a single effort is a first time with no gain", () => {
    const d = pbProgression([five("a", "2026-01-01", 1500)])[0]!;
    expect(d.key).toBe("5k");
    expect(d.steps).toHaveLength(1);
    expect(d.steps[0]!.gainSec).toBeNull();
    expect(d.totalGainSec).toBe(0);
  });

  it("keeps only strict improvements, in date order regardless of input order", () => {
    const runs = [five("c", "2026-03-01", 1400), five("a", "2026-01-01", 1500), five("b", "2026-02-01", 1600), five("d", "2026-04-01", 1400)];
    const d = pbProgression(runs)[0]!;
    expect(d.steps.map(s => [s.date, s.sec])).toEqual([["2026-01-01", 1500], ["2026-03-01", 1400]]);
    expect(d.steps[1]!.gainSec).toBe(100);
    expect(d.totalGainSec).toBe(100);
    expect(d.bestSec).toBe(1400);
  });

  it("marks estimates and prefers measured values", () => {
    const measured = five("a", "2026-01-01", 1500, { bestEfforts: { "5k": 1480 } });
    const est = five("b", "2026-02-01", 1400);
    const d = pbProgression([measured, est])[0]!;
    expect(d.steps.map(s => [s.sec, s.estimated])).toEqual([[1480, false], [1400, true]]);
  });

  it("ignores walks and cross-training", () => {
    expect(pbProgression([five("a", "2026-01-01", 1500, { type: "OTHER" }), five("b", "2026-01-02", 2500, { type: "WALK" })])).toEqual([]);
  });
});
