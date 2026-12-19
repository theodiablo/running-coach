import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { PbProgressionCard } from "./PbProgressionCard";
import { StatsView } from "../views/StatsView";
import type { Run, SettingsState } from "../types";

afterEach(() => { cleanup(); vi.useRealTimers(); });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-21T09:00:00")); });

const run = (id: string, date: string, km: number, durationSec: number, extra: Partial<Run> = {}) =>
  ({ id, date, type: "EASY", km, durationSec, ...extra }) as unknown as Run;
const settings = { raceDate: "", distanceKm: "", goalSec: "" } as unknown as SettingsState;

describe("PbProgressionCard", () => {
  it("renders nothing without efforts", () => {
    const { container } = render(<PbProgressionCard runs={[run("a", "2026-01-01", 7, 2500)]}/>);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists improvements with the total gain and marks estimates", () => {
    render(<PbProgressionCard runs={[run("a", "2026-01-01", 5, 1500), run("b", "2026-02-01", 5, 1400)]}/>);
    expect(screen.getByText(/faster since the first/)).toBeInTheDocument();
    expect(screen.getAllByText(/\(estimate\)/).length).toBe(2);
    expect(screen.getByText(/Estimate: worked out/)).toBeInTheDocument();
  });

  it("does not mark a measured effort as an estimate", () => {
    render(<PbProgressionCard runs={[run("a", "2026-01-01", 5.2, 1500, { bestEfforts: { "5k": 1450 } })]}/>);
    expect(screen.queryByText(/estimate/i)).toBeNull();
  });

  it("calls a single effort a first time and switches distance", () => {
    render(<PbProgressionCard runs={[run("a", "2026-01-01", 5, 1500), run("b", "2026-02-01", 10, 3000)]}/>);
    expect(screen.getByText(/First time on the board/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "10K" }));
    expect(screen.getByText(/First time on the board: 50:00/)).toBeInTheDocument();
  });
});

describe("premium stats cards gate", () => {
  const runs = [run("a", "2026-01-01", 5, 1500), run("b", "2026-02-01", 5, 1400)];
  it("shows a free runner neither card", () => {
    render(<StatsView runs={runs} settings={settings} isPremium={false}/>);
    expect(screen.queryByText("Personal best progress")).toBeNull();
    expect(screen.queryByText("Year in review")).toBeNull();
  });
  it("shows a premium runner both", () => {
    render(<StatsView runs={runs} settings={settings} isPremium/>);
    expect(screen.getByText("Personal best progress")).toBeInTheDocument();
    expect(screen.getByText("Year in review")).toBeInTheDocument();
  });
});
