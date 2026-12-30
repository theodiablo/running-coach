import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import RunningCoach from "./RunningCoach";
import { STORAGE_KEYS } from "./constants";
import type { RacesState } from "./types";

let store: Record<string, unknown> = {};

vi.mock("./db", () => ({
  db: {
    get: async (k: string) => store[k] ?? null,
    set: (k: string, v: unknown) => { store[k] = v; },
  },
  currentUserId: () => "test-user",
  flushNow: async () => {},
  isStoreLoaded: () => true,
  storeGeneration: () => 0,
  isStoreReconciled: () => true,
  subscribeStoreReconciled: () => () => {},
  isCached: () => true,
}));

const TARGET = "barcelona-half-marathon-2027-02-21";
const OTHER = "valencia-10k-2026-11-15";
const NEW = "sevilla-marathon-2027-02-28";
const SEVILLA = {
  id: "sevilla-marathon", name: "Sevilla Marathon", verified: true,
  editions: [{ id: NEW, date: "2027-02-28", distanceKm: 42.2, verified: true }],
};
vi.mock("./races", () => ({
  listKnownRaces: async () => [
    { id: "barcelona-half-marathon", name: "Mitja Barcelona", verified: true,
      editions: [{ id: TARGET, date: "2027-02-21", distanceKm: 21.1, verified: true }] },
    { id: "valencia-10k", name: "Valencia 10K", verified: true,
      editions: [{ id: OTHER, date: "2026-11-15", distanceKm: 10, verified: true }] },
  ],
  searchRaces: async () => ({ races: [SEVILLA], next: null, total: 1 }),
  peekRaceSearch: () => ({ races: [SEVILLA], next: null, total: 1 }),
  raceSearchVersion: () => 0,
  listRaceCountries: async () => [],
  addRace: vi.fn(),
  addEdition: vi.fn(),
  reportRace: vi.fn(),
}));
vi.mock("./raceField", async (orig) => ({
  ...(await orig<typeof import("./raceField")>()),
  fetchRaceField: async () => null,
  fetchMyMembership: async () => null,
}));

const SETTINGS = {
  name: "Ada", onboarded: true, raceDate: "2027-02-21", distanceKm: 21.1, goalSec: 6300, targetEditionId: TARGET,
};
const PLAN = {
  raceDate: "2027-02-21", distanceKm: 21.1, goalSec: 6300,
  weeks: [{ weekNumber: 1, startDate: "2026-09-28", phase: "BASE", sessions: [] }],
};
const part = (editionId: string, label: string, raceDate: string, distanceKm: number) =>
  ({ editionId, raceId: editionId.replace(/-\d{4}-\d{2}-\d{2}$/, ""), label, raceDate, distanceKm, status: "wishlist" });
const listed = () => ((store[STORAGE_KEYS.RACES] as RacesState).participations || []).map(p => p.editionId);

const openRaces = async () => {
  render(<RunningCoach onSignOut={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Races" }));
};
const removeButton = async (label: string) => {
  const title = await screen.findByText(label, {}, { timeout: 5000 });
  const card = title.closest(".rounded-2xl") as HTMLElement;
  return within(card).getByRole("button", { name: "Remove" });
};

describe("RunningCoach race list", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-28T10:00:00"));
    store = {
      [STORAGE_KEYS.SETTINGS]: SETTINGS, [STORAGE_KEYS.PLAN]: PLAN,
      [STORAGE_KEYS.RACES]: { participations: [
        part(TARGET, "Mitja Barcelona 2027", "2027-02-21", 21.1),
        part(OTHER, "Valencia 10K 2026", "2026-11-15", 10),
      ], seenBadges: [] },
    };
  });
  afterEach(() => { vi.useRealTimers(); });

  it("asks before taking the race the plan trains for off the list, and keeps it on Keep", async () => {
    await openRaces();
    fireEvent.click(await removeButton("Mitja Barcelona 2027"));
    const dialog = screen.getByRole("dialog", { name: "Remove the race you train for?" });
    expect(dialog).toHaveTextContent("Your plan still trains for Mitja Barcelona 2027");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    expect(listed()).toContain(TARGET);
    fireEvent.click(await removeButton("Mitja Barcelona 2027"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(listed()).not.toContain(TARGET));
  });

  it("removes another race at once, and Undo puts back that race alone", async () => {
    await openRaces();
    fireEvent.click(await removeButton("Valencia 10K 2026"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(listed()).toEqual([TARGET]));
    expect(screen.getByText("Race removed from your list")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(listed()).toEqual([TARGET, OTHER]));
  });

  it("puts a race set as the target on the list, so the race trained for is always listed", async () => {
    await openRaces();
    fireEvent.click(screen.getByRole("tab", { name: "Find a race" }));
    fireEvent.click(await screen.findByText("Sevilla Marathon"));
    fireEvent.click(await screen.findByRole("button", { name: /Train for this race/ }));
    await waitFor(() => expect(listed()).toContain(NEW));
    const added = (store[STORAGE_KEYS.RACES] as RacesState).participations.find(p => p.editionId === NEW);
    expect(added).toMatchObject({ status: "wishlist", raceDate: "2027-02-28", distanceKm: 42.2 });
  });
});
