import { describe, expect, it } from "vitest";
import { hasGarminData } from "./attribution";

describe("hasGarminData", () => {
  it("is true only when a run came from a Garmin device", () => {
    expect(hasGarminData([{ date: "2026-12-01", km: 5 }, { date: "2026-12-02", km: 8, device: "Garmin Forerunner 965" }])).toBe(true);
    expect(hasGarminData([{ date: "2026-12-01", km: 5, source: "watch" }])).toBe(false);
    expect(hasGarminData([{ date: "2026-12-03", km: 5, device: "Garmin" }])).toBe(true);
    expect(hasGarminData(null)).toBe(false);
  });
});
