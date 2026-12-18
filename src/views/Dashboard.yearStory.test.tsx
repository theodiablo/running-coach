import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Run, SettingsState } from "../types";

afterEach(cleanup);
vi.mock("../telemetry", () => ({ track: vi.fn() }));
const { Dashboard } = await import("./Dashboard");

vi.useFakeTimers({ shouldAdvanceTime: true });
const at = (iso: string) => vi.setSystemTime(new Date(`${iso}T18:00:00`));
// Five running sessions in 2026 and none near the pinned days, so nothing else is asking for attention.
const run = (date: string): Run => ({ id: date, date, type: "EASY", km: 6, durationSec: 2200 }) as Run;
const RUNS = ["02-03", "03-10", "05-04", "08-15", "10-20"].map(m => run(`2026-${m}`));

const settings = { raceDate: "", distanceKm: "", goalSec: "" } as unknown as SettingsState;
const title = (year: number) => `Your ${year} in review`;

const renderDash = (over: Record<string, unknown> = {}) => {
  const props = {
    runs: RUNS, plan: null, settings, races: { participations: [], seenBadges: null },
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
    stretchLog: [], openStretch: vi.fn(), saveSettings: vi.fn(), openYearStory: vi.fn(),
    ...over,
  };
  render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
  return props;
};

beforeEach(() => at("2026-12-18"));

describe("Dashboard year in review card", () => {
  it("shows in December to a runner who has never seen it, existing runners included", () => {
    renderDash();
    expect(screen.getByText(title(2026))).toBeInTheDocument();
  });

  it("opens the story and spends the card", () => {
    const p = renderDash();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(p.openYearStory).toHaveBeenCalledWith(2026);
    expect(p.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ yearStorySeen: "2026" }));
    expect(screen.queryByText(title(2026))).toBeNull();
  });

  it("is dismissed for the year, not shown again once spent", () => {
    const p = renderDash();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(p.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ yearStorySeen: "2026" }));
    expect(screen.queryByText(title(2026))).toBeNull();
    cleanup();
    renderDash({ settings: { ...settings, yearStorySeen: "2026" } });
    expect(screen.queryByText(title(2026))).toBeNull();
  });

  it("spends through patchSettings when there is one, so a concurrent write isn't clobbered", () => {
    const patchSettings = vi.fn();
    const p = renderDash({ patchSettings });
    expect(patchSettings).toHaveBeenCalledWith({ yearStorySeen: "2026" });
    expect(p.saveSettings).not.toHaveBeenCalled();
  });

  it("is spent by being on screen, without a tap", () => {
    const p = renderDash();
    expect(p.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ yearStorySeen: "2026" }));
  });

  it("comes back for the next year", () => {
    at("2027-01-10");
    renderDash({ settings: { ...settings, yearStorySeen: "2025" } });
    expect(screen.getByText(title(2026))).toBeInTheDocument();
  });

  it("covers the previous year through January and is gone on 1 February", () => {
    at("2027-01-31");
    renderDash();
    expect(screen.getByText(title(2026))).toBeInTheDocument();
    cleanup();
    at("2027-02-01");
    renderDash();
    expect(screen.queryByText(/in review/)).toBeNull();
  });

  it("is not there before December", () => {
    at("2026-11-30");
    renderDash();
    expect(screen.queryByText(title(2026))).toBeNull();
  });

  it("needs at least five runs in the year", () => {
    renderDash({ runs: RUNS.slice(0, 4) });
    expect(screen.queryByText(title(2026))).toBeNull();
  });

  it("waits behind the store review ask, which is more pressing", () => {
    renderDash({ reviewCard: { ask: 1, onSeen: vi.fn(), onAnswer: vi.fn() } });
    expect(screen.queryByText(title(2026))).toBeNull();
  });

  it("is not premium-gated: a free runner sees it", () => {
    renderDash({ isPremium: false });
    expect(screen.getByText(title(2026))).toBeInTheDocument();
  });
});
