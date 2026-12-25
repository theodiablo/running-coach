import { describe, expect, it } from "vitest";
import { wantsDebrief } from "./runDebrief";
import type { Run } from "../types";

const run = { id: "r1", date: "2026-12-17", km: 5, durationSec: 1800 } as Run;

describe("wantsDebrief", () => {
  it("a premium runner's recorded run asks", () => {
    for (const source of ["gps", "indoor", "watch"]) expect(wantsDebrief(true, { source }, [run])).toBe(true);
  });
  it("a free runner never asks (so makes no request)", () => {
    expect(wantsDebrief(false, { source: "gps" }, [run])).toBe(false);
  });
  it("a typed run, a batch and a provider import never ask", () => {
    expect(wantsDebrief(true, { source: "manual" }, [run])).toBe(false);
    expect(wantsDebrief(true, null, [run])).toBe(false);
    expect(wantsDebrief(true, { source: "gps" }, [run, run])).toBe(false);
    expect(wantsDebrief(true, { source: "watch" }, [{ ...run, hcId: "h" } as Run])).toBe(false);
    expect(wantsDebrief(true, { source: "gps" }, [{ date: run.date, km: run.km, durationSec: run.durationSec } as Run])).toBe(false);
  });
});
