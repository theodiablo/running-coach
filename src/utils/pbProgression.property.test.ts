import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { pbProgression } from "./pbProgression";
import { effortsFor } from "./bestEfforts";
import type { Run } from "../types";

const runArb: fc.Arbitrary<Run> = fc.record({
  id: fc.nat(),
  day: fc.integer({ min: 1, max: 28 }),
  month: fc.integer({ min: 1, max: 12 }),
  // Few distinct times so ties and repeats are common.
  sec: fc.constantFrom(1300, 1400, 1500, 1500, 1600),
  km: fc.constantFrom(1, 5, 5, 10, 8),
}).map(({ id, day, month, sec, km }) =>
  ({ id: "r" + id, date: `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, type: "EASY", km, durationSec: sec * km / 5 }) as unknown as Run);

describe("pbProgression properties", () => {
  it("steps strictly improve, gains add up, and the last step is the log's best", async () => {
    await fc.assert(fc.property(fc.array(runArb, { maxLength: 25 }), runs => {
      for (const d of pbProgression(runs)) {
        for (let i = 1; i < d.steps.length; i++) {
          expect(d.steps[i]!.sec).toBeLessThan(d.steps[i - 1]!.sec);
          expect(d.steps[i]!.date >= d.steps[i - 1]!.date).toBe(true);
        }
        const all = runs.map(r => effortsFor(r)[d.key]).filter((v): v is number => v != null);
        expect(d.steps[d.steps.length - 1]!.sec).toBe(Math.min(...all));
        expect(d.totalGainSec).toBe(d.firstSec - d.bestSec);
      }
    }));
  });
});
