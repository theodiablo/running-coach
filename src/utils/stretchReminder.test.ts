import { describe, it, expect } from "vitest";
import { stretchReminderDue, stretchRemindersOn, STRETCH_REMINDER_HOUR, STRETCH_REMINDER_MIN } from "./stretchReminder";
import type { Plan, Run } from "../types";

const day = (offset: number) => {
  const d = new Date(2026, 2, 10 + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const run = (date: string, extra: Partial<Run> = {}) => ({ id: "r" + date, date, type: "LONG", km: 18, durationSec: 6600, ...extra }) as Run;
const afternoon = new Date(2026, 2, 10, 15, 0);
const early = new Date(2026, 2, 10, 7, 0);
const due = (runs: Run[], now: Date, extra: { plan?: Plan | null; log?: { date: string; at: number; routine: "recovery"; sec: number }[]; dismissedOn?: string } = {}) =>
  stretchReminderDue({ runs, plan: extra.plan ?? null, log: extra.log ?? [], now, dismissedOn: extra.dismissedOn });

describe("stretchReminderDue", () => {
  it("is tomorrow morning after a long run today", () => {
    const got = due([run(day(0))], afternoon)!;
    expect([got.at.getDate(), got.at.getHours(), got.at.getMinutes()]).toEqual([11, STRETCH_REMINDER_HOUR, STRETCH_REMINDER_MIN]);
    expect(got.race).toBe(false);
    expect(got.min).toBeGreaterThan(0);
  });

  it("is this morning when yesterday's long run is seen before the hour", () => {
    expect(due([run(day(-1))], early)!.at.getDate()).toBe(10);
  });

  it("is gone once the morning has passed", () => {
    expect(due([run(day(-1))], afternoon)).toBeNull();
  });

  it("follows a race and a 90-minute run, but not an ordinary one", () => {
    expect(due([run(day(0), { type: "RACE" })], afternoon)!.race).toBe(true);
    expect(due([run(day(0), { type: "EASY", durationSec: 5400 })], afternoon)).not.toBeNull();
    expect(due([run(day(0), { type: "EASY", km: 6, durationSec: 2400 })], afternoon)).toBeNull();
    expect(due([run(day(0), { type: "OTHER", km: 0, durationSec: 7200 })], afternoon)).toBeNull();
  });

  it("stays away from a morning with a hard session planned", () => {
    const plan = { weeks: [{ weekNumber: 1, startDate: day(0), phase: "base", sessions: [
      { id: "w1d2", date: day(1), type: "INTERVALS", desc: "", km: 8, pace: 300 }] }] } as unknown as Plan;
    expect(due([run(day(0))], afternoon, { plan })).toBeNull();
  });

  it("is dropped once the runner has stretched that morning", () => {
    const log = [{ date: day(0), at: new Date(2026, 2, 10, 6, 30).getTime(), routine: "recovery" as const, sec: 480 }];
    expect(due([run(day(-1))], early, { log })).toBeNull();
  });

  it("keeps the same id for the same morning, so a re-sync replaces it", () => {
    expect(due([run(day(0))], afternoon)!.id).toBe(due([run(day(0))], new Date(2026, 2, 10, 20, 0))!.id);
  });
});

describe("stretchRemindersOn", () => {
  it("is an explicit opt-in", () => {
    expect(stretchRemindersOn({})).toBe(false);
    expect(stretchRemindersOn({ stretchReminders: true })).toBe(true);
  });

  it("is off whenever stretching suggestions are off", () => {
    expect(stretchRemindersOn({ stretchReminders: true, stretchSuggest: false })).toBe(false);
  });
});
