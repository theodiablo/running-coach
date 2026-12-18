import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

const track = vi.fn();
vi.mock("../telemetry", () => ({ track: (...a: unknown[]) => track(...a) }));

const { RunsWithPicker } = await import("./RunsWithPicker");

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("RunsWithPicker", () => {
  it("answers in one tap for everything but a watch", () => {
    const onAnswer = vi.fn();
    render(<RunsWithPicker from="integrations" onAnswer={onAnswer}/>);
    fireEvent.click(screen.getByRole("radio", { name: /A heart-rate strap/ }));
    expect(onAnswer).toHaveBeenCalledWith("strap", undefined);
    expect(track).toHaveBeenCalledWith("runs_with_answered", { answer: "strap", from: "integrations" });
  });

  it("asks which watch, and only answers once the brand is picked", () => {
    const onAnswer = vi.fn();
    render(<RunsWithPicker from="onboarding" onAnswer={onAnswer}/>);
    fireEvent.click(screen.getByRole("radio", { name: /A watch/ }));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByText(/Amazfit or Zepp, Samsung, Fitbit/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Suunto" }));
    expect(onAnswer).toHaveBeenCalledWith("watch", "suunto");
    expect(track).toHaveBeenCalledWith("runs_with_answered", { answer: "watch", brand: "suunto", from: "onboarding" });
  });

  it("shows the saved answer as chosen, with its brand pressed", () => {
    render(<RunsWithPicker answer="watch" brand="polar" from="integrations" onAnswer={vi.fn()}/>);
    expect(screen.getByRole("radio", { name: /A watch/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Polar" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Garmin" })).toHaveAttribute("aria-pressed", "false");
  });
});
