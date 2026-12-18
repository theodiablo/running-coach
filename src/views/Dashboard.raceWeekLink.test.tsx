import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import { LIVE_SHARE_KEY } from "../constants";
import { ymd } from "../utils/format";
import type { Run, SettingsState } from "../types";

const TOKEN = "A".repeat(22);
const shareText = vi.fn();
vi.mock("../telemetry", () => ({ track: vi.fn() }));
vi.mock("../share/shareLinkText", () => ({ shareText: (a: unknown) => shareText(a) }));
const store = vi.hoisted(() => ({ cached: null as string | null, ensured: null as string | null }));
vi.mock("../live/shareLinkStore", () => ({
  readCachedShareLink: () => store.cached,
  fetchShareLink: () => Promise.resolve(store.cached),
  ensureShareLink: () => Promise.resolve(store.ensured),
  rotateShareLink: () => Promise.resolve({ token: null }),
}));
vi.mock("../components/races/FieldIntroCard", () => ({
  FieldIntroCard: () => <p>field intro</p>,
}));
const { Dashboard } = await import("./Dashboard");

const NOW = new Date("2026-10-14T18:00:00");
vi.useFakeTimers({ shouldAdvanceTime: true });
vi.setSystemTime(NOW);
const TODAY = ymd(NOW);
const inDays = (n: number) => { const d = new Date(NOW); d.setDate(d.getDate() + n); return ymd(d); };

const settings = { raceDate: "", distanceKm: "", goalSec: "", raceFieldIntroSeen: true } as unknown as SettingsState;
const races = (raceDate: string) => ({ participations: [{ editionId: "e1", label: "City 10K", raceDate, distanceKm: 10, status: "wishlist" }], seenBadges: null });

const renderDash = (over: Record<string, unknown> = {}) => {
  const props = {
    runs: [] as Run[], plan: null, settings, races: races(inDays(3)),
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
    stretchLog: [], openStretch: vi.fn(), saveSettings: vi.fn(),
    ...over,
  };
  render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
  return props;
};
// The ledger read confirms the link a moment after mount; only a confirmed link is sendable.
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const title = () => screen.queryByText(/Who's following you/);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(LIVE_SHARE_KEY, "1");
  store.cached = TOKEN;
  store.ensured = null;
  shareText.mockReset();
});
afterEach(cleanup);

describe("Dashboard race-week link prompt", () => {
  it("names the race's weekday, tomorrow and today", () => {
    renderDash();
    expect(screen.getByText("Who's following you on Saturday?")).toBeInTheDocument();
    cleanup();
    renderDash({ races: races(inDays(1)) });
    expect(screen.getByText("Who's following you tomorrow?")).toBeInTheDocument();
    cleanup();
    renderDash({ races: races(TODAY) });
    expect(screen.getByText("Who's following you today?")).toBeInTheDocument();
  });

  it("stays away outside race week, after the race, and with no race", () => {
    renderDash({ races: races(inDays(8)) });
    expect(title()).toBeNull();
    cleanup();
    renderDash({ races: races(inDays(-1)) });
    expect(title()).toBeNull();
    cleanup();
    renderDash({ races: { participations: [], seenBadges: null } });
    expect(title()).toBeNull();
  });

  it("is offered with the switch off, saying the link shows once sharing is on", () => {
    localStorage.setItem(LIVE_SHARE_KEY, "0");
    renderDash();
    expect(title()).not.toBeNull();
    expect(screen.getByText(/Turn on “Share this run” for the race/)).toBeInTheDocument();
    expect(screen.getByText(/Not a safety device/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Turn on and send my link" })).toBeInTheDocument();
  });

  it("arms the switch with one tap, then sends the link", async () => {
    localStorage.removeItem(LIVE_SHARE_KEY);
    shareText.mockResolvedValue("shared");
    renderDash();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Turn on and send my link" }));
    await waitFor(() => expect(shareText).toHaveBeenCalled());
    await waitFor(() => expect(localStorage.getItem(LIVE_SHARE_KEY)).toBe("1"));
  });

  it("leaves the switch off when the link never went out", async () => {
    localStorage.setItem(LIVE_SHARE_KEY, "0");
    shareText.mockResolvedValue("dismissed");
    renderDash();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Turn on and send my link" }));
    await waitFor(() => expect(shareText).toHaveBeenCalled());
    await settle();
    expect(localStorage.getItem(LIVE_SHARE_KEY)).toBe("0");
  });

  it("arms the switch, then asks before creating a link when there is none", async () => {
    localStorage.setItem(LIVE_SHARE_KEY, "0");
    store.cached = null;
    store.ensured = TOKEN;
    renderDash();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Turn on and send my link" }));
    expect(screen.getByText("Create your sharing link?")).toBeInTheDocument();
    expect(shareText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(localStorage.getItem(LIVE_SHARE_KEY)).toBe("0");
  });

  it("spends through a patch when the hub offers one, never a stale whole-blob write", () => {
    const patchSettings = vi.fn();
    const p = renderDash({ patchSettings });
    expect(patchSettings).toHaveBeenCalledWith({ raceLinkAsk: { key: "e1", outcome: "seen" } });
    expect(p.saveSettings).not.toHaveBeenCalled();
  });

  it("is spent as soon as it has been seen, once per race", () => {
    const p = renderDash();
    expect(p.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ raceLinkAsk: { key: "e1", outcome: "seen" } }));
    cleanup();
    renderDash({ settings: { ...settings, raceLinkAsk: { key: "e1", outcome: "seen" } } });
    expect(title()).toBeNull();
    cleanup();
    renderDash({ settings: { ...settings, raceLinkAsk: { key: "other", outcome: "sent" } } });
    expect(title()).not.toBeNull();
  });

  it("Not now records the decline and removes the card", () => {
    const p = renderDash();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(p.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ raceLinkAsk: { key: "e1", outcome: "declined" } }));
    expect(title()).toBeNull();
  });

  it("waits behind a race date change", () => {
    const change = { isTarget: false, editionId: "e1", label: "City 10K", from: inDays(3), to: inDays(4) };
    renderDash({ dateChanges: [change], applyRaceDateChange: vi.fn(), keepRaceDate: vi.fn() });
    expect(title()).toBeNull();
  });

  it("goes ahead of an overdue session and an update, which take the slot once it is spent", () => {
    const week = { weekNumber: 1, startDate: inDays(-6), phase: "Build", sessions: [
      { id: "s1", date: inDays(-2), type: "EASY", km: 5, desc: "", pace: "", done: false }] };
    const over = { plan: { raceDate: "", weeks: [week] }, availableUpdate: { via: "store", version: "9.9.9" } };
    renderDash(over);
    expect(title()).not.toBeNull();
    expect(screen.queryByText(/session still open/)).toBeNull();
    cleanup();
    renderDash({ ...over, settings: { ...settings, raceLinkAsk: { key: "e1", outcome: "declined" } } });
    expect(title()).toBeNull();
    expect(screen.getByText(/session still open/)).toBeInTheDocument();
  });

  it("sends the standing link and spends the prompt as sent", async () => {
    shareText.mockResolvedValue("shared");
    const p = renderDash();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Send my link" }));
    await waitFor(() => expect(screen.getByText(/Link sent/)).toBeInTheDocument());
    expect(shareText).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining("/watch/" + TOKEN) }));
    expect(p.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ raceLinkAsk: { key: "e1", outcome: "sent" } }));
  });

  it("says when the link was copied, and when the browser wants a second tap", async () => {
    shareText.mockResolvedValueOnce("copied");
    renderDash();
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Send my link" }));
    expect(await screen.findByText(/Link copied/)).toBeInTheDocument();
    cleanup();
    shareText.mockResolvedValueOnce("blocked");
    const p = renderDash({ settings: { ...settings } });
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Send my link" }));
    expect(await screen.findByText(/Tap the green button again/)).toBeInTheDocument();
    expect(p.saveSettings).not.toHaveBeenCalledWith(expect.objectContaining({ raceLinkAsk: expect.objectContaining({ outcome: "sent" }) }));
  });

  it("shows the link when the share is refused outright", async () => {
    shareText.mockResolvedValue("failed");
    const p = renderDash();
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Send my link" }));
    await waitFor(() => expect(p.showToast).toHaveBeenCalledWith(expect.stringContaining("/watch/" + TOKEN)));
  });

  it("explains before creating a link for a runner who has none, then sends it", async () => {
    store.cached = null;
    store.ensured = TOKEN;
    shareText.mockResolvedValue("shared");
    renderDash();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Send my link" }));
    expect(screen.getByText("Create your sharing link?")).toBeInTheDocument();
    expect(shareText).not.toHaveBeenCalled();
    store.cached = TOKEN;
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() => expect(shareText).toHaveBeenCalled());
  });
});
