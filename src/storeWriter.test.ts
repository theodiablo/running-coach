import { describe, it, expect, vi, beforeEach } from "vitest";
import { STORAGE_KEYS } from "./constants";

const h = vi.hoisted(() => ({ store: {} as Record<string, unknown>, loaded: true, gen: 1, crash: true, captured: [] as string[] }));

vi.mock("./db", () => ({
  db: {
    get: async (k: string) => h.store[k] ?? null,
    set: (k: string, v: unknown) => { h.store[k] = v; },
  },
  storeGeneration: () => h.gen,
  isStoreLoaded: () => h.loaded,
}));
vi.mock("./telemetry", () => ({
  getCrashConsent: () => h.crash,
  captureError: (e: Error) => { h.captured.push(e.message); },
}));

import { openStoreWriter, collapses } from "./storeWriter";

const run = (id: string) => ({ id, date: "2026-12-01", km: 5 });
const races = (n: number) => ({ participations: Array.from({ length: n }, (_, i) => ({ editionId: "e" + i })), seenBadges: [] });

beforeEach(() => {
  h.store = {}; h.loaded = true; h.gen = 1; h.crash = true; h.captured = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the hub's store writer", () => {
  it("writes while its hub is mounted on a loaded store", () => {
    const w = openStoreWriter();
    expect(w.set(STORAGE_KEYS.RUNS, [run("a")])).toBe(true);
    expect(h.store[STORAGE_KEYS.RUNS]).toEqual([run("a")]);
    expect(h.captured).toEqual([]);
  });

  it.each([
    ["the store is not loaded", () => { h.loaded = false; }, "unloaded"],
    ["the store was loaded again (another account, or the same one)", () => { h.gen = 2; }, "stale"],
  ])("refuses once %s, and reports it", (_label, breakIt, reason) => {
    const w = openStoreWriter();
    breakIt();
    expect(w.live()).toBe(false);
    expect(w.set(STORAGE_KEYS.RACES, races(0))).toBe(false);
    expect(h.store).toEqual({});
    expect(h.captured).toEqual([`store write refused (${reason}): ${STORAGE_KEYS.RACES}`]);
  });

  it("refuses once its hub is unmounted, without filing a crash: a late callback is ordinary", () => {
    const w = openStoreWriter();
    w.close();
    expect(w.live()).toBe(false);
    expect(w.set(STORAGE_KEYS.RACES, races(0))).toBe(false);
    expect(h.store).toEqual({});
    expect(h.captured).toEqual([]);
  });

  it("stays dead when it was opened before the store loaded", () => {
    h.loaded = false;
    const w = openStoreWriter();
    h.loaded = true;
    expect(w.set(STORAGE_KEYS.RUNS, [])).toBe(false);
    expect(h.captured).toEqual([`store write refused (unloaded): ${STORAGE_KEYS.RUNS}`]);
  });

  it("reports nothing to telemetry without crash consent", () => {
    h.crash = false;
    const w = openStoreWriter();
    h.gen = 2;
    expect(w.set(STORAGE_KEYS.RUNS, [])).toBe(false);
    expect(h.captured).toEqual([]);
  });

  it("refuses a write that empties what the hub loaded, and keeps the stored value", async () => {
    h.store[STORAGE_KEYS.RACES] = races(3);
    const w = openStoreWriter();
    await w.get(STORAGE_KEYS.RACES);
    expect(w.set(STORAGE_KEYS.RACES, races(0))).toBe(false);
    expect(h.store[STORAGE_KEYS.RACES]).toEqual(races(3));
    expect(h.captured).toEqual([`store write refused (collapse): ${STORAGE_KEYS.RACES}`]);
  });

  it("lets items go one at a time, down to none", async () => {
    h.store[STORAGE_KEYS.RUNS] = [run("a"), run("b"), run("c")];
    const w = openStoreWriter();
    await w.get(STORAGE_KEYS.RUNS);
    expect(w.set(STORAGE_KEYS.RUNS, [run("a"), run("b")])).toBe(true);
    expect(w.set(STORAGE_KEYS.RUNS, [run("a")])).toBe(true);
    expect(w.set(STORAGE_KEYS.RUNS, [])).toBe(true);
    expect(h.store[STORAGE_KEYS.RUNS]).toEqual([]);
  });

  it("measures against its own last write, not only what it read", () => {
    const w = openStoreWriter();
    expect(w.set(STORAGE_KEYS.RUNS, [run("a"), run("b")])).toBe(true);
    expect(w.set(STORAGE_KEYS.RUNS, [])).toBe(false);
  });

  it("allows a wholesale replacement the runner asked for", async () => {
    h.store[STORAGE_KEYS.RUNS] = [run("a"), run("b")];
    const w = openStoreWriter();
    await w.get(STORAGE_KEYS.RUNS);
    expect(w.set(STORAGE_KEYS.RUNS, [], { shrink: true })).toBe(true);
  });
});

describe("collapses", () => {
  it.each([
    [STORAGE_KEYS.RUNS, [run("a"), run("b")], [], true],
    [STORAGE_KEYS.RUNS, [run("a"), run("b")], null, true],
    [STORAGE_KEYS.RUNS, [run("a")], [], false],
    [STORAGE_KEYS.RUNS, null, [], false],
    [STORAGE_KEYS.RACES, races(2), races(0), true],
    [STORAGE_KEYS.RACES, races(2), races(1), false],
    [STORAGE_KEYS.PLAN, { weeks: [1, 2, 3] }, null, true],
    [STORAGE_KEYS.PLAN, { weeks: [1, 2, 3] }, { weeks: [4] }, false],
    [STORAGE_KEYS.STRETCH_LOG, [1, 2], [], true],
    [STORAGE_KEYS.SETTINGS, { onboarded: true, name: "Ada" }, { onboarded: false }, true],
    [STORAGE_KEYS.SETTINGS, { onboarded: true }, { onboarded: true, name: "" }, false],
    [STORAGE_KEYS.SETTINGS, { onboarded: false }, { onboarded: false }, false],
    [STORAGE_KEYS.USER_CONTEXT, { notes: "long" }, { notes: "" }, false],
  ])("%s: %j -> %j is %s", (key, prev, next, expected) => {
    expect(collapses(key, prev, next)).toBe(expected);
  });
});
