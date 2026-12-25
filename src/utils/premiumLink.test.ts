import { describe, it, expect, vi } from "vitest";
import { premiumLink } from "./premiumLink";

describe("premiumLink", () => {
  it("is absent for an account that cannot see premium", () => {
    expect(premiumLink(false, vi.fn(), vi.fn())).toBeUndefined();
  });
  it("is absent without a settings opener", () => {
    expect(premiumLink(true, undefined, vi.fn())).toBeUndefined();
  });
  it("closes the surface, then opens the Premium page", () => {
    const calls: string[] = [];
    premiumLink(true, p => calls.push(`open:${p}`), () => calls.push("close"))?.();
    expect(calls).toEqual(["close", "open:premium"]);
  });
});
