import { describe, it, expect } from "vitest";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import { FREE_TASTE_PER_MONTH, freeTasteEnabled, monthBounds, monthUsed, refundEmpty, routeAccess, tasteState } from "../supabase/functions/_shared/routeTaste.mjs";

describe("freeTasteEnabled / routeAccess", () => {
  it("is dormant unless the flag is exactly on", () => {
    for (const v of [undefined, "", "false", "0", "yes", "tru"]) expect(freeTasteEnabled(v)).toBe(false);
    for (const v of ["true", "TRUE", " 1 "]) expect(freeTasteEnabled(v)).toBe(true);
  });
  it("flag off: free is denied exactly as before, in the cohort or not", () => {
    expect(routeAccess({ premium: false, flag: undefined, cohort: true })).toBe("denied");
    expect(routeAccess({ premium: false, flag: "false", cohort: true })).toBe("denied");
  });
  it("flag on, outside the premium cohort: still denied", () => {
    expect(routeAccess({ premium: false, flag: "true", cohort: false })).toBe("denied");
    expect(routeAccess({ premium: false, flag: "true" })).toBe("denied");
  });
  it("flag on, in the cohort: free gets the taste", () => {
    expect(routeAccess({ premium: false, flag: "true", cohort: true })).toBe("taste");
  });
  it("premium is never governed by the flag or the cohort", () => {
    for (const flag of [undefined, "true"]) for (const cohort of [false, true])
      expect(routeAccess({ premium: true, flag, cohort })).toBe("premium");
  });
});

describe("monthBounds", () => {
  it("covers the UTC calendar month and names the reset day", () => {
    expect(monthBounds(Date.UTC(2027, 0, 15, 12))).toEqual({ start: "2027-01-01", end: "2027-01-31", resetsOn: "2027-02-01" });
  });
  it("rolls over the instant the month turns", () => {
    expect(monthBounds(Date.UTC(2027, 0, 31, 23, 59, 59)).start).toBe("2027-01-01");
    expect(monthBounds(Date.UTC(2027, 1, 1, 0, 0, 0)).start).toBe("2027-02-01");
  });
  it("handles December and leap February", () => {
    expect(monthBounds(Date.UTC(2026, 11, 17)).resetsOn).toBe("2027-01-01");
    expect(monthBounds(Date.UTC(2028, 1, 10)).end).toBe("2028-02-29");
  });
});

describe("monthUsed", () => {
  it("sums the day rows", () => expect(monthUsed([{ count: 1 }, { count: 1 }])).toBe(2));
  it("empty month is zero", () => expect(monthUsed([])).toBe(0));
  it("a failed or malformed read is null, never zero", () => {
    expect(monthUsed(null)).toBeNull();
    expect(monthUsed(undefined)).toBeNull();
    expect(monthUsed([{ count: "x" }])).toBeNull();
  });
});

describe("tasteState (used includes the unit just charged)", () => {
  const r = "2027-02-01";
  it("first and second use are allowed", () => {
    expect(tasteState(1, r)).toMatchObject({ over: false, remaining: 1, limit: FREE_TASTE_PER_MONTH });
    expect(tasteState(2, r)).toMatchObject({ over: false, remaining: 0 });
  });
  it("the third is over and never reads past the cap", () => {
    expect(tasteState(3, r)).toMatchObject({ over: true, used: 2, remaining: 0 });
    expect(tasteState(50, r).used).toBe(2);
  });
});

describe("refundEmpty (no drawable loop)", () => {
  it("premium is always refunded, as before", () => {
    expect(refundEmpty({ taste: false, errors: [undefined, undefined] })).toBe(true);
    expect(refundEmpty({ taste: false, errors: ["status=404 x"] })).toBe(true);
  });
  it("a free barren search stays charged, with or without a 4xx answer", () => {
    expect(refundEmpty({ taste: true, errors: [undefined, undefined, undefined] })).toBe(false);
    expect(refundEmpty({ taste: true, errors: ["status=404 no routable point", "status=404 x"] })).toBe(false);
    expect(refundEmpty({ taste: true, errors: ["status=500 x", undefined] })).toBe(false);
  });
  it("a free search is refunded only when every seed was a provider fault", () => {
    expect(refundEmpty({ taste: true, errors: ["status=503 x", "threw TypeError", "status=429 x"] })).toBe(true);
    expect(refundEmpty({ taste: true, errors: [] })).toBe(false);
  });
});
