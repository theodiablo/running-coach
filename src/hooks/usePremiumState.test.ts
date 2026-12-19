// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const h = vi.hoisted(() => ({
  states: [] as { uid: string; resolve: (v: unknown) => void }[],
  globals: [] as { fresh: boolean | undefined; resolve: (v: string[]) => void }[],
}));
vi.mock("../premium", () => ({
  readPremiumState: vi.fn((uid: string) => new Promise(resolve => { h.states.push({ uid, resolve }); })),
  fetchGlobalFeatures: vi.fn((o?: { fresh?: boolean }) => new Promise<string[]>(resolve => { h.globals.push({ fresh: o?.fresh, resolve }); })),
}));

const { usePremiumState, FEATURE_REREAD_MIN_MS } = await import("./usePremiumState");

beforeEach(() => { h.states = []; h.globals = []; vi.useRealTimers(); });

const land = async (i: number, state: unknown, global: string[] = []) => {
  await act(async () => { h.states[i]!.resolve(state); h.globals[i]!.resolve(global); });
};

describe("usePremiumState", () => {
  it("keeps a slow first read across a re-render of the same user (token refresh)", async () => {
    const { result, rerender } = renderHook(({ uid }) => usePremiumState(uid), { initialProps: { uid: "u1" as string | undefined } });
    rerender({ uid: "u1" });
    expect(h.states).toHaveLength(1);
    await land(0, { until: "2099-01-01T00:00:00Z", features: ["premium"] }, ["premium"]);
    expect(result.current.premiumUntil).toBe("2099-01-01T00:00:00Z");
    expect(result.current.userFeatures).toEqual(["premium"]);
    expect(result.current.globalFeatures).toEqual(["premium"]);
  });

  it("drops a read that lands after the user changed", async () => {
    const { result, rerender } = renderHook(({ uid }) => usePremiumState(uid), { initialProps: { uid: "u1" as string | undefined } });
    rerender({ uid: "u2" });
    await land(0, { until: "2099-01-01T00:00:00Z", features: ["premium"] });
    expect(result.current.premiumUntil).toBeNull();
    await land(1, { until: null, features: [] });
    expect(result.current.premiumUntil).toBeNull();
  });

  it("drops a refresh that lands after an account switch", async () => {
    const { result, rerender } = renderHook(({ uid }) => usePremiumState(uid), { initialProps: { uid: "u1" as string | undefined } });
    await land(0, { until: null, features: [] });
    let p!: Promise<string | null>;
    act(() => { p = result.current.refresh(); });
    rerender({ uid: "u2" });
    await land(2, { until: null, features: [] }); // u2's boot read
    await act(async () => { h.states[1]!.resolve({ until: "2099-01-01T00:00:00Z", features: ["premium"] }); h.globals[1]!.resolve([]); await p; });
    expect(result.current.premiumUntil).toBeNull();
  });

  it("re-reads on foreground at most once per throttle window and keeps the value on a failed read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T10:00:00Z"));
    const { result } = renderHook(() => usePremiumState("u1"));
    await land(0, { until: null, features: ["premium"] }, ["premium"]);
    const show = () => document.dispatchEvent(new Event("visibilitychange"));
    show();
    expect(h.states).toHaveLength(1);
    vi.setSystemTime(Date.now() + FEATURE_REREAD_MIN_MS);
    show();
    expect(h.states).toHaveLength(2);
    expect(h.globals[1]!.fresh).toBe(true);
    await land(1, null, ["premium"]); // failed per-user read
    expect(result.current.userFeatures).toEqual(["premium"]);
    show();
    expect(h.states).toHaveLength(2);
  });
});
