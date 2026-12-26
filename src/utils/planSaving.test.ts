import { describe, expect, it } from "vitest";
import type { BillingPlan } from "../billing/types";
import { yearlySavingPct } from "./planSaving";

const plan = (id: BillingPlan["id"], price: number | null, currency: string | null = "EUR"): BillingPlan =>
  ({ id, priceText: "x", price, currency, period: id === "annual" ? "year" : "month", pricePerMonthText: null, intro: null });

describe("yearlySavingPct", () => {
  it("rounds down, so the claim never overstates", () => {
    expect(yearlySavingPct([plan("annual", 30), plan("monthly", 4)])).toBe(37);
    expect(yearlySavingPct([plan("annual", 29.99), plan("monthly", 3.99)])).toBe(37);
    expect(yearlySavingPct([plan("annual", 24), plan("monthly", 4)])).toBe(50);
  });
  it("claims nothing without both amounts in one currency", () => {
    expect(yearlySavingPct([plan("annual", 30)])).toBeNull();
    expect(yearlySavingPct([plan("annual", null), plan("monthly", 4)])).toBeNull();
    expect(yearlySavingPct([plan("annual", 30, "EUR"), plan("monthly", 4, "USD")])).toBeNull();
    expect(yearlySavingPct([plan("annual", 30, null), plan("monthly", 4, null)])).toBeNull();
  });
  it("claims nothing when the yearly plan saves little or costs more", () => {
    expect(yearlySavingPct([plan("annual", 47), plan("monthly", 4)])).toBeNull();
    expect(yearlySavingPct([plan("annual", 60), plan("monthly", 4)])).toBeNull();
  });
});
