import { describe, expect, it } from "vitest";
// @ts-expect-error Shared edge-function ESM has no TypeScript declarations.
import { envInt } from "../supabase/functions/_shared/envInt.mjs";

describe("envInt", () => {
  it("parses a non-negative integer", () => {
    expect(envInt("7", 3)).toBe(7);
    expect(envInt("0", 3)).toBe(0);
  });
  it("falls back for unset, blank, non-numeric, negative, fractional and infinite values", () => {
    for (const v of [undefined, null, "", "  ", "abc", "-1", "2.5", "Infinity", "NaN"]) expect(envInt(v, 3)).toBe(3);
  });
});
