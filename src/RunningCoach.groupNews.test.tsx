import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import RunningCoach from "./RunningCoach";
import { STORAGE_KEYS } from "./constants";

// Home's group news is hub state: seeing the group or leaving it must void it for good.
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
vi.mock("./raceGroup", async (orig) => ({
  ...(await orig<typeof import("./raceGroup")>()),
  fetchGroupNews: vi.fn(async () => ({
    key: "k", editionId: "e1", race: { name: "Behobia", date: "2099-11-08" }, label: "Behobia 2099", canInvite: true, goalShown: false,
    news: { name: "Marta G.", goalSec: null, viaMe: false, count: 1 },
  })),
  markGroupSeen: vi.fn(async () => true),
}));
vi.mock("./views/RacesView", () => ({
  RacesView: ({ clearGroupNews }: { clearGroupNews?: (id?: string) => void }) => (
    <div>races tab<button onClick={() => clearGroupNews?.("e1")}>seen on the race page</button></div>
  ),
}));

const ONBOARDED = { name: "Ada", onboarded: true, raceDate: "", distanceKm: "", goalSec: "", targetEditionId: null };
const boot = async () => { render(<RunningCoach onSignOut={() => {}} user={{ id: "test-user" } as never}/>); await act(async () => {}); await act(async () => {}); };

beforeEach(() => { localStorage.clear(); store = { [STORAGE_KEYS.RACES]: { participations: [], seenBadges: [] }, [STORAGE_KEYS.SETTINGS]: ONBOARDED }; });
afterEach(cleanup);

describe("RunningCoach: Home's group news", () => {
  it("is gone from Home once the group was seen on the race page", async () => {
    await boot();
    expect(screen.getByText("Marta G. is running it with you.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Races" }));
    fireEvent.click(await screen.findByText("seen on the race page"));
    fireEvent.click(screen.getByTitle("Back to Home"));
    expect(screen.queryByText(/is running it with you/)).toBeNull();
  });
});
