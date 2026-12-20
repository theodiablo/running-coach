import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { pacingPlan, NEGATIVE_SPLIT } from "./pacingPlan";

// Bias toward the edges: tiny partial km, whole-km distances, the standard race lengths.
const distance = fc.oneof(
  fc.constantFrom(1, 5, 10, 21.0975, 42.195, 50, 100),
  fc.integer({ min: 1, max: 100 }),
  fc.double({ min: 0.5, max: 120, noNaN: true }),
  fc.integer({ min: 1, max: 60 }).map(n => n + 0.001),
);
const target = fc.integer({ min: 120, max: 40 * 3600 });
const strategy = fc.constantFrom("even" as const, "negative" as const);

describe("pacingPlan invariants", () => {
  it("splits sum to the target, cumulative is monotonic, every pace positive", async () => {
    await fc.assert(fc.property(distance, target, strategy, (km, sec, s) => {
      const p = pacingPlan(km, sec, s)!;
      expect(p.splits.reduce((a, x) => a + x.sec, 0)).toBeCloseTo(sec, 6);
      expect(p.splits.reduce((a, x) => a + x.km, 0)).toBeCloseTo(km, 9);
      expect(p.splits.at(-1)!.cumSec).toBe(sec);
      expect(p.checkpoints.at(-1)!.cumSec).toBe(sec);
      let prev = 0;
      for (const x of p.splits) {
        expect(x.cumSec).toBeGreaterThan(prev);
        expect(x.paceSecPerKm).toBeGreaterThan(0);
        prev = x.cumSec;
      }
      let prevCp = 0;
      for (const c of p.checkpoints) { expect(c.cumSec).toBeGreaterThan(prevCp); prevCp = c.cumSec; }
    }), { numRuns: 300 });
  });

  it("every pace stays inside the strategy's band, so the forced finish hides no drift", async () => {
    await fc.assert(fc.property(distance, target, strategy, (km, sec, s) => {
      const p = pacingPlan(km, sec, s)!;
      const d = s === "negative" ? NEGATIVE_SPLIT : 0;
      for (const x of p.splits) {
        expect(x.paceSecPerKm).toBeGreaterThanOrEqual(p.avgPaceSecPerKm * (1 - d) - 1e-6);
        expect(x.paceSecPerKm).toBeLessThanOrEqual(p.avgPaceSecPerKm * (1 + d) + 1e-6);
      }
    }), { numRuns: 300 });
  });

  it("a negative split never runs the second half slower than the first", async () => {
    await fc.assert(fc.property(distance, target, (km, sec) => {
      const p = pacingPlan(km, sec, "negative")!;
      const mid = km / 2;
      const firstHalfSec = p.splits.reduce((a, x) => a + (x.fromKm + x.km <= mid + 1e-9 ? x.sec : 0), 0);
      const firstHalfKm = p.splits.reduce((a, x) => a + (x.fromKm + x.km <= mid + 1e-9 ? x.km : 0), 0);
      if (firstHalfKm > 0) expect(firstHalfSec / firstHalfKm).toBeGreaterThanOrEqual(p.avgPaceSecPerKm - 1e-9);
    }), { numRuns: 200 });
  });
});
