import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import type { Run, SettingsState } from "../types";
import type { GroupHomeNews } from "../raceGroup";

afterEach(cleanup);
vi.mock("../telemetry", () => ({ track: vi.fn() }));
vi.mock("../raceGroup", () => ({ fetchRaceGroup: vi.fn(), markGroupSeen: vi.fn(), getGroupLink: vi.fn(), setGroupGoal: vi.fn() }));
const { Dashboard } = await import("./Dashboard");

const settings = { raceDate: "", distanceKm: "", goalSec: "", raceFieldIntroSeen: true } as unknown as SettingsState;
const races = { participations: [{ editionId: "e1", raceDate: "2026-06-01", status: "wishlist", goalSec: 3600 }], seenBadges: null };
const news = (over: Partial<GroupHomeNews["news"]> = {}, key = "k1"): GroupHomeNews => ({
  key, editionId: "e1", race: { name: "Behobia", date: "2026-11-08" }, label: "Behobia 2026", canInvite: true, goalShown: false,
  news: { name: "Marta G.", goalSec: 3300, viaMe: true, count: 1, ...over },
});

const renderDash = (over: Record<string, unknown> = {}) => {
  const props = {
    runs: [] as Run[], plan: null, settings, races,
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(), stretchLog: [], openStretch: vi.fn(), saveSettings: vi.fn(),
    spendGroupNews: vi.fn(), openRaceGroup: vi.fn(), groupNews: news(),
    ...over,
  };
  const view = render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
  return { props, view };
};

describe("Dashboard group news", () => {
  it("names the joiner, the link and the goal, and spends once seen", () => {
    const { props } = renderDash();
    expect(screen.getByText("Marta G. is running it with you.")).toBeInTheDocument();
    expect(screen.getByText(/Joined from your link\./)).toBeInTheDocument();
    expect(screen.getByText(/Goal/)).toBeInTheDocument();
    expect(props.spendGroupNews).toHaveBeenCalledWith("e1");
  });

  it("omits the link line and goal when there is neither", () => {
    renderDash({ groupNews: news({ viaMe: false, goalSec: null }) });
    expect(screen.queryByText(/Joined from your link/)).toBeNull();
    expect(screen.queryByText(/Goal/)).toBeNull();
  });

  it("is absent without news", () => {
    renderDash({ groupNews: null });
    expect(screen.queryByText(/is running it with you/)).toBeNull();
  });

  it("opens the race page from See the group", () => {
    const { props } = renderDash();
    fireEvent.click(screen.getByRole("button", { name: "See the group" }));
    expect(props.openRaceGroup).toHaveBeenCalledWith("e1");
  });

  it("stays on screen when the hub drops it after it is spent", () => {
    const { props, view } = renderDash();
    act(() => { view.rerender(<Dashboard {...(({ ...props, groupNews: null }) as unknown as React.ComponentProps<typeof Dashboard>)} />); });
    expect(screen.getByText("Marta G. is running it with you.")).toBeInTheDocument();
  });

  it("hides Invite someone else when the runner cannot invite", () => {
    renderDash({ groupNews: { ...news(), canInvite: false } });
    expect(screen.queryByRole("button", { name: /Invite someone else/ })).toBeNull();
  });
});
