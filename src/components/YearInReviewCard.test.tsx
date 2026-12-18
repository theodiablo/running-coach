import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { YearInReviewCard } from "./YearInReviewCard";
import type { Run } from "../types";

afterEach(() => { cleanup(); vi.useRealTimers(); });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-21T09:00:00")); });

const run = (id: string, date: string, km: number, durationSec: number, extra: Partial<Run> = {}) =>
  ({ id, date, type: "EASY", km, durationSec, ...extra }) as unknown as Run;

describe("YearInReviewCard", () => {
  it("renders nothing without runs", () => {
    const { container } = render(<YearInReviewCard runs={[]}/>);
    expect(container).toBeEmptyDOMElement();
  });

  it("defaults to the current year and shows its totals", () => {
    render(<YearInReviewCard runs={[run("a", "2026-01-05", 10, 3000), run("b", "2025-03-01", 5, 1500)]}/>);
    expect(screen.getAllByText("10 km").length).toBeGreaterThan(0);
    expect(screen.getByText("January")).toBeInTheDocument();
  });

  it("falls back to the latest year with runs and switches years", () => {
    render(<YearInReviewCard runs={[run("a", "2025-03-01", 5, 1500), run("b", "2024-03-01", 8, 2400)]}/>);
    expect(screen.getAllByText("5 km").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("radio", { name: "2024" }));
    expect(screen.getAllByText("8 km").length).toBeGreaterThan(0);
  });

  it("notes cross-training time and hides the picker for a single year", () => {
    render(<YearInReviewCard runs={[run("a", "2026-01-05", 5, 1500), run("b", "2026-01-06", 0, 3600, { type: "OTHER" })]}/>);
    expect(screen.getByText("Time includes 1 cross-training session.")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });
});
