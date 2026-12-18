import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { StatsView } from "./StatsView";
import type { Run, SettingsState } from "../types";

afterEach(() => { cleanup(); vi.useRealTimers(); });
beforeEach(() => vi.useFakeTimers());
const at = (iso: string) => vi.setSystemTime(new Date(`${iso}T09:00:00`));

const run = (date: string): Run => ({ id: date, date, type: "EASY", km: 6, durationSec: 2200 }) as Run;
const RUNS = ["02-03", "03-10", "05-04", "08-15", "10-20"].map(m => run(`2026-${m}`));
const SETTINGS = { raceDate: "", distanceKm: "", goalSec: "" } as unknown as SettingsState;

const view = (over: Partial<Parameters<typeof StatsView>[0]> = {}) =>
  render(<StatsView runs={RUNS} settings={SETTINGS} openYearStory={vi.fn()} {...over}/>);
const row = () => screen.queryByRole("button", { name: /Your 2026 in review/ });

describe("StatsView year in review row", () => {
  it("opens the story of the year in December", () => {
    at("2026-12-01");
    const openYearStory = vi.fn();
    view({ openYearStory });
    fireEvent.click(row()!);
    expect(openYearStory).toHaveBeenCalledWith(2026);
  });

  it("covers the previous year through 31 January", () => {
    at("2027-01-31");
    const openYearStory = vi.fn();
    view({ openYearStory });
    fireEvent.click(row()!);
    expect(openYearStory).toHaveBeenCalledWith(2026);
  });

  it("is absent on 30 November and on 1 February", () => {
    at("2026-11-30");
    view();
    expect(row()).toBeNull();
    cleanup();
    at("2027-02-01");
    view();
    expect(screen.queryByRole("button", { name: /in review/ })).toBeNull();
  });

  it("is absent with fewer than five runs in the year, or without an opener", () => {
    at("2026-12-18");
    view({ runs: RUNS.slice(0, 4) });
    expect(row()).toBeNull();
    cleanup();
    view({ openYearStory: undefined });
    expect(row()).toBeNull();
  });

  it("is free: shown without premium", () => {
    at("2026-12-18");
    view({ isPremium: false });
    expect(row()).toBeInTheDocument();
  });
});
