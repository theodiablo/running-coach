import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AvailabilityEditor } from "./AvailabilityEditor";

afterEach(cleanup);

const renderEditor = (mode: "simple" | "custom") => {
  const props = { onDaysChange: vi.fn(), onBandChange: vi.fn(), onSessionsChange: vi.fn() };
  render(<AvailabilityEditor mode={mode} days={4} band="med" sessions={[{ dayOffset: 1, minutes: 45 }]} distanceKm={10} {...props}/>);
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

  it("says which days and durations are picked", () => {
    renderEditor("custom");
    expect(screen.getByRole("button", { name: "Tue", pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mon", pressed: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "45min", pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1h", pressed: false })).toBeInTheDocument();
  });
});
