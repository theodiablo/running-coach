import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { OnboardingWizard } from "./OnboardingWizard";
import { LANDING_INTENT_KEY, captureJoinIntent } from "../utils/landingIntent";
import type { SettingsState } from "../types";

const h = vi.hoisted(() => ({ races: [] as unknown[] }));
vi.mock("../races", () => ({
  listKnownRaces: vi.fn(async () => h.races),
  searchRaces: vi.fn(async () => ({ races: [], next: null, total: 0 })),
  peekRaceSearch: vi.fn(() => null), raceSearchVersion: () => 0, listRaceCountries: vi.fn(async () => []),
}));

const TOKEN = "0123456789abcdef0123456789abcdef";
const EDITION = "bilbao-half-2099-04-11";
const raceRow = { id: "bilbao-half", name: "Bilbao Half", distances: [21.1], editions: [{ id: EDITION, date: "2099-04-11", distanceKm: 21.1, elevation: 0, verified: true }] };

afterEach(cleanup);
beforeEach(() => { localStorage.clear(); h.races = [raceRow]; captureJoinIntent({ token: TOKEN, editionId: EDITION, auth: "signup" }); });

const setup = (settings: Partial<SettingsState> = {}) => {
  const onSaveProgress = vi.fn();
  render(<OnboardingWizard settings={{ onboardStep: 0, intent: null, ...settings } as SettingsState}
    onSaveProgress={onSaveProgress} onComplete={vi.fn()}
    addRace={vi.fn()} addEdition={vi.fn()} refreshCatalogue={vi.fn()} showToast={vi.fn()}/>);
  return { onSaveProgress };
};

describe("OnboardingWizard: invited race", () => {
  it("pre-picks the invited race on the race step, and Back still reaches the intent step", async () => {
    setup({ onboardStep: 3 });
    expect(await screen.findByText("Bilbao Half 2099")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(screen.getByText("I'm training for a race")).toBeInTheDocument();
  });

  it("only peeks: the stash is still there for the app to spend", async () => {
    setup({ onboardStep: 3 });
    await screen.findByText("Bilbao Half 2099");
    expect(localStorage.getItem(LANDING_INTENT_KEY)).not.toBeNull();
  });

  it("continues to the goal step with the race chosen", async () => {
    const { onSaveProgress } = setup({ onboardStep: 3 });
    await screen.findByText("Bilbao Half 2099");
    fireEvent.click(screen.getByRole("button", { name: /continue|next/i }));
    await waitFor(() => expect(onSaveProgress).toHaveBeenCalled());
    expect(onSaveProgress.mock.calls[0][1]).toBe(4);
  });

  it("falls back to the normal picker, silently, when the edition no longer resolves", async () => {
    h.races = [];
    setup({ onboardStep: 3 });
    await waitFor(() => expect(screen.getByText("Search the catalogue for your race.")).toBeInTheDocument());
    expect(screen.queryByText("Bilbao Half 2099")).toBeNull();
  });

  it("does not override a runner who chose the fitness branch", async () => {
    setup({ onboardStep: 3, intent: "fitness" });
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText("Bilbao Half 2099")).toBeNull();
  });

  it("does nothing without a stash", async () => {
    localStorage.clear();
    setup({ onboardStep: 3 });
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText("Bilbao Half 2099")).toBeNull();
  });
});
