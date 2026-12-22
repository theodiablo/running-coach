import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { OnboardingWizard } from "./OnboardingWizard";
import { LANDING_INTENT_KEY, captureJoinIntent } from "../utils/landingIntent";
import { ymd } from "../utils/format";
import type { SettingsState } from "../types";

const h = vi.hoisted(() => ({ races: [] as unknown[], found: [] as unknown[] }));
vi.mock("../races", () => ({
  listKnownRaces: vi.fn(async () => h.races),
  searchRaces: vi.fn(async () => ({ races: h.found, next: null, total: h.found.length })),
  peekRaceSearch: vi.fn(() => null), raceSearchVersion: () => 0, listRaceCountries: vi.fn(async () => []),
}));

const TOKEN = "0123456789abcdef0123456789abcdef";
const EDITION = "bilbao-half-2099-04-11";
const raceRow = { id: "bilbao-half", name: "Bilbao Half", distances: [21.1], editions: [{ id: EDITION, date: "2099-04-11", distanceKm: 21.1, elevation: 0, verified: true }] };

afterEach(cleanup);
beforeEach(() => { localStorage.clear(); h.races = [raceRow]; h.found = []; captureJoinIntent({ token: TOKEN, editionId: EDITION, auth: "signup" }); });

const passGate = () => {
  fireEvent.click(screen.getByText("No, none apply"));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("Continue"));
};

const setup = (settings: Partial<SettingsState> = {}) => {
  const onSaveProgress = vi.fn();
  const onComplete = vi.fn();
  render(<OnboardingWizard settings={{ onboardStep: 0, intent: null, ...settings } as SettingsState}
    onSaveProgress={onSaveProgress} onComplete={onComplete}
    addRace={vi.fn()} addEdition={vi.fn()} refreshCatalogue={vi.fn()} showToast={vi.fn()}/>);
  return { onSaveProgress, onComplete };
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
    expect(onSaveProgress.mock.calls[0]![1]).toBe(4);
  });

  it("falls back to the normal picker, silently, when the edition no longer resolves", async () => {
    h.races = [];
    setup({ onboardStep: 3 });
    await waitFor(() => expect(screen.getByText("Search the catalogue for your race.")).toBeInTheDocument());
    expect(screen.queryByText("Bilbao Half 2099")).toBeNull();
  });

  it("a runner already on the fitness branch never sees the invited race", async () => {
    setup({ onboardStep: 3, intent: "fitness" });
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText("Bilbao Half 2099")).toBeNull();
  });

  it("Skip builds no plan: the invited race is not applied before the race step", async () => {
    const { onComplete } = setup({ onboardStep: 2 });
    await new Promise(r => setTimeout(r, 20));
    fireEvent.click(screen.getByText("Skip"));
    passGate();
    expect(onComplete.mock.calls[0]![0].plan.distanceKm).toBe("");
    expect(onComplete.mock.calls[0]![0].plan.targetEditionId).toBeNull();
  });

  it("Skip after seeing the pre-picked race still builds nothing", async () => {
    const { onComplete } = setup({ onboardStep: 3 });
    await screen.findByText("Bilbao Half 2099");
    fireEvent.click(screen.getByText("Skip"));
    passGate();
    expect(onComplete.mock.calls[0]![0].plan.distanceKm).toBe("");
    expect(onComplete.mock.calls[0]![0].plan.targetEditionId).toBeNull();
  });

  it("choosing Fitness after the pre-pick landed builds a block plan with no target edition", async () => {
    const { onComplete } = setup({ onboardStep: 3 });
    await screen.findByText("Bilbao Half 2099");
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    fireEvent.click(screen.getByText("I'm just getting started"));
    fireEvent.click(screen.getByText("2–3× a week"));
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(screen.getByText("Continue"));
    passGate();
    fireEvent.click(screen.getByText("Get started"));
    expect(onComplete.mock.calls[0]![0].plan).toMatchObject({ goalKind: "block", raceDate: "", targetEditionId: null });
  });

  it("choosing Live after the pre-pick landed does not carry the invited race", async () => {
    setup({ onboardStep: 3 });
    await screen.findByText("Bilbao Half 2099");
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    fireEvent.click(screen.getByText("Let people follow my race"));
    expect(screen.queryByText("Bilbao Half 2099")).toBeNull();
    expect(screen.getByRole("button", { name: /Continue|Next/i })).toBeDisabled();
  });

  it("does nothing without a stash", async () => {
    localStorage.clear();
    setup({ onboardStep: 3 });
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText("Bilbao Half 2099")).toBeNull();
  });
});

describe("OnboardingWizard: a race found by search", () => {
  it("says why a race run today can't be picked, even after manual entry was opened", async () => {
    localStorage.clear();
    const today = ymd(new Date());
    h.found = [{ ...raceRow, id: "today-10k", name: "Today 10K", editions: [{ id: "today-10k-1", date: today, distanceKm: 10, elevation: 0, verified: true }] }];
    setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("I'm training for a race"));
    fireEvent.click(screen.getByText("Just enter it for myself →"));
    fireEvent.click(await screen.findByRole("button", { name: /Today 10K/ }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });
});
