import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Plan, Run, SettingsState } from "../types";

afterEach(cleanup);
vi.mock("../telemetry", () => ({ track: vi.fn() }));
const { Dashboard } = await import("./Dashboard");

// A Tuesday; the week before it (from Monday 2026-03-02) held training.
vi.useFakeTimers({ shouldAdvanceTime: true });
vi.setSystemTime(new Date("2026-03-10T18:00:00"));
const WEEK = "2026-03-09";

const settings = { raceDate: "", distanceKm: "", goalSec: "", raceFieldIntroSeen: true } as unknown as SettingsState;
const plan = { raceDate: "", weeks: [
  { weekNumber: 1, startDate: "2026-03-02", phase: "BASE", sessions: [{ id: "w1d1", date: "2026-03-03", type: "EASY", km: 5, done: true }] },
  { weekNumber: 2, startDate: WEEK, phase: "BASE", sessions: [{ id: "w2d3", date: "2026-03-12", type: "EASY", km: 5 }] },
] } as unknown as Plan;

const renderDash = (over: Record<string, unknown> = {}) => {
  const props = {
    runs: [] as Run[], plan, settings, races: { participations: [], seenBadges: null },
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
    stretchLog: [], openStretch: vi.fn(), saveSettings: vi.fn(), openWeekReview: vi.fn(),
    isPremium: true,
    ...over,
  };
  render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
  return props;
};

describe("Dashboard weekly review", () => {
  it("offers a premium runner this week's review and opens it", () => {
    const p = renderDash();
    fireEvent.click(screen.getByRole("button", { name: "Open review" }));
    expect(p.openWeekReview).toHaveBeenCalledWith(WEEK);
  });

  it("shows a free runner nothing at all", () => {
    renderDash({ isPremium: false });
    expect(screen.queryByText("Your week in review")).toBeNull();
  });

  it("is declined for the week, not for good", () => {
    const p = renderDash();
    fireEvent.click(screen.getByRole("button", { name: "Not this week" }));
    expect(p.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ weeklyReviewSeen: WEEK }));
    cleanup();
    renderDash({ settings: { ...settings, weeklyReviewSeen: WEEK } });
    expect(screen.queryByText("Your week in review")).toBeNull();
  });
});
