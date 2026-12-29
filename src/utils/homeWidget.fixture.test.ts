import { readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, PlanSession, SettingsState } from "../types";
import { addDays } from "./format";
import { buildWidgetPayload } from "./homeWidget";

// The one payload the Kotlin tests parse too, so the two sides cannot drift apart.
const FILE = "android/app/src/test/resources/widget-payload.fixture.json";
const REGENERATE = "UPDATE_WIDGET_FIXTURE=1 npx vitest run src/utils/homeWidget.fixture";

describe("widget payload fixture", () => {
  const today = "2026-03-09";
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(today + "T09:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  const build = () => {
    const day = (n: number) => addDays(today, n);
    // Every other day; today's is done.
    const sessions = Array.from({length: 20}, (_, i) =>
      ({id: "s" + i, date: day(i * 2), type: i === 2 ? "LONG" : "EASY", desc: "", km: 5, pace: 360, done: i === 0}) as PlanSession);
    const plan = {weeks: [{weekNumber: 1, startDate: today, phase: "BASE", sessions}]} as unknown as Plan;
    return buildWidgetPayload({
      plan, runs: [{date: today, type: "EASY", km: 5.2}], today, since: today, seed: 1, why: "Finish with my brother.",
      settings: {distanceKm: 10, raceDate: "", maxHR: 0, restHR: 60} as unknown as SettingsState,
    });
  };

  it("covers the states the native side draws", () => {
    const {days, after} = build();
    for (const state of ["done", "rest", "run", "open", "small", "comeback"]) expect(days.map(d => d.state)).toContain(state);
    const run = days.find(d => d.state === "run")!;
    for (const key of ["stats", "effort", "phrase", "cta", "upcoming", "footer"] as const) expect(run[key]).toBeDefined();
    expect(days.find(d => d.state === "open")!.amber).toBe(true);
    expect(after[0]!.line).toBeDefined();
  });

  it("matches the committed file", () => {
    const json = JSON.stringify(build(), null, 2) + "\n";
    if (process.env.UPDATE_WIDGET_FIXTURE) writeFileSync(FILE, json);
    expect(readFileSync(FILE, "utf8"), `${FILE} is stale: run \`${REGENERATE}\` and check the Kotlin tests`).toBe(json);
  });
});
