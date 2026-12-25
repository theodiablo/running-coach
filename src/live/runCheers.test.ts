// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const q = vi.hoisted(() => ({
  result: vi.fn<() => Promise<{ data: unknown; error: unknown }>>(),
  eq: vi.fn(),
  table: vi.fn(),
}));
const store = vi.hoisted(() => ({ loaded: true, reconciled: true }));
vi.mock("../supabase", () => ({
  supabase: { from: (t: string) => { q.table(t); return { select: () => ({ eq: (c: string, v: string) => { q.eq(c, v); return { maybeSingle: () => q.result() }; } }) }; } },
}));
vi.mock("../db", () => ({ isStoreLoaded: () => store.loaded, isStoreReconciled: () => store.reconciled }));

import { CHEER_READ_TIMEOUT_MS, fetchRunCheers, shouldReadCheers } from "./runCheers";

const KEY = "2026-12-18T08:00:00.000Z";
beforeEach(() => { vi.useFakeTimers(); store.loaded = true; store.reconciled = true; q.result.mockReset(); q.eq.mockReset(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("fetchRunCheers", () => {
  it("reads the one column for the broadcast's start, under the account's own RLS", async () => {
    q.result.mockResolvedValue({ data: { cheers: 7 }, error: null });
    await expect(fetchRunCheers(KEY)).resolves.toBe(7);
    expect(q.table).toHaveBeenCalledWith("live_broadcasts");
    expect(q.eq).toHaveBeenCalledWith("started_at", KEY);
  });

  it("returns 0 for a counted-zero row and null for no row, an error or junk", async () => {
    q.result.mockResolvedValueOnce({ data: { cheers: 0 }, error: null });
    await expect(fetchRunCheers(KEY)).resolves.toBe(0);
    q.result.mockResolvedValueOnce({ data: null, error: null });
    await expect(fetchRunCheers(KEY)).resolves.toBeNull();
    q.result.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    await expect(fetchRunCheers(KEY)).resolves.toBeNull();
    q.result.mockRejectedValueOnce(new Error("offline"));
    await expect(fetchRunCheers(KEY)).resolves.toBeNull();
    q.result.mockResolvedValueOnce({ data: { cheers: "x" }, error: null });
    await expect(fetchRunCheers(KEY)).resolves.toBeNull();
  });

  it("gives up after 3 s instead of holding the caller", async () => {
    q.result.mockReturnValue(new Promise(() => {}));
    const p = fetchRunCheers(KEY);
    await vi.advanceTimersByTimeAsync(CHEER_READ_TIMEOUT_MS);
    await expect(p).resolves.toBeNull();
  });
});

describe("shouldReadCheers (run detail re-read gate)", () => {
  const NOW = Date.parse(KEY) + 3600_000;
  it("reads a published run still inside its 25 h window, counted or not", () => {
    expect(shouldReadCheers({ liveStartedAt: KEY, cheers: 3 }, NOW)).toBe(true);
    expect(shouldReadCheers({ liveStartedAt: KEY }, NOW)).toBe(true);
  });
  it("skips a run that never published", () => {
    expect(shouldReadCheers({ cheers: 3 }, NOW)).toBe(false);
  });
  it("skips a counted run past 25 h, but still asks for one never counted", () => {
    const late = Date.parse(KEY) + 26 * 3600_000;
    expect(shouldReadCheers({ liveStartedAt: KEY, cheers: 3 }, late)).toBe(false);
    expect(shouldReadCheers({ liveStartedAt: KEY }, late)).toBe(true);
  });
  it("waits for a loaded and reconciled store", () => {
    store.loaded = false;
    expect(shouldReadCheers({ liveStartedAt: KEY }, NOW)).toBe(false);
    store.loaded = true; store.reconciled = false;
    expect(shouldReadCheers({ liveStartedAt: KEY }, NOW)).toBe(false);
  });
  it("does not read offline", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(shouldReadCheers({ liveStartedAt: KEY }, NOW)).toBe(false);
  });
});
