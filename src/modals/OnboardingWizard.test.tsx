import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { OnboardingWizard } from "./OnboardingWizard";
import { LIVE_SHARE_KEY } from "../constants";
import { captureJoinIntent, capturePlanIntent } from "../utils/landingIntent";
import type { SettingsState } from "../types";

const TOKEN = "A".repeat(22);
const ensureShareLink = vi.fn(() => Promise.resolve<string | null>(TOKEN));
const countSignupSource = vi.hoisted(() => vi.fn());
vi.mock("../utils/signupSource", async (orig) => ({ ...(await orig<typeof import("../utils/signupSource")>()), countSignupSource }));
const countSignupLink = vi.hoisted(() => vi.fn());
vi.mock("../utils/linkSource", async (orig) => ({ ...(await orig<typeof import("../utils/linkSource")>()), countSignupLink }));
vi.mock("../live/shareLinkStore", () => ({
  readCachedShareLink: () => null,
  fetchShareLink: () => Promise.resolve(null),
  ensureShareLink: () => ensureShareLink(),
  rotateShareLink: () => Promise.resolve({ token: null }),
}));

afterEach(cleanup);
beforeEach(() => {
  ensureShareLink.mockClear();
  countSignupSource.mockClear();
  countSignupLink.mockClear();
  localStorage.clear();
});

const setup = (settings: Partial<SettingsState> = {}) => {
  const onComplete = vi.fn();
  const onSaveProgress = vi.fn();
  render(<OnboardingWizard settings={{ onboardStep: 0, intent: null, ...settings } as SettingsState}
    onSaveProgress={onSaveProgress} onComplete={onComplete}
    addRace={vi.fn()} addEdition={vi.fn()} refreshCatalogue={vi.fn()} showToast={vi.fn()}/>);
  return { onComplete, onSaveProgress };
};

// The level sets how the plan starts, so "your goal" does not move on without it.
const pickLevel = () => fireEvent.click(screen.getByText("2–3× a week"));
const passHealthGate = () => {
  fireEvent.click(screen.getByText("No, none apply"));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("Continue"));
};

describe("OnboardingWizard: live sharing", () => {
  it("advertises live sharing on the welcome screen", () => {
    setup();
    expect(screen.getByText(/Share a run live/)).toBeInTheDocument();
  });

  it("offers following a race as a third reason to be here", () => {
    setup({ onboardStep: 2 });
    expect(screen.getByText("Let people follow my race")).toBeInTheDocument();
    expect(screen.getByText("I'm training for a race")).toBeInTheDocument();
  });

  it("completes without a plan, with the share switch armed on this device", async () => {
    const { onComplete } = setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("Let people follow my race"));
    expect(screen.getByText("Which race?")).toBeInTheDocument();
    // A participation is keyed by its catalogue edition, so there is no free-text race.
    expect(screen.queryByText("Just enter it for myself →")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("No race in mind, just a run →"));

    // Web: no device-readiness step, straight to the link.
    expect(screen.getByText("Your follow link")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Create your link"));
    // This screen is the explanation, so creating needs no confirm.
    expect(screen.queryByText("Create your sharing link?")).not.toBeInTheDocument();
    await waitFor(() => expect(ensureShareLink).toHaveBeenCalledTimes(1));
    await screen.findByText(new RegExp(`watch/${TOKEN}`));
    fireEvent.click(screen.getByText("Continue"));

    // The health gate is the live branch's last step: there is no plan to summarise.
    expect(screen.getByText("One last thing")).toBeInTheDocument();
    passHealthGate();

    expect(onComplete).toHaveBeenCalledTimes(1);
    const payload = onComplete.mock.calls[0]![0];
    expect(payload.plan).toBeNull();
    expect(payload.live).toEqual({ editionId: null, linkSent: false });
    expect(payload.healthAck.at).toBeTruthy();
    expect(localStorage.getItem(LIVE_SHARE_KEY)).toBe("1");
  });

  it("leaves sharing off when the runner switches it off", () => {
    const { onComplete } = setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("Let people follow my race"));
    fireEvent.click(screen.getByText("No race in mind, just a run →"));
    fireEvent.click(screen.getByRole("switch", { name: "Share my runs from this phone" }));
    fireEvent.click(screen.getByText("Continue"));
    passHealthGate();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(LIVE_SHARE_KEY)).toBe("0");
  });

  it("keeps the plan branches ending on the summary", () => {
    const { onComplete } = setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("I'm just getting started"));
    pickLevel();
    fireEvent.click(screen.getAllByText("Continue").at(-1)!);
    expect(screen.getByText("Your week")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Skip"));
    passHealthGate();
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByText("You're all set!")).toBeInTheDocument();
  });

  it("a skipped setup ends at the gate, with no summary of a plan it never built", () => {
    const { onComplete } = setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("I'm just getting started"));
    fireEvent.click(screen.getByText("Skip"));
    passHealthGate();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0]![0].plan.distanceKm).toBe("");
    expect(screen.queryByText("Here's the plan we've built for you.")).toBeNull();
  });
});

describe("OnboardingWizard: the health gate", () => {
  const toGate = () => {
    const spies = setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("I'm just getting started"));
    fireEvent.click(screen.getByText("Skip"));
    return spies;
  };
  const cont = () => screen.getByRole("button", { name: "Continue" });
  const ack = () => screen.getByRole("checkbox", { name: /I have read and accept/ });

  it("needs an answer as well as the disclaimer, and offers no Skip", () => {
    toGate();
    expect(screen.queryByText("Skip")).toBeNull();
    fireEvent.click(ack());
    expect(cont()).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "No, none apply" }));
    expect(cont()).toBeEnabled();
  });

  it("a Yes warns, waits for the doctor confirmation, and is never saved", () => {
    const { onComplete, onSaveProgress } = toGate();
    fireEvent.click(ack());
    fireEvent.click(screen.getByRole("radio", { name: "Yes, one or more" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Please talk to a doctor first");
    expect(cont()).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm I have consulted/ }));
    fireEvent.click(cont());
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(Object.keys(onComplete.mock.calls[0]![0].healthAck).sort()).toEqual(["at", "v"]);
    expect(JSON.stringify([onComplete.mock.calls, onSaveProgress.mock.calls])).not.toMatch(/screen|applies|flagged|medConfirm/i);
  });
});

describe("OnboardingWizard: race date", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-12T10:00:00")); });
  afterEach(() => vi.useRealTimers());

  it("won't continue on a race date that is today or behind us", () => {
    const { container } = render(<OnboardingWizard settings={{ onboardStep: 2, intent: null } as SettingsState}
      onSaveProgress={vi.fn()} onComplete={vi.fn()}
      addRace={vi.fn()} addEdition={vi.fn()} refreshCatalogue={vi.fn()} showToast={vi.fn()}/>);
    fireEvent.click(screen.getByText("I'm training for a race"));
    fireEvent.click(screen.getByText("Just enter it for myself →"));
    const date = container.querySelector('input[type="date"]') as HTMLInputElement;
    expect(date.min).toBe("2026-10-13");
    fireEvent.change(container.querySelector('input[type="number"]') as HTMLInputElement, { target: { value: "10" } });

    fireEvent.change(date, { target: { value: "2026-10-12" } });
    expect(screen.getByText("Pick a race date after today.")).toBeInTheDocument();
    expect(screen.getByText("Continue")).toBeDisabled();

    fireEvent.change(date, { target: { value: "2026-11-15" } });
    expect(screen.queryByText("Pick a race date after today.")).toBeNull();
    expect(screen.getByText("Continue")).toBeEnabled();
  });
});

describe("OnboardingWizard: the fitness branch trains in blocks, not towards a date", () => {
  it("asks no 'over how long?', and saves a block plan with no race date", () => {
    const { onSaveProgress } = setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("I'm just getting started"));
    expect(screen.getByText("Your training")).toBeInTheDocument();
    expect(screen.queryByText("Over how long?")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("10K"));
    // Without a level the screen stays put and says what is missing, on the field.
    fireEvent.click(screen.getByText("Continue"));
    expect(screen.getByRole("alert")).toHaveTextContent("Pick the closest one");
    expect(screen.getByText("Your training")).toBeInTheDocument();
    pickLevel();
    fireEvent.change(screen.getByLabelText(/Why are you training\?/i), { target: { value: " for my head " } });
    fireEvent.click(screen.getByText("Continue"));
    const saved = onSaveProgress.mock.calls[onSaveProgress.mock.calls.length - 1]![0];
    expect(saved).toMatchObject({ raceDate: "", distanceKm: 10, goalSec: "", goalKind: "block", openTarget: "further", targetEditionId: null,
      why: "for my head", whyFor: "" });
  });

  it("completes as a block plan, and the summary speaks of blocks", () => {
    const { onComplete } = setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("I'm just getting started"));
    pickLevel();
    fireEvent.click(screen.getByText("Continue"));
    // Your week (the style arrives picked, its five cards behind "Change"), heart rate, then the health gate.
    expect(screen.getByText("Your week")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See other styles" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(screen.getByText("Continue"));
    passHealthGate();
    expect(screen.getByText("weeks per block")).toBeInTheDocument();
    expect(screen.queryByText("week plan")).not.toBeInTheDocument();
    expect(screen.getByText(/Keep improving · 5 km/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Get started"));
    expect(onComplete.mock.calls[0]![0]!.plan).toMatchObject({ raceDate: "", distanceKm: 5, goalKind: "block", openTarget: "further" });
  });

  it("'Just run more' builds towards staying healthy, a distance pick towards running further", () => {
    const { onSaveProgress, onComplete } = setup({ onboardStep: 2 });
    fireEvent.click(screen.getByText("I'm just getting started"));
    fireEvent.click(screen.getByText("Just run more"));
    pickLevel();
    fireEvent.click(screen.getByText("Continue"));
    expect(onSaveProgress.mock.calls[onSaveProgress.mock.calls.length - 1]![0]).toMatchObject({ goalKind: "block", openTarget: "healthy" });
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(screen.getByText("Continue"));
    passHealthGate();
    fireEvent.click(screen.getByText("Get started"));
    expect(onComplete.mock.calls[0]![0]!.plan).toMatchObject({ goalKind: "block", openTarget: "healthy" });
  });

  it("the race branch is still a race plan", () => {
    const { onComplete } = setup({ onboardStep: 6, intent: "race", raceDate: "2099-05-01", distanceKm: 10 });
    expect(screen.getByText("Heart rate")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Continue"));
    passHealthGate();
    expect(screen.queryByText("Remind me before each session")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Get started"));
    expect(onComplete.mock.calls[0]![0]!.plan).toMatchObject({ raceDate: "2099-05-01", goalKind: "race" });
  });
});

describe("OnboardingWizard: what do you run with", () => {
  const raceSetup = (extra: Partial<SettingsState> = {}) =>
    setup({ onboardStep: 6, intent: "race", raceDate: "2099-05-01", distanceKm: 10, ...extra });
  const finish = () => { fireEvent.click(screen.getByText("Continue")); passHealthGate(); fireEvent.click(screen.getByText("Get started")); };

  it("asks on the heart-rate step on the web too, and stays optional", () => {
    const { onComplete } = raceSetup();
    expect(screen.getByText("What do you run with?")).toBeInTheDocument();
    expect(screen.queryByText("Which watch?")).not.toBeInTheDocument();
    finish();
    expect(onComplete.mock.calls[0]![0]).toMatchObject({ runsWith: null, watchBrand: null });
  });

  it("records a watch and its brand, saves it per step, and connects nothing", () => {
    const { onComplete, onSaveProgress } = raceSetup();
    fireEvent.click(screen.getByRole("radio", { name: /A watch/ }));
    expect(onSaveProgress).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Garmin" }));
    expect(onSaveProgress).toHaveBeenLastCalledWith({ runsWith: "watch", watchBrand: "garmin" }, 6);
    expect(screen.getByText(/we'll show you how to connect it/)).toBeInTheDocument();
    finish();
    expect(onComplete.mock.calls[0]![0]).toMatchObject({ runsWith: "watch", watchBrand: "garmin" });
  });

  it("drops a brand the runner no longer needs", () => {
    const { onComplete } = raceSetup();
    fireEvent.click(screen.getByRole("radio", { name: /A watch/ }));
    fireEvent.click(screen.getByRole("button", { name: "Polar" }));
    fireEvent.click(screen.getByRole("radio", { name: /Just my phone/ }));
    finish();
    expect(onComplete.mock.calls[0]![0]).toMatchObject({ runsWith: "phone", watchBrand: null });
  });
});

describe("OnboardingWizard: how did you find us", () => {
  const finishFitness = () => {
    fireEvent.click(screen.getByText("I'm just getting started"));
    pickLevel();
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(screen.getByText("Continue"));
    passHealthGate();
    fireEvent.click(screen.getByText("Get started"));
  };

  it("asks right after the welcome screen, and one tap answers and moves on", () => {
    setup();
    fireEvent.click(screen.getByText("Get started"));
    expect(screen.getByText("How did you find Running Coach?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "I saw a run someone shared" }));
    expect(screen.getByText("What brings you here?")).toBeInTheDocument();
  });

  it("counts the answer once, when onboarding completes, and keeps it out of everything saved", () => {
    const { onComplete, onSaveProgress } = setup({ onboardStep: 1 });
    fireEvent.click(screen.getByRole("radio", { name: "A flyer or a QR code" }));
    expect(countSignupSource).not.toHaveBeenCalled();
    finishFitness();
    expect(countSignupSource.mock.calls).toEqual([["flyer"]]);
    const saved = JSON.stringify([onComplete.mock.calls, onSaveProgress.mock.calls]);
    expect(saved).not.toMatch(/flyer|source/i);
  });

  it("shows the answer as chosen on the way back, and lets the runner change it", () => {
    setup({ onboardStep: 1 });
    fireEvent.click(screen.getByRole("radio", { name: "A web search" }));
    fireEvent.click(screen.getByText("Back"));
    expect(screen.getByRole("radio", { name: "A web search" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Someone told me about it" }));
    finishFitness();
    expect(countSignupSource.mock.calls).toEqual([["friend"]]);
  });

  it("counts once when a skipped setup ends at the health gate, even on a double tap", () => {
    setup({ onboardStep: 1 });
    fireEvent.click(screen.getByRole("radio", { name: "I followed someone's live run" }));
    fireEvent.click(screen.getByText("Skip"));
    fireEvent.click(screen.getByText("No, none apply"));
    fireEvent.click(screen.getByRole("checkbox"));
    const done = screen.getByText("Continue");
    fireEvent.click(done);
    fireEvent.click(done);
    expect(countSignupSource.mock.calls).toEqual([["live"]]);
  });

  it("doesn't count a runner who was never shown the question (resumed past it)", () => {
    setup({ onboardStep: 2 });
    finishFitness();
    expect(countSignupSource).not.toHaveBeenCalled();
  });

  it("counts a skipped question as unanswered", () => {
    setup({ onboardStep: 1 });
    fireEvent.click(screen.getByText("Skip this question"));
    finishFitness();
    expect(countSignupSource.mock.calls).toEqual([[null]]);
  });

  describe("which link brought the runner", () => {
    it("counts once on completion, from the web stash read at mount, never before", () => {
      capturePlanIntent();
      const { onSaveProgress } = setup({ onboardStep: 1 });
      fireEvent.click(screen.getByText("Skip this question"));
      expect(onSaveProgress).toHaveBeenCalled();
      expect(countSignupLink).not.toHaveBeenCalled();
      localStorage.clear(); // the plan intent is spent at onboarding start (consumePlanIntent)
      finishFitness();
      expect(countSignupLink.mock.calls).toEqual([["live"]]);
    });

    it("counts a join stash as an invite; the app does not spend it at onboarding start", () => {
      captureJoinIntent({ token: "0123456789abcdef0123456789abcdef", editionId: "bilbao-half-2027-04-11", auth: "signup" });
      setup({ onboardStep: 1 });
      fireEvent.click(screen.getByText("Skip this question"));
      expect(countSignupLink).not.toHaveBeenCalled();
      finishFitness();
      expect(countSignupLink.mock.calls).toEqual([["invite"]]);
    });

    it("counts a runner who resumed past the question, and a visitor with no stash as none", () => {
      setup({ onboardStep: 2 });
      finishFitness();
      expect(countSignupLink.mock.calls).toEqual([["none"]]);
      expect(countSignupSource).not.toHaveBeenCalled();
    });

    it("counts once even on a double tap, and not at all when completion is never reached", () => {
      capturePlanIntent();
      setup({ onboardStep: 1 });
      fireEvent.click(screen.getByText("Skip"));
      expect(countSignupLink).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText("No, none apply"));
      fireEvent.click(screen.getByRole("checkbox"));
      const done = screen.getByText("Continue");
      fireEvent.click(done);
      fireEvent.click(done);
      expect(countSignupLink.mock.calls).toEqual([["live"]]);
    });
  });
});
