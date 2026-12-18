import { describe, it, expect } from "vitest";
import {
  ALLOWANCE_MAX_ROUNDS, allowanceApplies, allowanceEnabled, allowanceExhausted, allowanceExhaustedBody,
  allowanceView, allowanceWindow, conversationFull, dailyCapReason,
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
} from "../../supabase/functions/_shared/coach/allowance.mjs";
import { allowanceLeft, coerceAllowance } from "./coachUsage";

const at = (iso: string) => Date.parse(iso);
const OLD = "2025-01-01T00:00:00Z";

describe("allowanceEnabled (the dormant flag)", () => {
  it("is off unless explicitly on", () => {
    for (const v of [undefined, "", "false", "0", "no", "off"]) expect(allowanceEnabled(v)).toBe(false);
    for (const v of ["true", "TRUE", "1", "on"]) expect(allowanceEnabled(v)).toBe(true);
  });
  it("governs nobody when off: old behaviour", () => {
    expect(allowanceApplies({ enabled: false, premium: false, override: false, cohort: true })).toBe(false);
  });
});

describe("allowanceApplies", () => {
  it("governs free accounts in the premium cohort only", () => {
    expect(allowanceApplies({ enabled: true, premium: false, override: false, cohort: true })).toBe(true);
    expect(allowanceApplies({ enabled: true, premium: true, override: false, cohort: true })).toBe(false);
    expect(allowanceApplies({ enabled: true, premium: false, override: true, cohort: true })).toBe(false);
  });
  it("leaves an account outside the cohort exactly as today, even with the env flag on", () => {
    expect(allowanceApplies({ enabled: true, premium: false, override: false, cohort: false })).toBe(false);
    expect(allowanceApplies({ enabled: true, premium: false, override: false })).toBe(false);
  });
  it("never touches premium, in or out of the cohort", () => {
    for (const enabled of [false, true]) for (const cohort of [false, true])
      expect(allowanceApplies({ enabled, premium: true, override: false, cohort })).toBe(false);
  });
});

describe("allowanceWindow", () => {
  it("counts from Monday 00:00 UTC and resets the next Monday", () => {
    // 2026-12-17 is a Thursday.
    const w = allowanceWindow(at("2026-12-17T10:00:00Z"), OLD)!;
    expect(w.since).toBe("2026-12-14T00:00:00.000Z");
    expect(w.resetsAt).toBe("2026-12-21T00:00:00.000Z");
  });
  it("turns over at the exact boundary", () => {
    expect(allowanceWindow(at("2026-12-20T23:59:59Z"), OLD)!.resetsAt).toBe("2026-12-21T00:00:00.000Z");
    const w = allowanceWindow(at("2026-12-21T00:00:00Z"), OLD)!;
    expect(w.since).toBe("2026-12-21T00:00:00.000Z");
    expect(w.resetsAt).toBe("2026-12-28T00:00:00.000Z");
  });
  it("enforces nothing inside a new account's grace", () => {
    expect(allowanceWindow(at("2026-12-17T10:00:00Z"), "2026-12-16T10:00:00Z")).toBeNull();
  });
  it("starts counting at the end of the grace when that is mid-week", () => {
    const w = allowanceWindow(at("2026-12-17T10:00:00Z"), "2026-12-13T12:00:00Z")!;
    expect(w.since).toBe("2026-12-16T12:00:00.000Z");
  });
  it("treats an unreadable creation date as past the grace", () => {
    expect(allowanceWindow(at("2026-12-17T10:00:00Z"), undefined)).not.toBeNull();
  });
});

describe("dailyCapReason", () => {
  it("labels the daily cap only for a governed account", () => {
    expect(dailyCapReason(true)).toEqual({ reason: "daily" });
    expect(dailyCapReason(false)).toEqual({});
  });
});

describe("exhausted shape", () => {
  it("keeps the rate-limit code and adds a reason apart from the daily cap", () => {
    const view = allowanceView(2, 2, "2026-12-21T00:00:00.000Z");
    expect(allowanceExhausted(view)).toBe(true);
    expect(allowanceExhaustedBody(view)).toMatchObject({
      code: "RATE_LIMIT", reason: "weekly_allowance", allowance: { used: 2, limit: 2, resetsAt: "2026-12-21T00:00:00.000Z" },
    });
  });
  it("clamps a racing extra conversation", () => {
    expect(allowanceView(3, 2, "x").used).toBe(2);
    expect(allowanceExhausted(allowanceView(1, 2, "x"))).toBe(false);
  });
});

describe("conversationFull", () => {
  it("bounds one conversation's rounds", () => {
    expect(conversationFull(ALLOWANCE_MAX_ROUNDS - 1)).toBe(false);
    expect(conversationFull(ALLOWANCE_MAX_ROUNDS)).toBe(true);
  });
});

describe("client coercion", () => {
  it("accepts a complete allowance and nothing else", () => {
    const a = { used: 1, limit: 2, resetsAt: "2026-12-21T00:00:00.000Z" };
    expect(coerceAllowance(a)).toEqual(a);
    expect(allowanceLeft(a)).toBe(1);
    expect(coerceAllowance({ used: 1, limit: 2 })).toBeUndefined();
    expect(coerceAllowance({ ...a, resetsAt: "nope" })).toBeUndefined();
    expect(coerceAllowance(null)).toBeUndefined();
  });
});
