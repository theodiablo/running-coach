import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import RunningCoach from "./RunningCoach";
import { STORAGE_KEYS } from "./constants";
import { loadRunDraft, saveRunDraft } from "./utils/runDraft";

// A recorded run on the review screen exists nowhere else: leaving that screen must never cost it.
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
const routes = vi.hoisted(() => ({ deleteRoute: vi.fn(async () => {}), uploaded: null as [string, string] | null }));
vi.mock("./routes", async (orig) => ({ ...(await orig<typeof import("./routes")>()), deleteRoute: routes.deleteRoute,
  flushPendingRoutes: (cb: (tmp: string, id: string) => void) => { if (routes.uploaded) cb(...routes.uploaded); } }));
vi.mock("./views/RacesView", () => ({ RacesView: () => <div>races tab</div> }));

const ONBOARDED = { name: "Ada", onboarded: true, raceDate: "", distanceKm: "", goalSec: "", targetEditionId: null, stretchSuggest: false };
const DRAFT = { date: "2026-11-25", type: "EASY", km: 6.35, durationSec: 2317, source: "gps" as const, routeId: "r1", bestEfforts: {} };
const boot = async () => { render(<RunningCoach onSignOut={() => {}} user={{ id: "test-user" } as never}/>); await act(async () => {}); await act(async () => {}); };
const TRACK = "Track a run live";
const bar = () => screen.queryByRole("button", { name: /Run finished, not saved yet/ });

beforeEach(() => {
  localStorage.clear(); routes.deleteRoute.mockClear(); routes.uploaded = null;
  store = { [STORAGE_KEYS.RACES]: { participations: [], seenBadges: [] }, [STORAGE_KEYS.SETTINGS]: ONBOARDED };
  saveRunDraft("test-user", DRAFT);
});
afterEach(cleanup);

describe("RunningCoach: a recorded run waiting to be saved", () => {
  it("comes back after a restart, survives leaving the review, and goes once saved", async () => {
    await boot();
    fireEvent.click(bar()!);
    expect(screen.getByText("Save your run")).toBeInTheDocument();
    expect(bar()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Races" }));
    expect(screen.queryByText("Save your run")).toBeNull();
    fireEvent.click(bar()!);
    fireEvent.click(screen.getByRole("button", { name: "Save run" }));
    expect(bar()).toBeNull();
    expect(loadRunDraft("test-user")).toBeNull();
    expect((store[STORAGE_KEYS.RUNS] as { km: number }[]).map(r => r.km)).toEqual([6.35]);
  });

  it("is thrown away, trace included, only through Discard and its confirm", async () => {
    await boot();
    fireEvent.click(bar()!);
    fireEvent.click(screen.getByRole("button", { name: "Discard this run" }));
    expect(loadRunDraft("test-user")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(loadRunDraft("test-user")).toBeNull();
    expect(routes.deleteRoute).toHaveBeenCalledWith("r1");
    expect(bar()).toBeNull();
    expect(store[STORAGE_KEYS.RUNS] ?? []).toEqual([]);
  });

  it("is opened instead of a second recording, which would overwrite it", async () => {
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "Add a run" }));
    fireEvent.click(screen.getByText(TRACK));
    expect(screen.getByText("Save your run")).toBeInTheDocument();
    expect(screen.getByText("Save or discard this one first")).toBeInTheDocument();
    expect(loadRunDraft("test-user")).toMatchObject({ km: 6.35 });
  });

  it("takes the route id when its offline trace uploads", async () => {
    const { routeId: _routeId, ...noRoute } = DRAFT;
    saveRunDraft("test-user", { ...noRoute, routeTmp: "rt1", routePending: true });
    routes.uploaded = ["rt1", "r9"];
    await boot();
    expect(loadRunDraft("test-user")).toMatchObject({ routeId: "r9", routePending: false });
    expect(loadRunDraft("test-user")?.routeTmp).toBeUndefined();
  });

  it("is not shown to another account on the same device", async () => {
    saveRunDraft("someone-else", DRAFT);
    await boot();
    expect(bar()).toBeNull();
  });
});
