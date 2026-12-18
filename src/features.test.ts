import { describe, it, expect } from "vitest";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import { accountHasFeature, featuresFrom, hasFeature } from "../supabase/functions/_shared/features.mjs";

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

type Res = { data: unknown; error: unknown };
const admin = (tables: Record<string, Res | "throw">) => ({
  from: (t: string) => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => {
      const r = tables[t];
      if (r === "throw") throw new Error("offline");
      return r ?? { data: null, error: { code: "42P01" } };
    } }) }),
  }),
});
const user = (features: unknown): Res => ({ data: { features }, error: null });
const config = (enabled_features: unknown): Res => ({ data: { enabled_features }, error: null });

describe("accountHasFeature (server)", () => {
  it("is on for a user flag or a global rollout", async () => {
    expect(await accountHasFeature(admin({ profiles: user(["premium"]), app_config: config([]) }), "u", "premium")).toBe(true);
    expect(await accountHasFeature(admin({ profiles: user([]), app_config: config(["premium"]) }), "u", "premium")).toBe(true);
  });
  it("is off with neither", async () => {
    expect(await accountHasFeature(admin({ profiles: user([]), app_config: config([]) }), "u", "premium")).toBe(false);
  });
  it("a failed read of one side does not hide the other, and never throws", async () => {
    const bad: Res = { data: null, error: { code: "42703" } };
    expect(await accountHasFeature(admin({ profiles: bad, app_config: config(["premium"]) }), "u", "premium")).toBe(true);
    expect(await accountHasFeature(admin({ profiles: user(["premium"]), app_config: bad }), "u", "premium")).toBe(true);
    expect(await accountHasFeature(admin({ profiles: bad, app_config: bad }), "u", "premium")).toBe(false);
    expect(await accountHasFeature(admin({ profiles: "throw", app_config: config(["premium"]) }), "u", "premium")).toBe(false);
    expect(await accountHasFeature(admin({}), "u", "premium")).toBe(false);
  });
});
