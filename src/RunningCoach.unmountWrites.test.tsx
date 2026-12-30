import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import RunningCoach from "./RunningCoach";
import { STORAGE_KEYS } from "./constants";

// A hub that was unmounted (or booted on a store that is not loaded) holds data the store has
// moved past. Its late callbacks must never write: one erased an account's whole race list.

let store: Record<string, unknown> = {};
let loaded = true;
let resolveCatalogue: ((races: unknown[]) => void) | null = null;

vi.mock("./db", () => ({
  db: {
    get: async (k: string) => store[k] ?? null,
    set: (k: string, v: unknown) => { store[k] = v; },
  },
  currentUserId: () => "test-user",
  flushNow: async () => {},
  isStoreLoaded: () => loaded,
  storeGeneration: () => 0,
  isStoreReconciled: () => true,
  subscribeStoreReconciled: () => () => {},
  isCached: () => true,
}));

vi.mock("./races", async importOriginal => ({
  ...await importOriginal<typeof import("./races")>(),
  listKnownRaces: () => new Promise(res => { resolveCatalogue = res; }),
  addRace: vi.fn(),
  addEdition: vi.fn(),
  reportRace: vi.fn(),
}));

const RACES = {
  participations: [{ editionId: "river-half-2027-02-21", raceId: "river-half", label: "River Half 2027", raceDate: "2027-02-21", distanceKm: 21.1, status: "wishlist" }],
  seenBadges: ["race-wishlist"],
};
const FULL = {
  [STORAGE_KEYS.SETTINGS]: { name: "Ada", onboarded: true },
  [STORAGE_KEYS.RUNS]: [{ id: "r1", date: "2026-09-20", type: "EASY", km: 5, durationSec: 1800 }],
  [STORAGE_KEYS.RACES]: RACES,
};
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

describe("RunningCoach late writes", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-28T10:00:00"));
    loaded = true;
    resolveCatalogue = null;
  });
  afterEach(() => { vi.useRealTimers(); });

  it("an unmounted hub's catalogue load does not write the races it booted on", async () => {
    // Booted on a cleared cache, then replaced once the real row loaded.
    store = {};
    const { unmount } = render(<RunningCoach onSignOut={() => {}} />);
    await settle();
    unmount();
    store = { ...FULL };
    await act(async () => { resolveCatalogue!([]); });
    await settle();
    expect(store[STORAGE_KEYS.RACES]).toBe(RACES);
  });

  it("a hub mounted on an unloaded store writes nothing", async () => {
    loaded = false;
    store = {};
    render(<RunningCoach onSignOut={() => {}} />);
    await settle();
    expect(store).toEqual({});
  });
});
