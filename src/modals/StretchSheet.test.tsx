import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import { StretchSheet } from "./StretchSheet";
import { dismissTop } from "../utils/backDismiss";

vi.mock("../cues", () => ({ primeStretchCues: vi.fn(), stretchCue: vi.fn(), releaseCues: vi.fn() }));
vi.mock("../hooks/useKeepAwake", () => ({ useKeepAwake: vi.fn() }));
afterEach(cleanup);

const setup = (target: React.ComponentProps<typeof StretchSheet>["target"], log: React.ComponentProps<typeof StretchSheet>["log"] = []) => {
  const props = { target, weekCount: 1, log, voice: true, onVoiceChange: vi.fn(), onComplete: vi.fn(), onFeedback: vi.fn(), onClose: vi.fn() };
  render(<StretchSheet {...props}/>);
  return props;
};

describe("StretchSheet", () => {
  it("lists the four routines when opened on demand", () => {
    setup(null);
    for (const name of ["Cool-down", "Recovery mobility", "Warm-up drills", "Rest-day stretch"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    expect(screen.getByText(/1 session this week/)).toBeInTheDocument();
  });

  it("opens a Home suggestion straight on its routine, saying why", () => {
    setup({ routine: "cooldown", variant: "classic", focus: "hills", km: 12 });
    expect(screen.getByText("Cool-down")).toBeInTheDocument();
    expect(screen.getByText("A hilly 12.0 km, so the calf stretches get 45 s.")).toBeInTheDocument();
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Wall calf stretch");
    expect(rows[0]).toHaveTextContent("45 s each side");
  });

  it("offers the other versions of a routine and plays the one picked", () => {
    setup({ routine: "cooldown", variant: "classic", focus: "hills", km: 12 });
    expect(screen.getByRole("button", { name: "Classic" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Standing" }));
    expect(screen.getByRole("button", { name: "Standing" })).toHaveAttribute("aria-pressed", "true");
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Toes-up wall calf stretch");
    expect(rows[0]).toHaveTextContent("45 s each side");
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("img", { name: "Toes-up wall calf stretch" })).toBeInTheDocument();
  });

  it("logs the version that was played", () => {
    vi.useFakeTimers();
    try {
      const p = setup({ routine: "cooldown", variant: "classic", focus: "standard", km: 8 });
      fireEvent.click(screen.getByRole("button", { name: "Mix" }));
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      fireEvent.click(screen.getAllByRole("button", { name: "Start" }).at(-1)!);
      act(() => { vi.advanceTimersByTime(20 * 60e3); });
      expect(p.onComplete).toHaveBeenCalledWith("cooldown", "mix", expect.any(Number));
    } finally { vi.useRealTimers(); }
  });

  it("drops a suggestion's tuning once back on the list", () => {
    setup({ routine: "cooldown", variant: "standing", focus: "hills", km: 12 });
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("45 s each side");
    fireEvent.click(screen.getByText("All routines"));
    fireEvent.click(screen.getByText("Cool-down"));
    expect(screen.getByRole("button", { name: "Classic" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("30 s each side");
  });

  it("opens a routine from the list on the version after the last one done", () => {
    setup(null, [{ date: "2026-03-09", at: 1, routine: "cooldown", variant: "classic", sec: 420 }]);
    fireEvent.click(screen.getByText("Cool-down"));
    expect(screen.getByRole("button", { name: "Standing" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows no version picker for a routine that has one version", () => {
    setup(null);
    fireEvent.click(screen.getByText("Warm-up drills"));
    expect(screen.queryByRole("group", { name: "Versions" })).not.toBeInTheDocument();
  });

  it("shows the rest-day rounds and the closing stretch apart", () => {
    setup(null);
    fireEvent.click(screen.getByText("Rest-day stretch"));
    expect(screen.getByText("× 2 rounds")).toBeInTheDocument();
    expect(screen.getByText("Then")).toBeInTheDocument();
  });

  it("back from a routine picked in the list returns to the list", () => {
    const p = setup(null);
    fireEvent.click(screen.getByText("Warm-up drills"));
    expect(screen.getByText("Leg swings")).toBeInTheDocument();
    act(() => { dismissTop(); });
    expect(p.onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Rest-day stretch")).toBeInTheDocument();
    act(() => { dismissTop(); });
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it("starts the player and logs the routine it ran", () => {
    setup({ routine: "recovery", variant: "classic", km: 18, race: false });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByText("Get ready")).toBeInTheDocument();
    expect(screen.getAllByText("Wall calf stretch").length).toBeGreaterThan(0);
  });

  it("previews a move from the routine, both sides, then the next one", () => {
    setup({ routine: "cooldown", variant: "classic", focus: "standard", km: 8 });
    fireEvent.click(screen.getByText("Wall calf stretch"));
    expect(screen.getByRole("heading", { name: "Wall calf stretch" })).toBeInTheDocument();
    expect(screen.getByText("Back leg straight, heel down")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Left side" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Right side" }));
    expect(screen.getByRole("button", { name: "Right side" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(screen.getByRole("heading", { name: "Bent-knee calf stretch" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Left side" })).toHaveAttribute("aria-pressed", "true");
  });

  it("back from a preview returns to the routine, not the list", () => {
    const p = setup(null);
    fireEvent.click(screen.getByText("Warm-up drills"));
    fireEvent.click(screen.getByText("Leg swings"));
    act(() => { dismissTop(); });
    expect(screen.queryByRole("heading", { name: "Leg swings" })).not.toBeInTheDocument();
    expect(screen.getByText("Leg swings")).toBeInTheDocument();
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("offers no history before anything is logged", () => {
    setup(null);
    expect(screen.queryByRole("button", { name: "History" })).not.toBeInTheDocument();
  });

  it("opens the history week by week, and back returns to the sheet", () => {
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const p = setup(null, [
      { date, at: today.getTime() - 1000, routine: "cooldown", sec: 430 },
      { date, at: today.getTime(), routine: "recovery", sec: 550 },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText("Stretch history")).toBeInTheDocument();
    expect(screen.getByText("This week")).toBeInTheDocument();
    expect(screen.getByText("2 sessions · 16 min")).toBeInTheDocument();
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Recovery mobility");
    expect(rows[1]).toHaveTextContent("7 min");
    act(() => { dismissTop(); });
    expect(screen.queryByText("Stretch history")).not.toBeInTheDocument();
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("no longer reads as a beta", () => {
    setup(null);
    expect(screen.queryByText(/hasn't been tested much yet/)).toBeNull();
    expect(screen.queryByText("Beta")).toBeNull();
  });
});
