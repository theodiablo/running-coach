import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { LIVE_SHARE_KEY, UPDATE_DISMISSED_KEY } from "../constants";
import { ymd } from "../utils/format";
import type { AppUpdate } from "../utils/version";
import type { Run, SettingsState } from "../types";

vi.mock("../telemetry", () => ({ track: vi.fn() }));
vi.mock("../live/shareLinkStore", () => ({
  readCachedShareLink: () => "A".repeat(22),
  fetchShareLink: () => Promise.resolve("A".repeat(22)),
  ensureShareLink: () => Promise.resolve(null),
  rotateShareLink: () => Promise.resolve({ token: null }),
}));
vi.mock("../components/races/FieldIntroCard", () => ({ FieldIntroCard: () => <p>field intro</p> }));
const startPlayUpdate = vi.fn();
vi.mock("../storeBridge", async (orig) => ({ ...(await orig<typeof import("../storeBridge")>()), startPlayUpdate: (i: boolean) => startPlayUpdate(i) }));
const { Dashboard } = await import("./Dashboard");

const NOW = new Date("2026-10-14T18:00:00");
vi.useFakeTimers({ shouldAdvanceTime: true });
vi.setSystemTime(NOW);
const inDays = (n: number) => { const d = new Date(NOW); d.setDate(d.getDate() + n); return ymd(d); };

const settings = { raceDate: "", distanceKm: "", goalSec: "", raceFieldIntroSeen: true } as unknown as SettingsState;
const week = { weekNumber: 1, startDate: inDays(-6), phase: "Build", sessions: [
  { id: "s1", date: inDays(-2), type: "EASY", km: 5, desc: "", pace: "", done: false }] };

// Every card that ranks above the update when nothing has started: the slot's top
// (a race date change), the race-week link and an overdue session.
const renderDash = (availableUpdate: AppUpdate | null, over: Record<string, unknown> = {}) => {
  const props = {
    runs: [] as Run[], plan: { raceDate: "", weeks: [week] }, settings,
    races: { participations: [{ editionId: "e1", label: "City 10K", raceDate: inDays(3), distanceKm: 10, status: "wishlist" }], seenBadges: null },
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
    stretchLog: [], openStretch: vi.fn(), saveSettings: vi.fn(),
    dateChanges: [{ isTarget: false, editionId: "e1", label: "City 10K", from: inDays(3), to: inDays(4) }],
    applyRaceDateChange: vi.fn(), keepRaceDate: vi.fn(),
    availableUpdate, ...over,
  };
  render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
};
const play = (status: string, progress: number | null = null): AppUpdate => ({ via: "play", versionCode: 42, status, progress });

beforeEach(() => { localStorage.clear(); localStorage.setItem(LIVE_SHARE_KEY, "1"); });
afterEach(cleanup);

// Guard: Play's dialog is the only prompt on Android, so once the runner taps
// Update the Home card is the only sign anything happened. New slot cards go below it.
describe("Dashboard · a Play update the runner started", () => {
  it.each(["pending", "downloading"])("shows the %s download ahead of every other card", (status) => {
    renderDash(play(status, status === "downloading" ? 0.4 : null));
    expect(screen.getByText("Downloading the update")).toBeInTheDocument();
    if (status === "downloading") expect(screen.getByText("40%")).toBeInTheDocument();
    expect(screen.queryByText(/City 10K/)).toBeNull();
    expect(screen.queryByText(/session still open/)).toBeNull();
  });

  it("offers the restart ahead of every other card once downloaded", () => {
    renderDash(play("downloaded"));
    expect(screen.getByRole("button", { name: "Restart" })).toBeInTheDocument();
    expect(screen.queryByText(/session still open/)).toBeNull();
  });

  it("offers a retry ahead of every other card when the download failed", () => {
    renderDash(play("failed"));
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText(/session still open/)).toBeNull();
  });

  it("hands the slot back when the runner declines the retry or sets it aside", async () => {
    startPlayUpdate.mockResolvedValue("declined");
    renderDash(play("failed"), { dateChanges: [], races: { participations: [], seenBadges: null } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(startPlayUpdate).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
    expect(screen.getByText(/session still open/)).toBeInTheDocument();
    cleanup();
    renderDash(play("failed"), { dateChanges: [], races: { participations: [], seenBadges: null } });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.getByText(/session still open/)).toBeInTheDocument();
  });

  it("opens Google Play when its flow can't start the retry", async () => {
    startPlayUpdate.mockResolvedValue(null);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    renderDash(play("failed"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(open).toHaveBeenCalled());
    vi.restoreAllMocks();
  });

  it("holds the restart back while a run records, and gives the slot back", () => {
    renderDash(play("downloaded"), { recorderOpen: true, dateChanges: [] });
    expect(screen.queryByRole("button", { name: "Restart" })).toBeNull();
    expect(screen.getByText(/session still open/)).toBeInTheDocument();
  });

  it("never lets an unstarted Play offer, which renders nothing, take the slot", () => {
    renderDash(play("unknown"), { dateChanges: [], races: { participations: [], seenBadges: null }, plan: null,
      reviewCard: { ask: 1, onSeen: vi.fn(), onAnswer: vi.fn() } });
    expect(screen.queryByText("Downloading the update")).toBeNull();
    expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
  });

  it("keeps a store update below the other cards, and gives up the slot once dismissed", () => {
    const quiet = { dateChanges: [], races: { participations: [], seenBadges: null }, plan: null,
      reviewCard: { ask: 1, onSeen: vi.fn(), onAnswer: vi.fn() } };
    renderDash({ via: "store", version: "9.9.9" }, { dateChanges: [], races: { participations: [], seenBadges: null } });
    expect(screen.getByText(/session still open/)).toBeInTheDocument();
    expect(screen.queryByText("Update available")).toBeNull();
    cleanup();
    renderDash({ via: "store", version: "9.9.9" }, quiet);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
    cleanup();
    localStorage.setItem(UPDATE_DISMISSED_KEY, "9.9.9");
    renderDash({ via: "store", version: "9.9.9" }, quiet);
    expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
  });
});
