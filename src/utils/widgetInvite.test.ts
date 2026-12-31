import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, PlanSession } from "../types";
import { addDays } from "./format";
import { hadAppBeforeWidget, WIDGET_RELEASED, widgetInviteDue } from "./widgetInvite";

describe.each([["Monday", "2026-03-09"], ["midweek", "2026-03-12"]])("widgetInviteDue (%s)", (_name, today) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(today + "T09:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  const sess = (n: number): PlanSession => ({ id: "s" + n, date: addDays(today, n), type: "EASY", desc: "", km: 5, pace: 360, done: false }) as PlanSession;
  const planOf = (...days: number[]) => ({ weeks: [{ weekNumber: 1, startDate: addDays(today, -30), phase: "BASE", sessions: days.map(sess) }] }) as unknown as Plan;
  const base = () => ({
    supported: true, seen: false, count: 0, recorderOpen: false, runs: [{ date: today, type: "EASY", km: 5 }],
    plan: null as Plan | null, remindersOn: false, today, since: addDays(today, -14), imports: false,
  });

  it("is due after the first run", () => expect(widgetInviteDue(base())).toBe(true));

  it.each([
    ["where no widget exists", { supported: false }],
    ["already seen", { seen: true }],
    ["already placed", { count: 1 }],
    ["count unknown", { count: null }],
    ["recording", { recorderOpen: true }],
    ["no run and no plan", { runs: [] }],
  ])("is not due: %s", (_why, over) => expect(widgetInviteDue({ ...base(), ...over })).toBe(false));

  it("reaches a runner with no run once reminders are at the smaller ask", () => {
    const idle = { ...base(), runs: [], remindersOn: true };
    expect(widgetInviteDue({ ...idle, plan: planOf(-6, -4, -2, 1) })).toBe(true);
    expect(widgetInviteDue({ ...idle, plan: planOf(-4, -2, 1) })).toBe(false);
    expect(widgetInviteDue({ ...idle, plan: planOf(-6, -4, -2, 1), remindersOn: false })).toBe(false);
  });
});

describe("hadAppBeforeWidget", () => {
  it("is true only with a run dated before the widget's release", () => {
    expect(hadAppBeforeWidget([{ date: "2026-12-29" }, { date: "2027-02-01" }])).toBe(true);
    expect(hadAppBeforeWidget([{ date: WIDGET_RELEASED }, { date: "" }])).toBe(false);
    expect(hadAppBeforeWidget([])).toBe(false);
  });

  it("uses the later iPhone release date when given one", async () => {
    const { hadAppBeforeWidget, WIDGET_RELEASED, WIDGET_RELEASED_IOS } = await import("./widgetInvite");
    expect(WIDGET_RELEASED_IOS > WIDGET_RELEASED).toBe(true);
    expect(hadAppBeforeWidget([{ date: WIDGET_RELEASED }])).toBe(false);
    expect(hadAppBeforeWidget([{ date: WIDGET_RELEASED }], WIDGET_RELEASED_IOS)).toBe(true);
  });
});
