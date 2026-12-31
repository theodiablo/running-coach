import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../i18n";
import es from "../i18n/locales/es";
import fr from "../i18n/locales/fr";
import type { Plan, PlanSession, Run, SettingsState } from "../types";
import { addDays, fmt } from "./format";
import { buildWidgetPayload, widgetEntryFor, widgetStartSession, WIDGET_DAYS, type WidgetInput } from "./homeWidget";
import { WIDGET_LINES, WIDGET_STATES, WIDGET_TARGETS, WIDGET_TINTS, type WidgetEntry, type WidgetLine } from "./homeWidgetTypes";

const settings = {distanceKm: 10, raceDate: "", maxHR: 0, restHR: 60} as unknown as SettingsState;

// A Monday and a midweek anchor: the plan shape around "today" differs.
describe.each([["Monday", "2026-03-09"], ["midweek", "2026-03-12"]])("home widget (%s)", (_name, today) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(today + "T09:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  const day = (n: number) => addDays(today, n);
  const sess = (n: number, extra: Partial<PlanSession> = {}): PlanSession =>
    ({id: "s" + n, date: day(n), type: "EASY", desc: "Easy run", km: 5, pace: 360, done: false, ...extra}) as PlanSession;
  const planOf = (sessions: PlanSession[]) =>
    ({weeks: [{weekNumber: 1, startDate: day(-30), phase: "BASE", sessions}]}) as unknown as Plan;
  // Every other day, from `from` for ten weeks.
  const regular = (from = 0, extra: Partial<PlanSession> = {}) =>
    planOf(Array.from({length: 35}, (_, i) => sess(from + i * 2, extra)));
  const build = (over: Partial<WidgetInput> = {}) =>
    buildWidgetPayload({plan: regular(), runs: [], settings, today, since: today, ...over});
  const run = (n: number, extra: Partial<Run> = {}): Run => ({date: day(n), type: "EASY", km: 5.2, ...extra});

  it("bakes 28 consecutive days with only known enums and no empty string", () => {
    const p = build({why: "Finish with my brother."});
    expect(p.days.map(d => d.date)).toEqual(Array.from({length: WIDGET_DAYS}, (_, i) => day(i)));
    expect(p.afterFrom).toBe(day(WIDGET_DAYS));
    expect(p.after.length).toBeGreaterThan(0);
    for (const e of [...p.days, ...p.after]) {
      expect(WIDGET_STATES).toContain(e.state);
      expect(WIDGET_TINTS).toContain(e.tint);
      expect(WIDGET_TARGETS).toContain(e.target);
      if (e.ctaTarget) expect(WIDGET_TARGETS).toContain(e.ctaTarget);
      if (e.line) expect(WIDGET_LINES).toContain(e.line);
      expect(JSON.stringify(e)).not.toMatch(/""|widget\.|undefined/);
    }
  });

  it("walks a never-started runner from run to smaller ask to come back, never to rest after", () => {
    const states = build({why: "Finish with my brother."}).days.map(d => d.state);
    expect(states[0]).toBe("run");
    const small = states.indexOf("small"), back = states.indexOf("comeback");
    expect(small).toBeGreaterThan(0);
    expect(back).toBeGreaterThan(small);
    expect(states.slice(small)).not.toContain("rest");
    expect(states.slice(small)).not.toContain("open");
    expect(states.slice(back).every(s => s === "comeback")).toBe(true);
  });

  it("quotes the reason on the smaller ask only when there is one", () => {
    const small = build({why: "Finish with my brother."}).days.find(d => d.state === "small")!;
    expect(small).toMatchObject({tint: "plum", title: "Just 15 minutes.", kind: "It still counts.", target: "start",
      phrase: "You said: “Finish with my brother”."});
    expect(build().days.find(d => d.state === "small")!.phrase).toBeUndefined();
  });

  it("labels a smaller ask on a day without a run with the next session's weekday", () => {
    // Sessions fall on even offsets.
    const rest = build().days.find((d, i) => d.state === "small" && i % 2 === 1)!;
    expect(rest.label).toMatch(/day$/);
    expect(rest.label).not.toBe("Today");
  });

  it("does not walk ahead when runs arrive by import", () => {
    const p = build({imports: true});
    expect(p.days.map(d => d.state)).not.toContain("small");
    expect(p.days.map(d => d.state)).not.toContain("comeback");
    expect(p.days.map(d => d.state)).not.toContain("open");
    expect(p.after).toEqual([expect.objectContaining({state: "stale"})]);
  });

  it("says done for a logged run, names the next one, and welcomes the first run", () => {
    const first = build({runs: [run(0)]}).days[0]!;
    expect(first).toMatchObject({state: "done", title: "5.2 km", kind: "Your first run", target: "home"});
    expect(first.phrase).toMatch(/See you \w+day\./);
    const later = build({plan: planOf([sess(0), sess(1)]), runs: [run(0), run(-3)]}).days[0]!;
    expect(later).toMatchObject({kind: "Run done", phrase: "See you tomorrow."});
    const cross = build({plan: planOf([sess(2)]), runs: [run(0, {type: "OTHER", km: 0, durationSec: 2400})]}).days[0]!;
    expect(cross).toMatchObject({state: "done", tint: "other", title: "40min"});
    expect(build({plan: regular(0, {done: true})}).days[0]!.state).toBe("done");
  });

  it("keeps today's run on show when only cross-training is done", () => {
    const both = planOf([sess(0), sess(0, {id: "x", type: "OTHER", done: true}), sess(2)]);
    expect(build({plan: both}).days[0]!.state).toBe("run");
    const logged = run(0, {type: "OTHER", km: 0, durationSec: 2400});
    expect(build({runs: [logged]}).days[0]!.state).toBe("run");
    expect(build({runs: [logged, run(0)]}).days[0]).toMatchObject({state: "done", title: "5.2 km"});
    expect(build({plan: planOf([sess(2)]), runs: [logged]}).days[0]!.state).toBe("done");
  });

  it("sizes a coach-converted cross session by its minutes, never its km", () => {
    const cross: Partial<PlanSession> = {type: "OTHER", sd: {kind: "crossActivity", activity: "bike", minutes: 45}, km: 7};
    const p = build({plan: planOf([sess(0, cross), sess(2, cross)])});
    expect(p.days[0]).toMatchObject({title: "45min", cta: "Start run"});
    expect(p.days[0]!.upcoming![0]!.text).toBe("Cross-training · 45min");
  });

  it("offers no start for a session the phone can't record", () => {
    const swim: Partial<PlanSession> = {type: "OTHER", sd: {kind: "crossActivity", activity: "swim", minutes: 30}};
    const e = build({plan: planOf([sess(0, swim), sess(2)])}).days[0]!;
    expect(e.state).toBe("run");
    expect(e.cta).toBeUndefined();
    expect(e.ctaTarget).toBeUndefined();
    const open = build({plan: planOf([sess(-2, swim), sess(20)]), since: day(-9)}).days[0]!;
    expect(open.state).toBe("open");
    expect(open.cta).toBeUndefined();
  });

  it("says skipped only when today was answered with a skip", () => {
    const e = build({plan: planOf([sess(0, {skipped: true}), sess(2)])}).days[0]!;
    expect(e.state).toBe("skipped");
    expect(e.title).toMatch(/^Skipped\. Next: \w+day$/);
  });

  it("shows race day with no projected time, then no plan after it", () => {
    const p = build({plan: planOf([sess(0, {type: "RACE", km: 10})])});
    expect(p.days[0]).toMatchObject({state: "race", tint: "race", label: "Race day", title: "10 km", kind: "Race",
      cta: "Start run", ctaTarget: "start", target: "home"});
    expect(p.days[0]!.stats).toBeUndefined();
    expect(p.days[0]!.phrase).toBeTruthy();
    expect(p.days[1]).toMatchObject({state: "noplan", title: "What's next?", kind: "Pick a goal for your next weeks."});
    expect(p.after).toEqual([expect.objectContaining({state: "noplan", title: "What's next?"})]);
  });

  it("names the race and shows the runner's own goal, with its pace", () => {
    const main = sess(3, {id: "race", type: "RACE", km: 10, editionId: "e1"});
    const p = build({plan: planOf([sess(0, {done: true}), sess(1, {done: true}), main]),
      settings: {...settings, goalSec: 3000} as SettingsState,
      participations: [{editionId: "e1", label: "Behobia 2027", goalSec: 2700}]});
    expect(p.days[3]).toMatchObject({kind: "Behobia", stats: [{value: "Goal 50:00", caption: "5:00 /km"}],
      footer: "2 runs in the bank"});
  });

  it("puts the runs in the bank where the goal would be when none is set", () => {
    const p = build({plan: planOf([sess(0, {done: true}), sess(1, {done: true}), sess(3, {id: "race", type: "RACE", km: 5})])});
    expect(p.days[3]).toMatchObject({kind: "Race", stats: [{value: "2 runs in the bank"}], footer: "Week 1 of 1"});
  });

  it("counts only training runs done before race day as in the bank", () => {
    const p = build({plan: planOf([sess(0, {done: true}), sess(1, {done: true, type: "OTHER", km: 0}),
      sess(2, {id: "tune", type: "RACE", km: 5, done: true}), sess(3, {id: "race", type: "RACE", km: 5}), sess(4, {done: true})])});
    expect(p.days[3]!.stats).toEqual([{value: "1 run in the bank"}]);
  });

  it("starts the race from the widget on race day, ahead of another session that day", () => {
    const day = (type: string, over = {}) => ({...sess(0), type, ...over}) as PlanSession;
    const date = sess(0).date;
    expect(widgetStartSession([day("EASY", {id: "a"}), day("RACE", {id: "race"})], date)?.id).toBe("race");
    expect(widgetStartSession([day("OTHER", {id: "o"}), day("EASY", {id: "a"})], date)?.id).toBe("a");
    expect(widgetStartSession([day("RACE", {id: "race", done: true})], date)).toBeUndefined();
  });

  it("stands \"Race\" in for a name that would wrap beside the Start button", () => {
    const p = build({plan: planOf([sess(3, {id: "race", type: "RACE", km: 42.2, editionId: "e1"})]),
      participations: [{editionId: "e1", label: "ASICS Marathon de Paris 2027"}]});
    expect(p.days[3]!.kind).toBe("Race");
  });

  it("reads a secondary race's goal off its participation, and drops a name too long to fit", () => {
    const other = sess(4, {id: "race-e2", type: "RACE", km: 5, editionId: "e2"});
    const p = build({plan: planOf([other, sess(20, {id: "race", type: "RACE", km: 10})]),
      settings: {...settings, goalSec: 3000} as SettingsState,
      participations: [{editionId: "e2", label: "Marathon International de Bordeaux Métropole 2027", goalSec: 1500}]});
    expect(p.days[4]).toMatchObject({kind: "Race", stats: [{value: "Goal 25:00", caption: "5:00 /km"}]});
    expect(p.days[4]!.upcoming?.[0]).toMatchObject({tint: "race"});
  });

  it("asks for a goal without a plan", () => {
    const p = build({plan: null});
    expect(p.days.every(d => d.state === "noplan")).toBe(true);
    expect(p.after).toHaveLength(1);
    expect(p.after[0]!.title).toBe("Pick a goal and get your first week.");
  });

  it("says when a plan starts", () => {
    const e = build({plan: planOf([sess(5), sess(7)])}).days[0]!;
    expect(e.state).toBe("preplan");
    expect(e.title).toMatch(/^Your plan starts \w+day\.$/);
  });

  it("dates a start a week or more away", () => {
    const far = build({plan: planOf([sess(7), sess(9)])});
    expect(far.days[0]!.title).toBe("Your plan starts " + fmt.sht(day(7)) + ".");
    expect(far.days[1]!.title).toMatch(/^Your plan starts \w+day\.$/);
  });

  it("keeps the last training session's rung when only the race remains", () => {
    const ahead = [0, 2, 4, 6].map(n => sess(n));
    const p = build({plan: planOf([...ahead, sess(12, {id: "race", type: "RACE", km: 10})])});
    expect(p.days[6]!.state).toBe("small");
    for (const i of [7, 8, 11]) expect(p.days[i]!.state).toBe("small");
    expect(p.days[12]!.state).toBe("race");
  });

  it("stops naming the weekday of an open run a week old", () => {
    const p = build({plan: planOf([sess(-6), sess(20)]), since: day(-10)});
    expect(p.days[0]!.stats![0]!.value).toMatch(/^From \w+day$/);
    expect(p.days[0]!.stats![0]!.caption).toBe("Today works too.");
    expect(p.days[1]!.stats![0]).toEqual({value: "From last week", caption: "Today works too."});
  });

  it("leaves a long reason out of the come-back titles, not off the smaller ask", () => {
    const why = "I want to finish the race with my brother this time";
    expect(why.length).toBeGreaterThan(45);
    for (let seed = 0; seed < 3; seed++) {
      const p = build({why, seed});
      expect([...p.days, ...p.after].map(e => e.line)).not.toContain("reason");
      expect(p.days.find(d => d.state === "small")!.phrase).toContain(why);
    }
    expect(build({why: why.slice(0, 45)}).after.map(e => e.line)).toContain("reason");
  });

  it("shows one open run, the most recent, and only inside 14 days", () => {
    const plan = planOf([sess(-5, {km: 7}), sess(-2, {km: 8}), sess(20)]);
    const p = build({plan, runs: [run(-6)], since: day(-10)});
    expect(p.days[0]).toMatchObject({state: "open", title: "8 km", amber: true, target: "home"});
    expect(p.days[0]!.stats).toHaveLength(1);
    expect(p.days[0]!.upcoming).toHaveLength(1);
    expect(p.days[12]!.state).toBe("open");
    expect(p.days[13]!.state).toBe("rest");
    const imported = build({plan, runs: [run(-6)], since: day(-10), imports: true});
    expect(imported.days[0]!.state).toBe("open");
    expect(imported.days[1]!.state).toBe("rest");
  });

  it("names what is next on a rest day", () => {
    const e = build({plan: planOf([sess(-2, {done: true}), sess(1), sess(3, {type: "LONG", km: 12})])}).days[0]!;
    expect(e).toMatchObject({state: "rest", title: "That's training too."});
    expect(e.kind).toMatch(/^Next: \w+day · Easy run · 5 km$/);
    expect(e.upcoming).toHaveLength(2);
    expect(e.upcoming![1]).toMatchObject({text: "Long run · 12 km", tint: "long"});
  });

  it("counts runs left near a main race, else the week", () => {
    const race = planOf([sess(0), sess(2), sess(10, {id: "race", type: "RACE", km: 10})]);
    expect(build({plan: race}).days[0]!.footer).toBe("2 runs left");
    expect(build({plan: race, runs: [run(1)]}).days[2]!.footer).toBe("Last run before race day");
    expect(build().days[0]!.footer).toBe("Week 1 of 1");
  });

  it("picks the spot from what the runner records", () => {
    const feel = build().days[0]!;
    expect(feel).toMatchObject({effort: 2, stats: [{value: "You can chat", caption: "30 min"}]});
    const gps = build({runs: [run(-1, {source: "gps"})]}).days[0]!;
    expect(gps.stats).toEqual([{value: "6:00 /km", caption: "30 min"}]);
    expect(gps.effort).toBeUndefined();
    const hr = build({runs: [run(-1, {source: "gps", hr: 140})], settings: {...settings, maxHR: 190}}).days[0]!;
    expect(hr.stats![0]).toEqual({value: "138–151 bpm", caption: "Zone 2 · easy"});
  });

  it("titles intervals by their structure, with the jogs", () => {
    const plan = planOf([sess(0, {type: "INTERVALS", sd: {kind: "intervals", variant: "standard", reps: 6, repM: 800}, km: 8, pace: 290})]);
    const e = build({plan, runs: [run(-1, {source: "gps"})]}).days[0]!;
    expect(e.title).toBe("6 × 800 m fast");
    expect(e.stats).toEqual([{value: "4:50 /km", caption: "fast parts"}, {value: "Easy jog", caption: "in between"}]);
  });

  it("rotates every come-back line without repeating two days running", () => {
    const sessions = Array.from({length: 60}, (_, i) => sess(i * 2 - 20));
    const lines = (why: string, seed: number) => {
      const out: WidgetLine[] = [];
      for (let at = 0; at < 3; at++) {
        const p = buildWidgetPayload({plan: planOf(sessions), runs: [], settings, today: day(at * 28), why, seed});
        out.push(...p.days.map(d => d.line!));
      }
      return out;
    };
    const withWhy = lines("My brother", 1);
    expect(withWhy.every(Boolean)).toBe(true);
    withWhy.slice(1).forEach((l, i) => expect(l).not.toBe(withWhy[i]));
    expect(new Set(withWhy)).toEqual(new Set(WIDGET_LINES));
    expect(new Set(lines("", 1))).toEqual(new Set(WIDGET_LINES.filter(l => l !== "reason")));
    expect(lines("", 2)).not.toEqual(lines("", 1));
  });

  it("points plan lines at the change sheet and the rest at a run", () => {
    for (let seed = 0; seed < 3; seed++) {
      for (const e of build({seed, why: "x"}).after) {
        const plan = ["stillYourPlan", "planFits", "tooMuchPlan"].includes(e.line!);
        expect(e).toMatchObject({target: plan ? "changePlan" : "start", ctaTarget: plan ? "changePlan" : "start"});
      }
    }
  });

  it("keeps the wrapped rotation free of repeats", () => {
    for (let seed = 0; seed < 200; seed++) {
      const {after} = build({seed});
      expect(after[0]!.line).not.toBe(after[after.length - 1]!.line);
    }
  });

  it("picks the entry before, inside and after the baked days", () => {
    const p = build();
    expect(widgetEntryFor(p, day(3))).toBe(p.days[3]);
    expect(widgetEntryFor(p, day(-1))).toBe(p.after[0]);
    expect(widgetEntryFor(p, "nonsense")).toBe(p.after[0]);
    expect(widgetEntryFor(p, day(28))).toBe(p.after[0]);
    expect(widgetEntryFor(p, day(28 + p.after.length + 2))).toBe(p.after[2]);
  });

  describe("in fr and es", () => {
    afterAll(async () => { await i18n.changeLanguage("en"); });

    it.each(["en", "fr", "es"])("%s keeps come-back lines short and dash free", async lang => {
      i18n.addResourceBundle("fr", "translation", fr);
      i18n.addResourceBundle("es", "translation", es);
      await i18n.changeLanguage(lang);
      const payloads = [build(), build({runs: [run(0)]}), build({plan: null}), build({imports: true}),
        build({plan: planOf([sess(5)])}), build({plan: planOf([sess(-2), sess(20)]), since: day(-9)}),
        build({plan: planOf([sess(0, {type: "RACE"})])})];
      const all: WidgetEntry[] = payloads.flatMap(p => [...p.days, ...p.after]);
      if (lang !== "en") expect(JSON.stringify(all)).not.toContain("—");
      expect(JSON.stringify(all)).not.toContain("widget.");
      for (const e of all) if (e.line && e.line !== "reason") expect(e.title.length, e.title).toBeLessThanOrEqual(30);
    });
  });
});
