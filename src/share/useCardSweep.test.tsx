import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

const h = vi.hoisted(() => ({
  loaded: true, reconciled: true, cache: null as unknown, listeners: new Set<() => void>(), sweep: vi.fn(),
}));
vi.mock("../db", () => ({
  db: { get: vi.fn(async () => h.cache) },
  isStoreLoaded: () => h.loaded,
  isStoreReconciled: () => h.reconciled,
  subscribeStoreReconciled: (fn: () => void) => { h.listeners.add(fn); return () => h.listeners.delete(fn); },
}));
vi.mock("./shareLinkPublish", () => ({ sweepOrphanedCards: h.sweep }));

import { SWEEP_OK_MS, SWEEP_RETRY_MS, useCardSweep } from "./useCardSweep";

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  vi.useFakeTimers();
  h.loaded = true; h.reconciled = true; h.cache = [{ id: "r1" }, { id: "r2" }, {}];
  h.listeners.clear();
  h.sweep.mockReset().mockResolvedValue(true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the hub's card sweep", () => {
  it("does nothing before the hub has loaded, then sweeps once it has", async () => {
    const { rerender } = renderHook(({ loading }) => useCardSweep("u1", loading), { initialProps: { loading: true } });
    await flush();
    expect(h.sweep).not.toHaveBeenCalled();
    rerender({ loading: false });
    await flush();
    expect(h.sweep).toHaveBeenCalledTimes(1);
  });

  it("does nothing signed out, before the store is loaded, or before it is reconciled; sweeps when the reconcile lands", async () => {
    renderHook(() => useCardSweep(null, false));
    await flush();
    cleanup();
    h.reconciled = false;
    renderHook(() => useCardSweep("u1", false));
    await flush();
    expect(h.sweep).not.toHaveBeenCalled();
    h.reconciled = true;
    act(() => { h.listeners.forEach(fn => fn()); });
    await flush();
    expect(h.sweep).toHaveBeenCalledTimes(1);
    cleanup();
    h.sweep.mockClear();
    h.loaded = false;
    renderHook(() => useCardSweep("u1", false));
    await flush();
    expect(h.sweep).not.toHaveBeenCalled();
  });

  it("builds the run ids from the store cache, not from anything the hub holds", async () => {
    renderHook(() => useCardSweep("u1", false));
    await flush();
    expect(h.sweep).toHaveBeenCalledWith(new Set(["r1", "r2"]));
  });

  it("never sweeps when the cache holds no run list (unknown is not empty)", async () => {
    h.cache = null;
    renderHook(() => useCardSweep("u1", false));
    await flush();
    expect(h.sweep).not.toHaveBeenCalled();
  });

  it("throttles a clean sweep for 30 min and a failing one for 5, not retrying on every foreground", async () => {
    h.sweep.mockResolvedValue(false);
    renderHook(() => useCardSweep("u1", false));
    await flush();
    for (let i = 0; i < 5; i++) { act(() => { window.dispatchEvent(new Event("online")); }); await flush(); }
    expect(h.sweep).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SWEEP_RETRY_MS + 1);
    h.sweep.mockResolvedValue(true);
    act(() => { window.dispatchEvent(new Event("online")); });
    await flush();
    expect(h.sweep).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(SWEEP_RETRY_MS + 1);
    act(() => { window.dispatchEvent(new Event("online")); });
    await flush();
    expect(h.sweep).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(SWEEP_OK_MS);
    act(() => { window.dispatchEvent(new Event("online")); });
    await flush();
    expect(h.sweep).toHaveBeenCalledTimes(3);
  });
});
