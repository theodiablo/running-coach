import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { RaceSheet } from "../modals/RaceSheet";
import { Dashboard } from "../views/Dashboard";
import { addDays, ymd } from "../utils/format";
import type { CatalogueRace, Plan, RacesState, Run, SettingsState } from "../types";

const NOW = new Date("2026-03-12T09:00:00");
const TODAY = ymd(NOW);
const RACE_DATE = addDays(TODAY, 4);
const FAR_DATE = addDays(TODAY, 60);

vi.mock("../telemetry", () => ({ track: vi.fn() }));
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

const ACTION = { name: "Pacing plan" };

const race = (date: string, elevation = 0): CatalogueRace => ({
  id: "r", slug: "half", name: "City Half", city: "Bilbao", country: "ES", verified: true, url: null,
  editions: [{ id: "ed-1", date, distanceKm: 21.0975, elevation }],
});

const settingsOf = (over: Record<string, unknown> = {}) =>
  ({ raceDate: RACE_DATE, distanceKm: 21.0975, goalSec: 6300, raceElevation: 0, targetEditionId: "ed-1", ...over }) as unknown as SettingsState;

const sheet = (over: { isPremium?: boolean; premiumOpen?: boolean; settings?: SettingsState; runs?: Run[] } = {}) => render(
  <RaceSheet race={race(RACE_DATE)} editionId="ed-1" byId={{}} settings={over.settings ?? settingsOf()} runs={over.runs ?? []}
    isPremium={over.isPremium} premiumOpen={over.premiumOpen} addWishlist={vi.fn()} setGoal={vi.fn()} removePart={vi.fn()} promote={vi.fn()}
    saveResult={vi.fn()} report={vi.fn()} onPublicNameSaved={vi.fn()} onClose={vi.fn()}/>);

describe("Pacing plan on the race page", () => {
  it("shows a free runner nothing", () => {
    sheet({ isPremium: false });
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });

  it("offers it to a free runner in the premium cohort, never to one outside it", () => {
    sheet({ isPremium: false, premiumOpen: true });
    expect(screen.getByRole("button", ACTION)).toBeInTheDocument();
  });
  it("offers it to a premium runner on the target race, and the finish equals the goal", () => {
    sheet({ isPremium: true });
    fireEvent.click(screen.getByRole("button", ACTION));
    const dialog = screen.getByRole("dialog", { name: "Race-day pacing plan" });
    expect(within(dialog).getByTestId("checkpoint-finish")).toHaveTextContent("1:45:00");
    expect(within(dialog).getByTestId("pacing-target")).toHaveTextContent("1:45:00");
    expect(within(dialog).queryByText(/projection/)).toBeNull();
  });

  it("switching to a faster-late plan keeps the finish on the goal", () => {
    sheet({ isPremium: true });
    fireEvent.click(screen.getByRole("button", ACTION));
    fireEvent.click(screen.getByRole("radio", { name: "Faster second half" }));
    expect(screen.getByTestId("checkpoint-finish")).toHaveTextContent("1:45:00");
    expect(screen.getByTestId("checkpoint-5k")).toBeInTheDocument();
  });

  it("is absent on a race that is not the target", () => {
    sheet({ isPremium: true, settings: settingsOf({ targetEditionId: "other" }) });
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });

  it("is absent with no goal and nothing to project from", () => {
    sheet({ isPremium: true, settings: settingsOf({ goalSec: "" }) });
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });

  it("falls back to a labelled projection when there is no goal", () => {
    const runs = [{ id: "a", date: addDays(TODAY, -5), type: "EASY", km: 10, durationSec: 3000 } as Run];
    sheet({ isPremium: true, settings: settingsOf({ goalSec: "" }), runs });
    fireEvent.click(screen.getByRole("button", ACTION));
    expect(screen.getByText("Predicted time")).toBeInTheDocument();
    expect(screen.getByText(/prediction from your recent runs/)).toBeInTheDocument();
  });

  it("adds the hills line only when a significant climb is known", () => {
    sheet({ isPremium: true, settings: settingsOf({ raceElevation: 400 }) });
    fireEvent.click(screen.getByRole("button", ACTION));
    expect(screen.getByText(/climbs about 400 m/)).toBeInTheDocument();
    cleanup();
    sheet({ isPremium: true });
    fireEvent.click(screen.getByRole("button", ACTION));
    expect(screen.queryByText(/climbs about/)).toBeNull();
  });
});

const planOf = (date: string) =>
  ({ raceDate: date, weeks: [{ weekNumber: 1, startDate: addDays(date, -3), phase: "RACE",
    sessions: [{ id: "race", date, type: "RACE", desc: "Race Day", km: 21.0975, pace: 300, editionId: null }] }] } as unknown as Plan);

const dash = (raceDate: string, isPremium: boolean) => render(
  <Dashboard {...({
    runs: [], plan: planOf(raceDate), settings: settingsOf({ raceDate, targetEditionId: null }),
    races: { participations: [], seenBadges: null } as RacesState, isPremium,
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(), linkSess: vi.fn(),
    unlinkSess: vi.fn(), openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
  } as unknown as React.ComponentProps<typeof Dashboard>)}/>);

describe("Pacing plan on the Home phase card", () => {
  it("links premium runners to it during race week", () => {
    dash(RACE_DATE, true);
    fireEvent.click(screen.getByRole("button", ACTION));
    expect(screen.getByTestId("checkpoint-finish")).toHaveTextContent("1:45:00");
  });

  it("shows free runners nothing during race week", () => {
    dash(RACE_DATE, false);
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });

  it("stays quiet before race week, even for premium", () => {
    dash(FAR_DATE, true);
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });
});
