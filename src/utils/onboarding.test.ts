import { describe, it, expect } from "vitest";
import { onboardedSettings, onboardingBuildsPlan, onboardingSteps } from "./onboarding";
import type { SettingsState } from "../types";

const steps = onboardingSteps as (intent?: "race" | "fitness" | "live" | null) => string[];

describe("onboardingSteps", () => {
  it("returns the race branch for the race intent", () => {
    expect(onboardingSteps("race")).toEqual(
      ["welcome", "source", "intent", "race", "raceGoal", "week", "hr", "health", "summary"]);
  });
  it("returns the lighter training branch for the fitness intent", () => {
    expect(onboardingSteps("fitness")).toEqual(
      ["welcome", "source", "intent", "training", "week", "hr", "health", "summary"]);
  });
  it("returns the plan-free live branch, ending at the health gate", () => {
    expect(onboardingSteps("live")).toEqual(
      ["welcome", "source", "intent", "liveRace", "liveLink", "health"]);
  });
  it("adds the device-readiness step to the live branch on Android only", () => {
    expect(onboardingSteps("live", { android: true })).toEqual(
      ["welcome", "source", "intent", "liveRace", "liveReady", "liveLink", "health"]);
    expect(onboardingSteps("race", { android: true })).toEqual(onboardingSteps("race"));
  });
  it("defaults to the race branch when intent is unset", () => {
    expect(steps(null)).toEqual(steps("race"));
    expect(steps(undefined)).toEqual(steps("race"));
  });
  // The [welcome, source, intent] shared prefix and the trailing health→summary gate are
  // both fully pinned by the two exact-sequence assertions above, so no separate
  // invariant tests for them.
});

describe("onboardedSettings", () => {
  const ack = { v: 1, at: "2026-10-27T00:00:00Z" };
  // What a plan branch persists on its way, before the runner backs out of it.
  const stale = { raceDate: "2027-04-12", distanceKm: 42.195, goalSec: 12600, raceElevation: 120, targetEditionId: "paris-2027-04-12" } as unknown as SettingsState;

  it("drops race fields a backed-out plan branch left behind, and builds no plan", () => {
    const next = onboardedSettings(stale, { name: "", plan: null, hr: null, hrMethod: null, healthAck: ack,
      live: { editionId: "x", linkSent: true } });
    expect(next).toMatchObject({ raceDate: "", distanceKm: "", goalSec: "", raceElevation: 0, targetEditionId: null,
      liveFirst: true, liveLinkSent: true, raceBridgeSeen: false, onboarded: true, intent: null });
    expect(onboardingBuildsPlan(next, true)).toBe(false);
    expect(onboardingBuildsPlan({ ...next, raceDate: "2027-04-12", distanceKm: 42.195 }, true)).toBe(false);
  });

  it("keeps a plan branch's race and builds its plan", () => {
    const next = onboardedSettings({} as SettingsState, { name: "Léa", plan: stale, hr: null, hrMethod: null, healthAck: ack, live: null });
    expect(next).toMatchObject({ raceDate: "2027-04-12", targetEditionId: "paris-2027-04-12", name: "Léa" });
    expect(next.liveFirst).toBeUndefined();
    expect(onboardingBuildsPlan(next, false, "2026-12-01")).toBe(true);
    expect(onboardingBuildsPlan({ ...next, raceDate: "" }, false, "2026-12-01")).toBe(false);
  });

  it("carries what they run with, and seeds the watch nudge only for a watch", () => {
    const base = { name: "", plan: null, hr: null, hrMethod: null, healthAck: ack, live: null };
    const watch = onboardedSettings({} as SettingsState, { ...base, runsWith: "watch", watchBrand: "garmin" });
    expect(watch).toMatchObject({ runsWith: "watch", watchBrand: "garmin", watchConnectSeen: false });
    const strap = onboardedSettings({} as SettingsState, { ...base, runsWith: "strap", watchBrand: "garmin" });
    expect(strap).toMatchObject({ runsWith: "strap" });
    expect(strap.watchBrand).toBeUndefined();
    expect(strap.watchConnectSeen).toBeUndefined();
    const none = onboardedSettings({} as SettingsState, { ...base, runsWith: null, watchBrand: null });
    expect(none.runsWith).toBeUndefined();
    expect(none.watchConnectSeen).toBeUndefined();
  });

  it("builds no plan for a race that is today or already past", () => {
    const next = { raceDate: "2027-04-12", distanceKm: 42.195, goalKind: "race" } as unknown as SettingsState;
    expect(onboardingBuildsPlan(next, false, "2027-04-11")).toBe(true);
    expect(onboardingBuildsPlan(next, false, "2027-04-12")).toBe(false);
    expect(onboardingBuildsPlan(next, false, "2027-05-01")).toBe(false);
  });
});

describe("onboardingBuildsPlan · block plans", () => {
  it("a fitness runner's block plan has a distance and no date", () => {
    const block = { raceDate: "", distanceKm: 5, goalKind: "block" } as unknown as SettingsState;
    expect(onboardingBuildsPlan(block, false)).toBe(true);
    expect(onboardingBuildsPlan({ ...block, distanceKm: "" }, false)).toBe(false);
    expect(onboardingBuildsPlan(block, true)).toBe(false);
  });

  it("a race plan still needs its date", () => {
    expect(onboardingBuildsPlan({ raceDate: "", distanceKm: 5 } as unknown as SettingsState, false)).toBe(false);
  });
});
