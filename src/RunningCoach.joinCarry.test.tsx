import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import RunningCoach from "./RunningCoach";
import { STORAGE_KEYS } from "./constants";
import { LANDING_INTENT_KEY, captureJoinIntent, capturePlanIntent } from "./utils/landingIntent";

// The invite stashed on /join/<token> reaches the Races tab once, and only when the app is ready.
let store: Record<string, unknown> = {};
let reconciled = true;
const reconciledListeners = new Set<() => void>();

vi.mock("./db", () => ({
  db: { get: async (k: string) => store[k] ?? null, set: (k: string, v: unknown) => { store[k] = v; } },
  currentUserId: () => "test-user",
  flushNow: async () => {},
  isStoreLoaded: () => true,
  storeGeneration: () => 0,
  isStoreReconciled: () => reconciled,
  subscribeStoreReconciled: (cb: () => void) => { reconciledListeners.add(cb); return () => { reconciledListeners.delete(cb); }; },
  isCached: () => true,
}));
vi.mock("./races", () => ({ listKnownRaces: async () => [], peekRaceSearch: () => null, raceSearchVersion: () => 0, searchRaces: async () => ({ races: [], next: null, total: 0 }), addRace: vi.fn(), addEdition: vi.fn(), reportRace: vi.fn() }));
vi.mock("./telemetry", () => ({ track: vi.fn() }));
vi.mock("./views/RacesView", () => ({
  RacesView: ({ pendingGroupJoin, onGroupJoinClosed, onGroupJoinResolved }: { pendingGroupJoin?: { token: string; editionId: string } | null; onGroupJoinClosed?: () => void; onGroupJoinResolved?: () => void }) => (
    <div>races tab {pendingGroupJoin ? `join ${pendingGroupJoin.editionId}` : "no join"}
      <button onClick={onGroupJoinResolved}>race resolved</button>
      <button onClick={onGroupJoinClosed}>close join</button></div>
  ),
}));

vi.mock("./views/PlanView", () => ({ PlanView: () => <div>plan tab</div> }));

const TOKEN = "0123456789abcdef0123456789abcdef";
const EDITION = "bilbao-half-2027-04-11";
const stash = () => captureJoinIntent({ token: TOKEN, editionId: EDITION, auth: "signup" });
const seed = (settings: Record<string, unknown> | null) => {
  store = { [STORAGE_KEYS.RACES]: { participations: [], seenBadges: [] } };
  if (settings) store[STORAGE_KEYS.SETTINGS] = settings;
};
const ONBOARDED = { name: "Ada", onboarded: true, raceDate: "", distanceKm: "", goalSec: "", targetEditionId: null };
const boot = async () => { render(<RunningCoach onSignOut={() => {}}/>); await act(async () => {}); await act(async () => {}); };

beforeEach(() => { localStorage.clear(); reconciled = true; reconciledListeners.clear(); });
afterEach(cleanup);

describe("RunningCoach: invite carried through sign-up", () => {
  it("opens the invited race on the Races tab once the app is onboarded and reconciled, and spends the stash only when the race resolved", async () => {
    seed(ONBOARDED); stash();
    await boot();
    expect(screen.getByText(`races tab join ${EDITION}`)).toBeInTheDocument();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).not.toBeNull();
    fireEvent.click(screen.getByText("race resolved"));
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("waits for the store to reconcile, leaving the stash untouched until then", async () => {
    reconciled = false; seed(ONBOARDED); stash();
    await boot();
    expect(screen.queryByText(/races tab/)).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).not.toBeNull();
    reconciled = true;
    await act(async () => { reconciledListeners.forEach(cb => cb()); });
    expect(screen.getByText(`races tab join ${EDITION}`)).toBeInTheDocument();
  });

  it("does not touch the stash while onboarding is still running", async () => {
    seed(null); stash();
    await boot();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).not.toBeNull();
    expect(screen.queryByText(/races tab/)).toBeNull();
  });

  it("opens nothing without a stash, or with an expired one", async () => {
    seed(ONBOARDED);
    captureJoinIntent({ token: TOKEN, editionId: EDITION, auth: "signup" }, Date.now() - 25 * 3600 * 1000);
    await boot();
    expect(screen.queryByText(/races tab/)).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("ends the intent when the sheet closes: a later session opens nothing", async () => {
    seed(ONBOARDED); stash();
    await boot();
    fireEvent.click(screen.getByText("close join"));
    expect(screen.getByText("races tab no join")).toBeInTheDocument();
    cleanup();
    await boot();
    expect(screen.queryByText(/races tab/)).toBeNull();
  });

  it("leaving the Races tab drops a pending invite, so coming back does not pop it again", async () => {
    seed(ONBOARDED); stash();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Races" }));
    expect(screen.getByText("races tab no join")).toBeInTheDocument();
  });

  it("leaving Races before the invite resolves ends it: nothing pulls the runner back later", async () => {
    seed(ONBOARDED); stash();
    await boot();
    expect(screen.getByText(`races tab join ${EDITION}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
    stash();
    act(() => { reconciledListeners.forEach(cb => cb()); });
    expect(screen.queryByText(/races tab/)).toBeNull();
  });

  it("back from Races before the invite resolves ends it too", async () => {
    seed(ONBOARDED); stash();
    await boot();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText(/races tab/)).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Races" }));
    expect(screen.getByText("races tab no join")).toBeInTheDocument();
  });

  it("goHome drops a pending invite", async () => {
    seed(ONBOARDED); stash();
    await boot();
    fireEvent.click(screen.getByTitle("Back to Home"));
    expect(screen.queryByText(/races tab/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Races" }));
    expect(screen.getByText("races tab no join")).toBeInTheDocument();
  });
});

// The watch page's "Start my plan" intent shares the stash and the one claim (docs/watch-cta.md).
describe("RunningCoach: plan intent from the watch page", () => {
  const PLAN = { weeks: [{ weekNumber: 1, startDate: "2099-01-05", phase: "base", sessions: [] }] };
  const seedPlan = (settings: Record<string, unknown> | null, plan: unknown = null) => {
    seed(settings);
    if (plan) store[STORAGE_KEYS.PLAN] = plan;
  };

  it("opens the plan setup for a runner without a plan, and spends the intent", async () => {
    seedPlan(ONBOARDED); capturePlanIntent();
    await boot();
    expect(screen.getByText("plan tab")).toBeInTheDocument();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("opens the same prompt as Home's race-day row: Races when no race is listed", async () => {
    seedPlan({ ...ONBOARDED, liveFirst: true }); capturePlanIntent();
    await boot();
    expect(screen.getByText("races tab no join")).toBeInTheDocument();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("drops it for a runner who already has a plan: nothing navigates", async () => {
    seedPlan(ONBOARDED, PLAN); capturePlanIntent();
    await boot();
    expect(screen.queryByText("plan tab")).toBeNull();
    expect(screen.queryByText(/races tab/)).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("is spent when onboarding begins, so the leftover cannot reopen the prompt afterwards", async () => {
    seedPlan(null); capturePlanIntent();
    await boot();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
    expect(screen.queryByText("plan tab")).toBeNull();
  });

  it("waits for the store to reconcile", async () => {
    reconciled = false; seedPlan(ONBOARDED); capturePlanIntent();
    await boot();
    expect(screen.queryByText("plan tab")).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).not.toBeNull();
    reconciled = true;
    await act(async () => { reconciledListeners.forEach(cb => cb()); });
    expect(screen.getByText("plan tab")).toBeInTheDocument();
  });

  it("claims once per session: a second stash after the claim opens nothing", async () => {
    seedPlan(ONBOARDED, PLAN); capturePlanIntent();
    await boot();
    capturePlanIntent();
    act(() => { reconciledListeners.forEach(cb => cb()); });
    expect(screen.queryByText("plan tab")).toBeNull();
  });

  it("the latest tap wins: an invite stashed after the plan intent is the one opened", async () => {
    seedPlan(ONBOARDED); capturePlanIntent(); stash();
    await boot();
    expect(screen.getByText(`races tab join ${EDITION}`)).toBeInTheDocument();
    expect(screen.queryByText("plan tab")).toBeNull();
  });
});
