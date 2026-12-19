import { describe, it, expect } from "vitest";
import { recommendedPath, RUNS_WITH, WATCH_BRANDS, type RunsWithPlatform } from "./runsWith";

const PLATFORMS: RunsWithPlatform[] = ["android", "ios", "web"];
const AVAILABILITY: string[][] = [[], ["polar"], ["polar", "suunto", "garmin"], ["garmin", "polar", "suunto", "coros"]];
const path = (a: Parameters<typeof recommendedPath>[0], b: Parameters<typeof recommendedPath>[1], p: RunsWithPlatform, cloud: string[]) =>
  recommendedPath(a, b, p, new Set(cloud));

describe("recommendedPath", () => {
  it.each(PLATFORMS.flatMap(p => AVAILABILITY.map(c => [p, c] as const)))("phone and none connect nothing on %s with %j", (p, c) => {
    for (const a of ["phone", "none"] as const) {
      for (const b of [undefined, ...WATCH_BRANDS]) expect(path(a, b, p, c)).toEqual({ kind: "nothing" });
    }
  });

  it.each(AVAILABILITY.map(c => [c]))("a strap pairs over Bluetooth on both shells and needs the app on web (cloud %j)", c => {
    expect(path("strap", undefined, "android", c)).toEqual({ kind: "ble" });
    expect(path("strap", undefined, "ios", c)).toEqual({ kind: "ble" });
    expect(path("strap", undefined, "web", c)).toEqual({ kind: "getTheApp", need: "ble" });
  });

  it("asks for a brand before recommending anything for a watch", () => {
    for (const p of PLATFORMS) expect(path("watch", undefined, p, ["polar"])).toBeNull();
  });

  describe.each(PLATFORMS)("a watch on %s", platform => {
    describe.each(AVAILABILITY.map(c => [c]))("with cloud providers %j", cloud => {
      const available = new Set(cloud);
      it.each(WATCH_BRANDS)("%s", brand => {
        const got = path("watch", brand, platform, cloud);
        if (brand === "apple") {
          expect(got).toEqual(platform === "ios" ? { kind: "healthStore" } : { kind: "getTheApp", need: "iphone" });
        } else if (available.has(brand)) {
          expect(got).toEqual({ kind: "cloud", provider: brand });
        } else if (platform !== "web") {
          expect(got).toEqual({ kind: "healthStore" });
        } else {
          const guide = brand === "garmin" ? "garmin" : brand === "other" ? "zepp" : undefined;
          expect(got).toEqual(guide ? { kind: "fileImport", guide } : { kind: "fileImport" });
        }
      });
    });
  });

  it("answers every combination with a path (or null only for a watch without a brand)", () => {
    for (const a of RUNS_WITH) for (const b of [undefined, ...WATCH_BRANDS]) for (const p of PLATFORMS) for (const c of AVAILABILITY) {
      const got = path(a, b, p, c);
      expect(got === null).toBe(a === "watch" && !b);
    }
  });
});
