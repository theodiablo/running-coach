import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AvailabilityEditor } from "./AvailabilityEditor";
import { DAYS } from "../constants";
import { AVAIL_DAY_MAX, AVAIL_DAY_MIN } from "../utils/availability";
import { suggestPlanSessions } from "../utils/planStyles";

afterEach(cleanup);

const renderEditor = (mode: "simple" | "custom", days = 4) => {
  const props = { onDaysChange: vi.fn(), onBandChange: vi.fn(), onSessionsChange: vi.fn() };
  render(<AvailabilityEditor mode={mode} days={days} band="med" sessions={[{ dayOffset: 1, minutes: 45 }]} distanceKm={10} {...props}/>);
  return props;
};

describe("AvailabilityEditor", () => {
  it("offers the time per run as one named choice", () => {
    const props = renderEditor("simple");
    const group = screen.getByRole("radiogroup", { name: "On a run day, how much time do you have?" });
    const [short, medium] = within(group).getAllByRole("radio");
    expect(short).not.toBeChecked();
    expect(medium).toBeChecked();
    fireEvent.click(short!);
    expect(props.onBandChange).toHaveBeenCalledWith("short");
  });

  it("steps the day count, and stops at the ends", () => {
    const props = renderEditor("simple");
    fireEvent.click(screen.getByRole("button", { name: "Fewer days" }));
    fireEvent.click(screen.getByRole("button", { name: "More days" }));
    expect(props.onDaysChange.mock.calls).toEqual([[3], [5]]);
    cleanup();
    renderEditor("simple", AVAIL_DAY_MIN);
    expect(screen.getByRole("button", { name: "Fewer days" })).toBeDisabled();
    cleanup();
    renderEditor("simple", AVAIL_DAY_MAX);
    expect(screen.getByRole("button", { name: "More days" })).toBeDisabled();
  });

  it("dashes the coach's day until it is picked, then adds it with the coach's minutes", () => {
    const props = renderEditor("custom");
    const pick = suggestPlanSessions(10, undefined).find(s => s.dayOffset !== 1)!;
    const chip = screen.getByRole("button", { name: DAYS[pick.dayOffset]! });
    expect(chip).toHaveClass("border-dashed");
    fireEvent.click(chip);
    expect(props.onSessionsChange.mock.calls[0]![0]).toContainEqual({ dayOffset: pick.dayOffset, minutes: pick.minutes });
  });

  it("keeps at least one running day", () => {
    const props = renderEditor("custom");
    fireEvent.click(screen.getByRole("button", { name: "Tue" }));
    expect(props.onSessionsChange).not.toHaveBeenCalled();
  });

  it("says which days and durations are picked", () => {
    renderEditor("custom");
    expect(screen.getByRole("button", { name: "Tue", pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mon", pressed: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "45min", pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1h", pressed: false })).toBeInTheDocument();
  });
});
