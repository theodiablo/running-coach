import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act, within } from "@testing-library/react";
import type { Run, SettingsState } from "../types";

const widget = vi.hoisted(() => ({ seen: false, count: 0, pin: true, mark: vi.fn(), request: vi.fn(), status: vi.fn() }));
afterEach(cleanup);
beforeEach(() => {
  Object.assign(widget, { seen: false, count: 0, pin: true });
  widget.mark.mockReset();
  widget.request.mockReset().mockImplementation(async () => widget.pin);
  widget.status.mockReset().mockImplementation(async () => ({ supported: true, pinSupported: true, count: widget.count }));
});
vi.mock("../native", () => ({ isNative: true, isAndroid: true, isIos: false, platform: "android" }));
vi.mock("../telemetry", () => ({ track: vi.fn() }));
vi.mock("../widget/homeWidget", () => ({
  widgetSupported: true,
  widgetInviteSeen: () => widget.seen,
  markWidgetInviteSeen: widget.mark,
  requestWidgetPin: widget.request,
  widgetLadderSince: (today: string) => today,
  homeWidgetStatus: widget.status,
}));
const { Dashboard } = await import("./Dashboard");

const settings = { raceDate: "", distanceKm: "", goalSec: "", raceFieldIntroSeen: true, yearStorySeen: "2099", stretchSuggest: false } as unknown as SettingsState;

// Logged after the widget shipped: a new runner, who gets the card.
const newRun = [{ id: "r2", date: "2027-01-05", type: "EASY", km: 5, durationSec: 1800 }] as Run[];

const renderDash = (over: Record<string, unknown> = {}) => {
  const props = {
    runs: newRun, plan: null, settings,
    races: { participations: [], seenBadges: null },
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
    stretchLog: [], saveSettings: vi.fn(), patchSettings: vi.fn(),
    ...over,
  };
  render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
  return props;
};
const title = "Your next run, on your home screen";
// Until the status answer has been rendered, "no card" proves nothing.
const settle = () => act(async () => { await Promise.all(widget.status.mock.results.map(r => r.value)); });

describe("Dashboard widget invitation", () => {
  it("takes the slot, and Not now marks it seen and says where it lives", async () => {
    const p = renderDash();
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(widget.mark).toHaveBeenCalled();
    expect(p.showToast).toHaveBeenCalledWith("It's in Settings › Home screen widget");
    expect(screen.queryByText(title)).toBeNull();
  });

  it("opens the Settings page when the launcher can't pin", async () => {
    widget.pin = false;
    const p = renderDash();
    fireEvent.click(await screen.findByRole("button", { name: "Add widget" }));
    await vi.waitFor(() => expect(p.openSettings).toHaveBeenCalledWith("widget"));
  });

  it.each([["already seen", () => { widget.seen = true; }], ["already placed", () => { widget.count = 1; }]])("stays away: %s", async (_why, arrange) => {
    arrange();
    renderDash();
    await settle();
    expect(screen.queryByText(title)).toBeNull();
  });

  const before = { runs: [{ id: "r1", date: "2026-03-09", type: "EASY", km: 5, durationSec: 1800 }] as Run[] };

  it("tells a runner from before the widget in a sheet, ahead of any slot card, and spends the one ask", async () => {
    const p = renderDash({ ...before, reviewCard: { ask: 1, onSeen: vi.fn(), onAnswer: vi.fn() } });
    const sheet = await screen.findByRole("dialog", { name: title });
    expect(sheet.textContent).toContain("Shoes on. See what happens.");
    expect(widget.mark).toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole("button", { name: "Not now" }));
    expect(p.showToast).toHaveBeenCalledWith("It's in Settings › Home screen widget");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(title)).toBeNull();
  });

  it("holds the sheet back while something else is up over Home, without spending the ask or showing the card", async () => {
    renderDash({ ...before, homeCalm: false });
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(title)).toBeNull();
    expect(widget.mark).not.toHaveBeenCalled();
  });

  it("adds the widget from the sheet", async () => {
    renderDash(before);
    await screen.findByRole("dialog", { name: title });
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    expect(widget.request).toHaveBeenCalledWith("medium");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the quiet card for a runner who started after the widget", async () => {
    renderDash();
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([["already seen", () => { widget.seen = true; }], ["already placed", () => { widget.count = 1; }]])("shows no sheet: %s", async (_why, arrange) => {
    arrange();
    renderDash(before);
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("waits its turn behind a higher slot", async () => {
    renderDash({ reviewCard: { ask: 1, onSeen: vi.fn(), onAnswer: vi.fn() } });
    await settle();
    expect(screen.queryByText(title)).toBeNull();
  });
});
