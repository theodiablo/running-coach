import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { StatsView } from "../views/StatsView";
import { ymd } from "../utils/format";
import type { Run, SettingsState } from "../types";

afterEach(() => { cleanup(); vi.useRealTimers(); });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-21T09:00:00")); });

const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
const mkRuns = () => [3, 10, 40].map(n => ({ id: String(n), date: day(n), type: "EASY", km: 8, durationSec: 2900 }) as unknown as Run);
const settings = { raceDate: "", distanceKm: "", goalSec: "" } as unknown as SettingsState;

describe("period comparisons gate", () => {
  it("shows a free user nothing", () => {
    render(<StatsView runs={mkRuns()} settings={settings} isPremium={false}/>);
    expect(screen.queryByText("Compare periods")).toBeNull();
  });
  it("shows a premium user the section with plain changes", () => {
    render(<StatsView runs={mkRuns()} settings={settings} isPremium/>);
    expect(screen.getByText("Compare periods")).toBeInTheDocument();
    expect(screen.getByText("Last 4 weeks vs the 4 before")).toBeInTheDocument();
    expect(within(screen.getByTestId("period-compare")).getByText("Distance")).toBeInTheDocument();
  });
  it("names the two years apart in the year preset", () => {
    const lastYear = { id: "ly", date: day(365), type: "EASY", km: 8, durationSec: 2900 } as unknown as Run;
    render(<StatsView runs={[...mkRuns(), lastYear]} settings={settings} isPremium/>);
    fireEvent.click(screen.getByRole("radio", { name: "Year" }));
    expect(screen.getByRole("columnheader", { name: "2026" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "2025" })).toBeInTheDocument();
  });
});
