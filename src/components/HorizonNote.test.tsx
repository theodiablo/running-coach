import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { HorizonNote } from "./HorizonNote";

const layout = [{ dayOffset: 1, minutes: 45 }, { dayOffset: 3, minutes: 45 }, { dayOffset: 6, minutes: 90 }];

describe("HorizonNote", () => {
  it("offers each worked-out change and applies it", () => {
    const onAddDays = vi.fn(), onGoal = vi.fn();
    render(<HorizonNote horizon={{ challenging: true, planSessions: layout, goalSec: 16200 }} onAddDays={onAddDays} onGoal={onGoal}/>);
    fireEvent.click(screen.getByRole("button", { name: "Run 3 days a week" }));
    fireEvent.click(screen.getByRole("button", { name: "Aim for 4:30:00" }));
    expect(onAddDays).toHaveBeenCalledWith(layout);
    expect(onGoal).toHaveBeenCalledWith(16200);
  });

  it("says plainly when no single change makes it gentle", () => {
    render(<HorizonNote horizon={{ challenging: true }} onAddDays={vi.fn()} onGoal={vi.fn()} onKeep={vi.fn()}/>);
    expect(screen.getByText(/no single change/)).toBeInTheDocument();
    expect(screen.getAllByRole("button").map(b => b.textContent)).toEqual(["Keep my plan"]);
  });

  it("names the first long run, not the build-up, when the race is simply close", () => {
    const { rerender } = render(<HorizonNote horizon={{ challenging: true, start: true }} onKeep={vi.fn()}/>);
    expect(screen.getByText(/your first long run is longer than what you are used to/)).toBeInTheDocument();
    rerender(<HorizonNote horizon={{ challenging: true }} onKeep={vi.fn()}/>);
    expect(screen.queryByText(/your first long run is longer/)).toBeNull();
  });

  it("keeps the plan as built when dismissed", () => {
    const onKeep = vi.fn();
    render(<HorizonNote horizon={{ challenging: true, goalSec: 16200 }} onGoal={vi.fn()} onKeep={onKeep}/>);
    fireEvent.click(screen.getByRole("button", { name: "Keep my plan" }));
    expect(onKeep).toHaveBeenCalledOnce();
  });

  it("has nothing to dismiss where moving on is the dismissal", () => {
    render(<HorizonNote horizon={{ challenging: true, goalSec: 16200 }} onGoal={vi.fn()}/>);
    expect(screen.queryByRole("button", { name: "Keep my plan" })).toBeNull();
  });
});
