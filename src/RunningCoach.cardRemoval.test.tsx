import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import RunningCoach from "./RunningCoach";
import { STORAGE_KEYS } from "./constants";
import { supabase } from "./supabase";

// Deleting a run takes its public card pages with it; a failed removal waits for the sweep.
let store: Record<string, unknown> = {};
vi.mock("./db", () => ({
  db: { get: async (k: string) => store[k] ?? null, set: (k: string, v: unknown) => { store[k] = v; } },
  currentUserId: () => "test-user",
  flushNow: async () => {},
  isStoreLoaded: () => true,
  storeGeneration: () => 0,
  isStoreReconciled: () => true,
  subscribeStoreReconciled: () => () => {},
  isCached: () => true,
}));
vi.mock("./races", () => ({ listKnownRaces: async () => [], peekRaceSearch: () => null, raceSearchVersion: () => 0, searchRaces: async () => ({ races: [], next: null, total: 0 }), addRace: vi.fn(), addEdition: vi.fn(), reportRace: vi.fn() }));
vi.mock("./telemetry", () => ({ track: vi.fn() }));
vi.mock("./views/RacesView", () => ({ RacesView: () => <div>races tab</div> }));
const pub = vi.hoisted(() => ({ sweep: vi.fn() }));
vi.mock("./share/shareLinkPublish", async (orig) => ({
  ...(await orig<typeof import("./share/shareLinkPublish")>()), sweepOrphanedCards: pub.sweep, listMyCards: async () => [],
}));

const SETTINGS = { name: "Ada", onboarded: true, raceDate: "", distanceKm: "", goalSec: "", targetEditionId: null, stretchSuggest: false };
const RUN = { id: "run-1", date: "2026-11-25", type: "EASY", km: 5, durationSec: 1800 };

let invoke: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  invoke = vi.fn().mockResolvedValue({ data: { status: "ok" }, error: null });
  vi.spyOn(supabase, "functions", "get").mockReturnValue({ invoke } as never);
  pub.sweep.mockReset().mockResolvedValue(true);
  store = { [STORAGE_KEYS.RACES]: { participations: [], seenBadges: [] }, [STORAGE_KEYS.SETTINGS]: SETTINGS, [STORAGE_KEYS.RUNS]: [RUN] };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const deleteTheRun = async () => {
  render(<RunningCoach onSignOut={() => {}} user={{ id: "test-user" } as never}/>);
  await act(async () => {}); await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Progress" }));
  fireEvent.click(await screen.findByRole("tab", { name: "History" }, { timeout: 5000 }));
  fireEvent.click(await screen.findByRole("button", { name: "Delete run" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  await act(async () => {});
};

describe("RunningCoach: deleting a run", () => {
  it("removes the run's card pages, and sweeps with the ids from the store cache", async () => {
    await deleteTheRun();
    expect(invoke).toHaveBeenCalledWith("share-card-publish", expect.objectContaining({ body: { action: "remove_run", runId: "run-1" } }));
    expect((store[STORAGE_KEYS.RUNS] as unknown[]).length).toBe(0);
    expect(pub.sweep).toHaveBeenCalled();
    expect([...pub.sweep.mock.calls[0]![0]]).toEqual(["run-1"]);
  });

  it("remembers the run when the removal fails, for the sweep to retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    invoke.mockResolvedValue({ data: null, error: { context: { status: 503 } } });
    await deleteTheRun();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(JSON.parse(localStorage.getItem("rc_card_removals") ?? "null")).toEqual({ userId: "test-user", runIds: ["run-1"] });
    vi.useRealTimers();
  });
});
