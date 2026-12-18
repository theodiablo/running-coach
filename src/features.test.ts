import { describe, it, expect } from "vitest";
import { featuresFrom, hasFeature } from "./features";

describe("hasFeature", () => {
  it("is off with nothing set", () => {
    expect(hasFeature("premium")).toBe(false);
    expect(hasFeature("premium", {})).toBe(false);
    expect(hasFeature("premium", { userFeatures: [], globalFeatures: [] })).toBe(false);
  });
  it("is on for the account's own flag or the global rollout", () => {
    expect(hasFeature("premium", { userFeatures: ["premium"], globalFeatures: [] })).toBe(true);
    expect(hasFeature("premium", { userFeatures: [], globalFeatures: ["premium"] })).toBe(true);
  });
  it("ignores unknown names and malformed lists", () => {
    expect(hasFeature("premium", { userFeatures: ["other"] })).toBe(false);
    expect(hasFeature("nope", { userFeatures: ["nope"], globalFeatures: ["nope"] })).toBe(false);
    expect(hasFeature("premium", { userFeatures: "premium", globalFeatures: null })).toBe(false);
    expect(hasFeature("premium", { userFeatures: [1, null, {}] })).toBe(false);
  });
});

describe("featuresFrom (a read result)", () => {
  it("reads the column and drops unknowns", () => {
    expect(featuresFrom({ data: { features: ["premium", "x"] }, error: null }, "features")).toEqual(["premium"]);
  });
  it("fails closed on an error, a missing row or a missing column", () => {
    expect(featuresFrom({ data: null, error: { code: "42703" } }, "features")).toEqual([]);
    expect(featuresFrom({ data: null, error: null }, "features")).toEqual([]);
    expect(featuresFrom({ data: {}, error: null }, "features")).toEqual([]);
    expect(featuresFrom(undefined, "features")).toEqual([]);
  });
});
