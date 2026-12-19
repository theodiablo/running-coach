import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Plan, Run, SettingsState } from "../types";

afterEach(cleanup);
vi.mock("../telemetry", () => ({ track: vi.fn() }));
const { Dashboard } = await import("./Dashboard");

// A Tuesday: the weekly review (Monday to Thursday) would be on offer for a plan that trained last week.
vi.useFakeTimers({ shouldAdvanceTime: true });
vi.setSystemTime(new Date("2026-03-10T18:00:00"));
const WEEK = "2026-03-09";

const settings = { raceDate: "", distanceKm: "", goalSec: "", raceFieldIntroSeen: true } as unknown as SettingsState;
const sess = (id: string, date: string, extra: Record<string, unknown> = {}) =>
  ({ id, date, type: "EASY", desc: "Easy run 5km", km: 5, pace: 360, ...extra });
const planOf = (week1: ReturnType<typeof sess>[]) => ({ raceDate: "", weeks: [
  { weekNumber: 1, startDate: "2026-03-02", phase: "BASE", sessions: week1 },
  { weekNumber: 2, startDate: WEEK, phase: "BASE", sessions: [sess("w2d3", "2026-03-12")] },
] } as unknown as Plan);

const handled = planOf([sess("a", "2026-03-03", { done: true })]);
const piledUp = planOf([sess("a", "2026-03-03"), sess("b", "2026-03-05"), sess("c", "2026-03-07")]);
// Plans whose last week held no training, so the weekly review is not on offer.
const noReview = (p: Plan): Plan => ({ ...p, weeks: [{ ...p.weeks[0], startDate: "2026-02-23" }, p.weeks[1]] } as Plan);

const run = (date: string, km: number) => ({ id: `r${date}`, date, type: "EASY", km, durationSec: km * 360 }) as Run;
const spike = [run("2026-02-26", 7), run("2026-02-28", 6), run("2026-03-02", 7), run("2026-03-09", 12), run("2026-03-08", 10), run("2026-03-07", 8)];

const renderDash = (over: Record<string, unknown> = {}) => {
  const props = {
    runs: [] as Run[], plan: noReview(handled), settings, races: { participations: [], seenBadges: null },
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
    stretchLog: [], openStretch: vi.fn(), saveSettings: vi.fn(), openWeekReview: vi.fn(), openCoachWith: vi.fn(),
    isPremium: true,
    ...over,
  };
  render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
  return props;
};

describe("Dashboard coach signal", () => {
  it("raises one quiet card for a steep ramp and opens the coach on a prefilled message", () => {
    const p = renderDash({ runs: spike });
    expect(screen.getByText("Your coach noticed something")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Talk it through" }));
    expect(p.openCoachWith).toHaveBeenCalledWith(expect.stringContaining("I ran 30 km in the last 7 days"), { kind: "load", week: WEEK });
    expect(p.openCoach).not.toHaveBeenCalled();
  });

  it("is dismissed for the week, not for good", () => {
    const p = renderDash({ runs: spike });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(p.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ coachSignalSeen: { kind: "load", week: WEEK } }));
    cleanup();
    renderDash({ runs: spike, settings: { ...settings, coachSignalSeen: { kind: "load", week: WEEK } } });
    expect(screen.queryByText("Your coach noticed something")).toBeNull();
  });

  it("shows a free runner nothing at all", () => {
    renderDash({ runs: spike, isPremium: false });
    expect(screen.queryByText("Your coach noticed something")).toBeNull();
    cleanup();
    renderDash({ plan: noReview(piledUp), isPremium: false });
    expect(screen.queryByText(/Ask your coach to rebalance/)).toBeNull();
  });

  it("puts sessions piling up inside the overdue card, never as a second card", () => {
    const p = renderDash({ plan: noReview(piledUp), runs: spike });
    expect(screen.getByText("3 sessions still open")).toBeInTheDocument();
    expect(screen.queryByText("Your coach noticed something")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask your coach to rebalance the plan" }));
    expect(p.openCoachWith).toHaveBeenCalledWith(expect.stringContaining("3 sessions in my plan are still open"), { kind: "overdue", week: WEEK });
  });

  it("lets the weekly review win its week", () => {
    renderDash({ plan: handled, runs: spike });
    expect(screen.getByRole("button", { name: "Open review" })).toBeInTheDocument();
    expect(screen.queryByText("Your coach noticed something")).toBeNull();
    cleanup();
    // Even once that card was declined, no second coach card the same week.
    renderDash({ plan: handled, runs: spike, settings: { ...settings, weeklyReviewSeen: WEEK } });
    expect(screen.queryByText("Your coach noticed something")).toBeNull();
  });
});
