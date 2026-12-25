import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { RaceSheet } from "../modals/RaceSheet";
import { Dashboard } from "../views/Dashboard";
import { RaceBriefingSheet } from "../modals/RaceBriefingSheet";
import { raceBriefing } from "../utils/raceBriefing";
import { addDays, ymd } from "../utils/format";
import type { CatalogueRace, Plan, RacesState, Run, SettingsState } from "../types";

const NOW = new Date("2026-03-12T09:00:00");
const TODAY = ymd(NOW);
const RACE_DATE = addDays(TODAY, 4);
const FAR_DATE = addDays(TODAY, 60);

vi.mock("../telemetry", () => ({ track: vi.fn() }));
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

const ACTION = { name: "Race-week briefing" };

const planOf = (date: string) =>
  ({ raceDate: date, weeks: [{ weekNumber: 1, startDate: addDays(date, -6), phase: "RACE",
    sessions: [
      { id: "s1", date: addDays(date, -2), type: "EASY", desc: "", km: 5, pace: 360 },
      { id: "race", date, type: "RACE", desc: "Race Day", km: 21.0975, pace: 300, editionId: null },
    ] }] } as unknown as Plan);

const settingsOf = (over: Record<string, unknown> = {}) =>
  ({ raceDate: RACE_DATE, distanceKm: 21.0975, goalSec: 6300, raceElevation: 0, targetEditionId: "ed-1", ...over }) as unknown as SettingsState;

const race = (date: string): CatalogueRace => ({
  id: "r", slug: "half", name: "City Half", city: "Bilbao", country: "ES", verified: true, url: null,
  editions: [{ id: "ed-1", date, distanceKm: 21.0975, elevation: 0 }],
});

const sheet = (isPremium: boolean | undefined, date = RACE_DATE, premiumOpen = false) => render(
  <RaceSheet race={race(date)} editionId="ed-1" byId={{}} settings={settingsOf({ raceDate: date })} plan={planOf(date)} runs={[] as Run[]}
    isPremium={isPremium} {...{ premiumOpen }} addWishlist={vi.fn()} setGoal={vi.fn()} removePart={vi.fn()} promote={vi.fn()}
    saveResult={vi.fn()} report={vi.fn()} onPublicNameSaved={vi.fn()} onClose={vi.fn()}/>);

const dash = (raceDate: string, isPremium: boolean) => render(
  <Dashboard {...({
    runs: [], plan: planOf(raceDate), settings: settingsOf({ raceDate, targetEditionId: null }),
    races: { participations: [], seenBadges: null } as RacesState, isPremium,
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(), linkSess: vi.fn(),
    unlinkSess: vi.fn(), openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
  } as unknown as React.ComponentProps<typeof Dashboard>)}/>);

describe("Race-week briefing on the race page", () => {
  it("shows a free runner nothing", () => {
    sheet(false);
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });
  it("shows a free runner in the premium cohort nothing: it has no inner gate", () => {
    sheet(false, RACE_DATE, true);
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });
  it("opens for a premium runner in race week", () => {
    sheet(true);
    fireEvent.click(screen.getByRole("button", ACTION));
    const dialog = screen.getByRole("dialog", { name: "Race-week briefing" });
    expect(within(dialog).getByTestId("briefing-goal")).toHaveTextContent("1:45:00");
    fireEvent.click(within(dialog).getByRole("button", { name: "Open the pacing plan" }));
    expect(screen.getByRole("dialog", { name: "Race-day pacing plan" })).toBeInTheDocument();
  });
  it("is absent before race week", () => {
    sheet(true, FAR_DATE);
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });
});

describe("Race-week briefing on the Home phase card", () => {
  it("links premium runners to it during race week", () => {
    dash(RACE_DATE, true);
    fireEvent.click(screen.getByRole("button", ACTION));
    expect(screen.getByTestId("briefing-race")).toHaveTextContent("4 days to go");
  });
  it("shows free runners nothing", () => {
    dash(RACE_DATE, false);
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });
  it("stays quiet before race week, even for premium", () => {
    dash(FAR_DATE, true);
    expect(screen.queryByRole("button", ACTION)).toBeNull();
  });
});

describe("RaceBriefingSheet", () => {
  it("omits sections with no data and closes", () => {
    const b = raceBriefing({ plan: planOf(RACE_DATE), settings: settingsOf({ goalSec: "" }), runs: [], today: TODAY })!;
    const onClose = vi.fn();
    render(<RaceBriefingSheet briefing={b} onClose={onClose}/>);
    expect(screen.queryByTestId("briefing-goal")).toBeNull();
    expect(screen.queryByTestId("briefing-pacing")).toBeNull();
    expect(screen.queryByTestId("briefing-built")).toBeNull();
    expect(screen.getByTestId("briefing-remaining")).toHaveTextContent("5 km");
    expect(screen.getByTestId("briefing-reminders")).toBeInTheDocument();
    expect(screen.getByTestId("briefing-race")).toHaveTextContent("climb not known");
  });
});
