import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildPlan, LONG_RUN_MAX_SEC, canRecordSession, carryProgress, findOpenPlanSession, planSessionPrefill, sessionMeta, sessionRecorderActivity } from "./plan";
import { overdueByWeek } from "./overdue";
import type { Plan } from "../types";
import { ymd } from "./format";

type TestSession = {
  id?: string;
  date: string;
  type: string;
  km: number | string;
  pace?: number | string | null;
  done?: boolean;
  desc?: string;
  editionId?: string | null;
};
type TestWeek = { weekNumber: number; startDate: string; phase: string; sessions: TestSession[] };
type TestPlan = { weeks: TestWeek[]; longRunPeakKm: number };

// buildPlan is relative to "today"; build a race date a fixed span ahead so the
// plan always has a healthy number of weeks regardless of when tests run.
function raceDateInDays(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return ymd(d);
}

const SESSIONS = [{dayOffset: 2, minutes: 30}, {dayOffset: 6, minutes: 60}];

describe("buildPlan", () => {
  it("computes flat target pace", () => {
    const plan = buildPlan(raceDateInDays(120), 7200, SESSIONS, 20, 0);
    expect(plan.targetPace).toBe(360); // 7200 / 20
  });

  it("grade-adjusts target pace for race elevation", () => {
    const plan = buildPlan(raceDateInDays(120), 7200, SESSIONS, 20, 200);
    // flatEqDist = 20 + 8*200/1000 = 21.6; round(7200 / 21.6) = 333
    expect(plan.targetPace).toBe(333);
    expect(plan.raceElevation).toBe(200);
  });

  it("ends with a single RACE-day week", () => {
    const plan = buildPlan(raceDateInDays(120), 7200, SESSIONS, 20, 0);
    const last = plan.weeks[plan.weeks.length - 1];
    expect(last!.phase).toBe("RACE");
    expect(last!.sessions).toHaveLength(1);
    expect(last!.sessions[0]!.type).toBe("RACE");
    expect(last!.sessions[0]!.km).toBe(20);
  });

  it("produces weeks with sane, well-formed sessions", () => {
    const plan = buildPlan(raceDateInDays(120), 7200, SESSIONS, 20, 0);
    expect(plan.weeks.length).toBeGreaterThan(2);
    const phases = new Set(plan.weeks.map(w => w.phase));
    expect(phases.has("RACE")).toBe(true);
    // Every non-race session is uncompleted, identified, and at least 1.5 km.
    plan.weeks.slice(0, -1).forEach(w => {
      w.sessions.forEach(s => {
        expect(s.done).toBe(false);
        expect(s.id).toBeTruthy();
        expect(s.km).toBeGreaterThanOrEqual(1.5);
        expect(s.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      });
    });
  });

  // ── Phase 1: distance-scaled long run ──────────────────────────────────────
  // Peak long run is driven by race distance, NOT the session minutes budget.
  const longKms = (plan: TestPlan) => plan.weeks.slice(0, -1)
    .flatMap(w => w.sessions).filter(s => s.type === "LONG").map(s => Number(s.km));
  const firstLong = (plan: TestPlan) => {
    for (const w of plan.weeks.slice(0, -1)) {
      const l = w.sessions.find(s => s.type === "LONG");
      if (l) return Number(l.km);
    }
    return null;
  };

  it("scales the peak long run toward race distance, not the 60-min session cap", () => {
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200);
    // 0.9 * 20 = 18 km — far beyond the old ~9.8 km time-cap from a 60-min long day.
    expect(plan.longRunPeakKm).toBe(18);
    expect(Math.max(...longKms(plan))).toBeGreaterThanOrEqual(16);
  });

  it("targets a marathon long run around 30-32 km when it fits in three hours", () => {
    const plan = buildPlan(raceDateInDays(180), 10800, SESSIONS, 42.2, 0);
    expect(plan.longRunPeakKm).toBe(32);
    expect(Math.max(...longKms(plan))).toBeGreaterThanOrEqual(28);
  });

  // Time on feet, not distance: a slower runner's 32 km would be four hours.
  it.each([14400, 16200, 19800])("caps a %is marathon's long run at three hours of running", (goal) => {
    const plan = buildPlan(raceDateInDays(180), goal, SESSIONS, 42.2, 0);
    for (const s of plan.weeks.flatMap(w => w.sessions).filter(s => s.type === "LONG"))
      expect((s.km as number) * (s.pace as number)).toBeLessThanOrEqual(LONG_RUN_MAX_SEC + 60);
  });

  it("peaks a slower goal no longer than a faster one", () => {
    const peak = (goal: number) => buildPlan(raceDateInDays(180), goal, SESSIONS, 42.2, 0).longRunPeakKm;
    expect(peak(16200)).toBeLessThan(peak(14400));
    expect(peak(14400)).toBeLessThan(peak(10800));
  });

  it("clamps ultra long runs to a sane ceiling (no 150 km long run)", () => {
    const plan = buildPlan(raceDateInDays(200), 108000, SESSIONS, 171, 10000);
    expect(plan.longRunPeakKm).toBeLessThanOrEqual(36);
    expect(Math.max(...longKms(plan))).toBeLessThanOrEqual(36);
  });

  // ── Phase 1: fitness-aware start ───────────────────────────────────────────
  it("does not regress a fit athlete's first long run to 4.5 km", () => {
    const recentRuns = [{date: raceDateInDays(-7), km: 12, type: "LONG"}];
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {recentRuns});
    // 0.8 * 12 = 9.6 km floor — well above the old 4.5 km BASE start.
    expect(firstLong(plan)).toBeGreaterThanOrEqual(9);
  });

  it("never inflates the start above the race-scaled peak (big runs, short race)", () => {
    const recentRuns = [{date: raceDateInDays(-5), km: 18, type: "LONG"}];
    const plan = buildPlan(raceDateInDays(120), 2700, SESSIONS, 10, 0, {recentRuns});
    expect(firstLong(plan)).toBeLessThanOrEqual(plan.longRunPeakKm);
  });

  // A 40 km bike ride is not a 40 km long run; letting it set the floor would
  // open the plan on a long run the runner has never done on foot.
  it("ignores cross-training distance for the fitness floor", () => {
    const recentRuns = [{date: raceDateInDays(-7), km: 40, type: "OTHER"}];
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {recentRuns});
    expect(firstLong(plan)).toBeLessThanOrEqual(6);
  });

  it("ignores runs older than the recent window for the fitness floor", () => {
    const recentRuns = [{date: raceDateInDays(-90), km: 18, type: "LONG"}];
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {recentRuns});
    expect(firstLong(plan)).toBeLessThanOrEqual(6);
  });

  // ── Phase 2: secondary-race overlay ────────────────────────────────────────
  const raceSessions = (plan: TestPlan) => plan.weeks.flatMap(w => w.sessions).filter(s => s.type === "RACE");

  it("inserts a secondary race as a RACE session without adding weeks", () => {
    const base = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200);
    const races = [{editionId: "tuneup-10k", date: raceDateInDays(60), distanceKm: 10, elevation: 90}];
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {races});
    expect(plan.weeks.length).toBe(base.weeks.length); // no extra weeks / renumber
    const sec = raceSessions(plan).find(s => s.editionId === "tuneup-10k");
    expect(sec).toBeTruthy();
    expect(sec!.date).toBe(raceDateInDays(60));
    expect(sec!.km).toBe(10);
    expect(sec!.id).toBe("race-tuneup-10k");
    expect(Number(sec!.pace)).toBeLessThan(Number(plan.weeks.at(-1)!.sessions[0]!.pace)); // 10k faster than 20k pace
  });

  it("stamps the main race session with mainEditionId", () => {
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {mainEditionId: "main-ed"});
    const main = plan.weeks.at(-1)!.sessions[0]!;
    expect(main.id).toBe("race");
    expect(main.editionId).toBe("main-ed");
  });

  it("leaves the main race editionId null for a hand-entered target", () => {
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200);
    expect(plan.weeks.at(-1)!.sessions[0]!.editionId).toBe(null);
  });

  it("does not insert a race too close to the main race (taper guard)", () => {
    const races = [{editionId: "too-late", date: raceDateInDays(137), distanceKm: 10}];
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {races});
    expect(raceSessions(plan).some(s => s.editionId === "too-late")).toBe(false);
  });

  it("does not insert a race outside the plan window", () => {
    const races = [
      {editionId: "after", date: raceDateInDays(160), distanceKm: 10},
      {editionId: "before", date: raceDateInDays(-10), distanceKm: 10},
    ];
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {races});
    expect(raceSessions(plan).some(s => s.editionId === "after" || s.editionId === "before")).toBe(false);
  });

  it("dedupes to one race per date", () => {
    const races = [
      {editionId: "a", date: raceDateInDays(60), distanceKm: 10},
      {editionId: "b", date: raceDateInDays(60), distanceKm: 12},
    ];
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {races});
    const onDate = raceSessions(plan).filter(s => s.date === raceDateInDays(60));
    expect(onDate).toHaveLength(1);
  });

  it("replaces a same-day training session rather than duplicating it", () => {
    // Drop the race on the exact date of an existing mid-plan session so the
    // collision (replace) branch always fires — not left to calendar luck.
    const base = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200);
    const victimWeek = base.weeks[5];
    const victim = victimWeek!.sessions[0]!;
    const races = [{editionId: "collide", date: victim.date, distanceKm: 10}];
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {races});
    const wk = plan.weeks.find(w => w.weekNumber === victimWeek!.weekNumber)!;
    const onDate = wk.sessions.filter(s => s.date === victim.date);
    expect(onDate).toHaveLength(1);                              // replaced, not duplicated
    expect(onDate[0]!.type).toBe("RACE");                         // the race took the slot
    expect(wk.sessions.length).toBe(victimWeek!.sessions.length); // same count → replaced
  });

  it("eases the week around a substantial secondary race (mini-taper)", () => {
    const races = [{editionId: "half-tuneup", date: raceDateInDays(60), distanceKm: 10}]; // 10 of 20 km
    const plan = buildPlan(raceDateInDays(140), 6340, SESSIONS, 20, 200, {races});
    const wk = plan.weeks.find(w => w.sessions.some(s => s.editionId === "half-tuneup"));
    const nonRace = wk!.sessions.filter(s => s.type !== "RACE");
    expect(nonRace.every(s => s.type === "EASY")).toBe(true);
  });

  it("just drops in a small secondary race without easing the week", () => {
    const races = [{editionId: "parkrun", date: raceDateInDays(60), distanceKm: 5}]; // 5 of 42 km
    const plan = buildPlan(raceDateInDays(160), 14400, SESSIONS, 42.2, 0, {races});
    const wk = plan.weeks.find(w => w.sessions.some(s => s.editionId === "parkrun"));
    const nonRace = wk!.sessions.filter(s => s.type !== "RACE");
    // No mini-taper: the week's other session keeps its normal prescription.
    expect(nonRace.some(s => s.desc !== "Easy run — keep it light around your race")).toBe(true);
  });

  // A week's phase label is a promise about its sessions. Short plans used to
  // label their easy base weeks PEAK (the peak window was the last 7 pre-taper
  // weeks, which on a 8-week plan started at week 2) and, with the base block
  // fixed at 4 weeks, never got to a tempo at all.
  describe("phase labels match what the week actually prescribes", () => {
    const QUALITY = ["TEMPO", "INTERVALS"];
    const horizons = [4, 5, 6, 7, 8, 9, 10, 11, 12, 16, 20];

    it.each(horizons)("%i-week horizon: no easy-only PEAK or BUILD week", weeks => {
      const plan = buildPlan(raceDateInDays(weeks * 7 + 8), 7200, SESSIONS, 20, 0);
      const training = plan.weeks.filter(w => w.phase !== "RACE");
      expect(training.length).toBeGreaterThan(0);
      training.forEach(w => {
        const hasQuality = w.sessions.some(s => QUALITY.includes(s.type));
        if (w.phase === "PEAK" || w.phase === "BUILD") expect(hasQuality).toBe(true);
        else expect(hasQuality).toBe(false); // BASE and TAPER stay easy
      });
    });

    it.each(horizons)("%i-week horizon: phases run BASE → BUILD → PEAK → TAPER", weeks => {
      const plan = buildPlan(raceDateInDays(weeks * 7 + 8), 7200, SESSIONS, 20, 0);
      const order = ["BASE", "BUILD", "PEAK", "TAPER", "RACE"];
      const seen = plan.weeks.map(w => order.indexOf(w.phase));
      expect(seen.every(i => i >= 0)).toBe(true);
      expect(seen).toEqual([...seen].sort((a, b) => a - b));
      expect(plan.weeks[0]!.phase).toBe("BASE"); // every plan starts in base
    });

    // Base-phase easy days used an absolute constant, so a runner already
    // running 8-9 km easy on a 45-minute budget they configured themselves was
    // prescribed 2.5 km jogs and read the whole plan as useless.
    describe("base-phase easy days follow demonstrated fitness", () => {
      const easyKms = (plan: ReturnType<typeof buildPlan>) =>
        plan.weeks.filter(w => w.phase === "BASE")
          .flatMap(w => w.sessions.filter(s => s.type === "EASY").map(s => s.km));
      // Two 45-minute quality days plus a 75-minute long day.
      const DAYS = [{dayOffset: 1, minutes: 45}, {dayOffset: 3, minutes: 45}, {dayOffset: 6, minutes: 75}];
      const habit = (kms: number[]) => kms.map((km, i) => {
        const d = new Date(); d.setDate(d.getDate() - (i + 1) * 3);
        return { date: ymd(d), km, type: "EASY" };
      });

      it("opens easy days near the runner's usual distance, not at 2.5 km", () => {
        const plan = buildPlan(raceDateInDays(90), 6300, DAYS, 20, 0,
          { recentRuns: habit([9.3, 8.8, 7.8, 7.1, 9.2, 4.9]) as never });
        for (const km of easyKms(plan)) expect(km).toBeGreaterThan(5);
      });

      // The floor is the MEDIAN, not the max: one outlier Sunday effort is not
      // what the runner does on a Tuesday. A max-based floor would open this
      // runner's easy days at ~5 km off a single 25 km run.
      it("is not swayed by one long outlier", () => {
        const plan = buildPlan(raceDateInDays(90), 6300, DAYS, 20, 0,
          { recentRuns: habit([2, 2.2, 2.1, 2.3, 25]) as never });
        for (const km of easyKms(plan)) expect(km).toBeLessThanOrEqual(3.5);
      });

      it("ignores cross-training, which carries no running distance", () => {
        const plan = buildPlan(raceDateInDays(90), 6300, DAYS, 20, 0,
          { recentRuns: habit([40, 38, 42, 39]).map(r => ({ ...r, type: "OTHER" })) as never });
        for (const km of easyKms(plan)) expect(km).toBeLessThanOrEqual(3.5);
      });

      it("takes the median of an even sample, not either neighbour", () => {
        // Middle pair 6 and 8 -> median 7 -> x0.8 = 5.6. Taking either
        // neighbour instead would give 4.8 or 6.4.
        const plan = buildPlan(raceDateInDays(90), 6300, DAYS, 20, 0,
          { recentRuns: habit([5, 6, 8, 9]) as never });
        expect(easyKms(plan)[0]).toBeCloseTo(5.6, 1);
      });

      it("leaves a runner with no history on the gentle opening", () => {
        const plan = buildPlan(raceDateInDays(90), 6300, DAYS, 20, 0);
        for (const km of easyKms(plan)) expect(km).toBeLessThanOrEqual(3.5);
      });

      it("ignores a sample too small to be a habit", () => {
        const plan = buildPlan(raceDateInDays(90), 6300, DAYS, 20, 0,
          { recentRuns: habit([14, 12]) as never });
        for (const km of easyKms(plan)) expect(km).toBeLessThanOrEqual(3.5);
      });

      // Every style, every week: a floor from the block's STARTING long run outlives a cutback week (runwalk sheds 30% every
      // third), letting a WALK day overtake the long run. Both sides: with history, and with NONE (the absolute opening line's population).
      it.each([
        ["with a logged habit", habit([9.3, 8.8, 7.8, 7.1, 9.2, 4.9])],
        ["with no history at all", []],
      ])("never lets an easy day reach the week's long run, in any style (%s)", (_label, runs) => {
        for (const style of ["balanced", "polarized", "runwalk", "lowfreq", "hansons"] as const) {
          const plan = buildPlan(raceDateInDays(120), 6300, DAYS, 20, 0,
            { style, recentRuns: runs as never });
          for (const w of plan.weeks) {
            const long = w.sessions.find(s => s.type === "LONG");
            if (!long) continue;
            for (const s of w.sessions.filter(s => s.type !== "LONG" && s.type !== "RACE"))
              expect(`${style} w${w.weekNumber} ${s.type} ${s.km} vs long ${long.km}`)
                .toBe(s.km < long.km ? `${style} w${w.weekNumber} ${s.type} ${s.km} vs long ${long.km}` : "inverted");
          }
        }
      });

      it("keeps each style's week-over-week progression above the floor", () => {
        // A flat floor must raise the line's start, not flatten the line: the
        // budget is the only thing allowed to cap the climb.
        const plan = buildPlan(raceDateInDays(120), 6300,
          [{dayOffset: 1, minutes: 90}, {dayOffset: 3, minutes: 90}, {dayOffset: 6, minutes: 120}], 20, 0,
          { recentRuns: habit([9.3, 8.8, 7.8, 7.1, 9.2, 4.9]) as never });
        const base = plan.weeks.filter(w => w.phase === "BASE");
        const first = base[0]!.sessions.find(s => s.type === "EASY")!.km;
        const last = base[base.length - 1]!.sessions.find(s => s.type === "EASY")!.km;
        expect(last).toBeGreaterThan(first);
      });
    });

    // A rebuild re-anchors week 1 on the next Monday, so without a fitness
    // signal for the phase block a runner who adds a race mid-training was sent
    // back through a base block they had just run.
    describe("recent consistency shortens the base block", () => {
      // n weeks of `perWeek` runs ending yesterday.
      const history = (weeks: number, perWeek: number) =>
        Array.from({ length: weeks }, (_, wk) =>
          Array.from({ length: perWeek }, (_, i) => ({
            date: raceDateInDays(-(wk * 7 + i + 1)), km: 8, type: "EASY",
          }))).flat();
      const baseWeeks = (plan: TestPlan) => plan.weeks.filter(w => w.phase === "BASE").length;
      const build = (recentRuns: { date: string; km: number; type: string }[]) =>
        buildPlan(raceDateInDays(120), 7200, SESSIONS, 20, 0, { recentRuns });

      it("keeps the full base block for a runner with no history", () => {
        expect(baseWeeks(build([]))).toBe(4);
      });

      it("credits 2 weeks after 3+ consistent weeks, 1 after 2", () => {
        expect(baseWeeks(build(history(4, 3)))).toBe(2);
        expect(baseWeeks(build(history(3, 2)))).toBe(2);
        expect(baseWeeks(build(history(2, 2)))).toBe(3);
      });

      it("credits nothing for one weekly run, a single week, or a lay-off", () => {
        expect(baseWeeks(build(history(4, 1)))).toBe(4); // once a week isn't a block
        expect(baseWeeks(build(history(1, 4)))).toBe(4); // one keen week isn't either
        const old = history(4, 3).map(r => ({ ...r, date: raceDateInDays(-90) }));
        expect(baseWeeks(build(old))).toBe(4);
      });

      it("does not credit runs squeezed into a single day", () => {
        // Three runs a week, all on the same day of that week: a keen day, not
        // a week of training — and a double or a missed import shouldn't buy one.
        const sameDay = history(4, 3).map((r, i) =>
          ({ ...r, date: raceDateInDays(-(Math.floor(i / 3) * 7 + 1)) }));
        expect(baseWeeks(build(sameDay))).toBe(4);
      });

      it("does not credit a week of token jogs", () => {
        // Two 2 km runs a week is consistency without a base — the runner this
        // on-ramp exists for. 8 x 8 km weeks earn it; 8 x 2 km weeks don't.
        expect(baseWeeks(build(history(4, 3).map(r => ({ ...r, km: 2 }))))).toBe(4);
        expect(baseWeeks(build(history(4, 3)))).toBe(2);
      });

      it("does not credit cross-training", () => {
        expect(baseWeeks(build(history(4, 3).map(r => ({ ...r, type: "OTHER" }))))).toBe(4);
      });

      it("puts a mid-block rebuild straight back into real work", () => {
        // Race 9 weeks out, 4 consistent weeks behind: quality by week 3, not 5.
        const plan = buildPlan(raceDateInDays(65), 7200, SESSIONS, 20, 0,
          { recentRuns: history(4, 3) });
        const firstQuality = plan.weeks.findIndex(w =>
          w.sessions.some(s => s.type === "TEMPO" || s.type === "INTERVALS"));
        expect(firstQuality).toBeGreaterThanOrEqual(0);
        expect(firstQuality).toBeLessThanOrEqual(1);
        expect(plan.weeks[firstQuality]!.phase).not.toBe("BASE");
      });
    });

    it("gives even the shortest real horizon a quality week", () => {
      // 8 weeks out with 3 sessions/week: base, then tempo/intervals, then taper.
      const plan = buildPlan(raceDateInDays(64), 7200, SESSIONS, 20, 0);
      const quality = plan.weeks.filter(w => w.sessions.some(s => QUALITY.includes(s.type)));
      expect(quality.length).toBeGreaterThan(0);
    });
  });
});

// The Run/Walk ratio ceiling: the whole point of the setting is that no week
// asks for a longer run interval than the runner said they can hold, and that
// the plan still ramps up to it rather than sitting flat at the gentlest step.
describe("buildPlan · run/walk ratio ceiling", () => {
  const ratios = (plan: ReturnType<typeof buildPlan>) => plan.weeks
    .flatMap(w => w.sessions)
    .map(s => s.sd as { kind?: string; runSec?: number; walkSec?: number } | undefined)
    .filter(sd => sd?.kind === "runwalk")
    .map(sd => ({ runSec: sd!.runSec!, walkSec: sd!.walkSec! }));

  it("never prescribes a run interval past the configured ceiling, and reaches it", () => {
    const plan = buildPlan(raceDateInDays(84), 3600, SESSIONS, 10, 0,
      { style: "runwalk", runWalk: { runWalkRunSec: 90, runWalkWalkSec: 45 } });
    const rs = ratios(plan);
    expect(rs.length).toBeGreaterThan(0);
    expect(Math.max(...rs.map(r => r.runSec))).toBe(90);
    expect(rs.every(r => r.walkSec === 45)).toBe(true);
    // Ramped, not flat: the opening week is gentler than the ceiling.
    expect(rs[0]!.runSec).toBeLessThan(90);
  });

  it("writes the ratio into the sentence the coach model reads", () => {
    const plan = buildPlan(raceDateInDays(84), 3600, SESSIONS, 10, 0,
      { style: "runwalk", runWalk: { runWalkRunSec: 90, runWalkWalkSec: 45 } });
    const descs = plan.weeks.flatMap(w => w.sessions)
      .filter(s => (s.sd as { kind?: string } | undefined)?.kind === "runwalk")
      .map(s => s.desc);
    expect(descs.some(d => d.includes("run 1 min 30 s / walk 45 s"))).toBe(true);
    expect(descs.some(d => /run [23] min/.test(d))).toBe(false);
  });

  it("falls back to the 3 min / 1 min ceiling when nothing is configured", () => {
    const plan = buildPlan(raceDateInDays(84), 3600, SESSIONS, 10, 0, { style: "runwalk" });
    const rs = ratios(plan);
    expect(Math.max(...rs.map(r => r.runSec))).toBe(180);
    expect(rs.every(r => r.walkSec === 60)).toBe(true);
  });
});

// Frozen-clock snapshots of the default ("balanced") output, committed before the multi-style refactor: a diff here means the
// default plan changed for existing users. Sanctioned changes: additive `style` and `sd` fields (`desc` stays the canonical
// fallback), and budget-derived interval reps (desc and km agree).
describe("buildPlan balanced output freeze", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-08T10:00:00")); // a Wednesday
  });
  afterEach(() => vi.useRealTimers());

  it("half marathon, 3 days, fit, secondary race — stable output", () => {
    const plan = buildPlan(
      "2026-10-18", 6340,
      [{dayOffset: 1, minutes: 40}, {dayOffset: 3, minutes: 45}, {dayOffset: 6, minutes: 90}],
      21.1, 150,
      {
        recentRuns: [{date: "2026-06-20", km: 14}],
        races: [{editionId: "tuneup-10k", date: "2026-08-30", distanceKm: 10, elevation: 50}],
        mainEditionId: "main-half",
      },
    );
    expect(plan).toMatchSnapshot();
  });

  it("marathon, default 2 days, from scratch — stable output", () => {
    const plan = buildPlan("2026-12-06", 14400, undefined, 42.2, 0);
    expect(plan).toMatchSnapshot();
  });
});

// A day can hold both a run and a cross-training session. Auto-tick must never
// cross the two: a bike session ticking off the easy run (or vice versa) marks
// work as done that wasn't. See docs/indoor-sessions.md.
describe("findOpenPlanSession", () => {
  const plan = {
    weeks: [{
      weekNumber: 3,
      sessions: [
        { id: "s-easy",  date: "2026-08-12", type: "EASY" },
        { id: "s-cross", date: "2026-08-12", type: "OTHER" },
        { id: "s-done",  date: "2026-08-13", type: "EASY", done: true },
        { id: "s-race",  date: "2026-08-14", type: "RACE" },
      ],
    }],
  };

  it("matches either kind when unfiltered", () => {
    expect(findOpenPlanSession(plan, "2026-08-12")).toEqual({ wNum: 3, sId: "s-easy" });
  });

  it("keeps a run off the cross-training session and vice versa", () => {
    expect(findOpenPlanSession(plan, "2026-08-12", { crossTraining: false })).toEqual({ wNum: 3, sId: "s-easy" });
    expect(findOpenPlanSession(plan, "2026-08-12", { crossTraining: true })).toEqual({ wNum: 3, sId: "s-cross" });
  });

  it("returns null rather than the wrong session when the day has only the other kind", () => {
    const runOnlyDay = { weeks: [{ weekNumber: 1, sessions: [{ id: "s1", date: "2026-08-12", type: "EASY" }] }] };
    expect(findOpenPlanSession(runOnlyDay, "2026-08-12", { crossTraining: true })).toBeNull();
  });

  it("still skips done, skipped and RACE sessions", () => {
    expect(findOpenPlanSession(plan, "2026-08-13")).toBeNull();
    expect(findOpenPlanSession(plan, "2026-08-14")).toBeNull();
    expect(findOpenPlanSession(plan, "2026-08-20")).toBeNull();
    expect(findOpenPlanSession(null, "2026-08-12")).toBeNull();
  });
});

// A session left `{done:false, runId:"r1"}` reads as untouched everywhere,
// while r1 stays claimed and so is offered to no session at all — not even this
// one (src/utils/sessionMatch.ts).
describe("carryProgress · a dropped `done` drops the run with it", () => {
  it("clears runId on a session whose done is dropped for being too far ahead", () => {
    const far = ymd(new Date(Date.now() + 30 * 86_400_000));
    const oldPlan = { weeks: [{ weekNumber: 1, startDate: "2026-01-05", sessions: [
      { id: "s1", date: far, type: "EASY", desc: "Easy", km: 8, pace: 360, done: true, runId: "r1" },
    ] }] } as unknown as Plan;
    const next = { weeks: [{ weekNumber: 1, startDate: "2026-01-05", sessions: [
      { id: "s1", date: far, type: "EASY", desc: "Easy", km: 8, pace: 360, done: false, runId: null },
    ] }] } as unknown as Plan;
    const out = carryProgress(oldPlan, next, "coach");
    expect(out.weeks[0]!.sessions[0]).toMatchObject({ done: false, runId: null });
  });

  it("keeps the run on a session whose done survives", () => {
    const soon = ymd(new Date());
    const oldPlan = { weeks: [{ weekNumber: 1, startDate: "2026-01-05", sessions: [
      { id: "s1", date: soon, type: "EASY", desc: "Easy", km: 8, pace: 360, done: true, runId: "r1" },
    ] }] } as unknown as Plan;
    const next = { weeks: [{ weekNumber: 1, startDate: "2026-01-05", sessions: [
      { id: "s1", date: soon, type: "EASY", desc: "Easy", km: 8, pace: 360, done: false, runId: null },
    ] }] } as unknown as Plan;
    const out = carryProgress(oldPlan, next, "coach");
    expect(out.weeks[0]!.sessions[0]).toMatchObject({ done: true, runId: "r1" });
  });
});

describe("planSessionPrefill", () => {
  it("carries distance and pace for a run", () => {
    expect(planSessionPrefill({ id: "s1", date: "2026-08-12", type: "EASY", km: 8, pace: 330 }, 3))
      .toEqual({ date: "2026-08-12", type: "EASY", km: 8, pace: 330,
        session: { id: "s1", date: "2026-08-12", type: "EASY", km: 8, pace: 330, wNum: 3 } });
  });

  // buildPlan gives cross-training a synthetic km purely to satisfy the coach
  // validator's km > 0 rule. Prefilling it would save a distance nobody covered
  // as real running km — the exact contamination km:0 exists to prevent.
  it("drops the synthetic distance for cross-training and prefills the duration", () => {
    const prefill = planSessionPrefill(
      { id: "s2", date: "2026-08-12", type: "OTHER", km: 6, pace: 400, sd: { kind: "cross", minutes: 40 } }, 3);
    expect(prefill).toEqual({ date: "2026-08-12", type: "OTHER", durationSec: 2400,
      session: { id: "s2", date: "2026-08-12", type: "OTHER", km: 6, pace: 400, sd: { kind: "cross", minutes: 40 }, wNum: 3 } });
    expect(prefill).not.toHaveProperty("km");
    expect(prefill).not.toHaveProperty("pace");
  });

  it("omits the duration when the session doesn't prescribe one", () => {
    expect(planSessionPrefill({ id: "s3", date: "2026-08-12", type: "OTHER", km: 6 }, 3))
      .toEqual({ date: "2026-08-12", type: "OTHER",
        session: { id: "s3", date: "2026-08-12", type: "OTHER", km: 6, wNum: 3 } });
  });

  // A coach-scheduled bike/swim day: the log form opens on the right activity.
  it("carries a coach cross-training day's activity, a swim as other", () => {
    const sd = (activity: "bike" | "swim") => ({ kind: "crossActivity" as const, activity, minutes: 45 });
    expect(planSessionPrefill({ id: "s4", date: "2026-08-12", type: "OTHER", km: 7, sd: sd("bike") }, 3))
      .toMatchObject({ durationSec: 2700, activity: "bike" });
    expect(planSessionPrefill({ id: "s5", date: "2026-08-12", type: "OTHER", km: 7, sd: sd("swim") }, 3))
      .toMatchObject({ durationSec: 2700, activity: "other" });
  });
});

describe("cross-training session helpers", () => {
  const cross = (activity: "bike" | "swim" | "rower") =>
    ({ type: "OTHER", km: 7, pace: null, sd: { kind: "crossActivity" as const, activity, minutes: 45 } });

  it("only a swim has no recorder", () => {
    expect(canRecordSession(cross("bike"))).toBe(true);
    expect(canRecordSession(cross("swim"))).toBe(false);
    expect(canRecordSession({ type: "EASY" })).toBe(true);
    expect(sessionRecorderActivity(cross("rower"))).toBe("rower");
    expect(sessionRecorderActivity(cross("swim"))).toBeUndefined();
    expect(sessionRecorderActivity({ type: "OTHER", sd: { kind: "cross", minutes: 30 } })).toBeUndefined();
  });

  it("a cross-training day reads as minutes, a run as distance and pace", () => {
    expect(sessionMeta(cross("bike"))).toBe("45min");
    expect(sessionMeta({ type: "OTHER", km: 6, pace: 400, sd: { kind: "cross", minutes: 40 } })).toBe("40min");
    expect(sessionMeta({ type: "EASY", km: 8, pace: 330 })).toBe("8 km · ~44 min · 5:30/km");
  });
});

// ── carryProgress ───────────────────────────────────────────────────────────
// Session ids (w{n}d{dOff}) name a grid slot, not a day: matching on them across a rebuild transplanted done/skipped onto
// the wrong days. Rebuilds anchor on calendar date; only the coach, whose proposal derives from the live plan, matches by id.
describe("carryProgress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-14T10:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  type Sess = { id: string; date: string; type?: string; done?: boolean; skipped?: boolean; runId?: string | null };
  const mk = (sessions: Sess[]): Plan => ({
    weeks: [{
      weekNumber: 1, ...(sessions[0] && { startDate: sessions[0].date }), phase: "BASE",
      sessions: sessions.map(s => ({ type: "EASY", desc: "", km: 5, pace: 330, done: false, runId: null, ...s })),
    }],
  });
  const flags = (p: Plan) => p.weeks.flatMap(w => w.sessions)
    .map(s => ({ id: s.id, date: s.date, done: !!s.done, skipped: !!s.skipped }));

  it("keeps progress when a rebuild leaves the dates alone", () => {
    const old = mk([
      { id: "w1d2", date: "2026-08-04", done: true, runId: "r1" },
      { id: "w1d4", date: "2026-08-06", skipped: true },
    ]);
    const built = mk([{ id: "w1d2", date: "2026-08-04" }, { id: "w1d4", date: "2026-08-06" }]);
    expect(flags(carryProgress(old, built, "rebuild"))).toEqual([
      { id: "w1d2", date: "2026-08-04", done: true, skipped: false },
      { id: "w1d4", date: "2026-08-06", done: false, skipped: true },
    ]);
    expect(carryProgress(old, built, "rebuild")!.weeks[0]!.sessions[0]!.runId).toBe("r1");
  });

  // The reported bug: same slot ids, dates shifted four weeks by a new race
  // date. Nothing may carry — those future days were never trained.
  it("does not smear progress onto new dates when the plan start shifts", () => {
    const old = mk([
      { id: "w2d2", date: "2026-07-29", done: true },
      { id: "w2d4", date: "2026-07-31", skipped: true },
      { id: "w2d6", date: "2026-08-01", skipped: true },
    ]);
    const built = mk([
      { id: "w2d2", date: "2026-08-26" },
      { id: "w2d4", date: "2026-08-28" },
      { id: "w2d6", date: "2026-08-30" },
    ]);
    // The rebuilt weeks carry nothing. (The old week itself is kept below them
    // as history — see "keeps the weeks the rebuild cannot reach".)
    expect(flags(carryProgress(old, built, "rebuild")).filter(s => s.date >= "2026-08-26")).toEqual([
      { id: "w2d2", date: "2026-08-26", done: false, skipped: false },
      { id: "w2d4", date: "2026-08-28", done: false, skipped: false },
      { id: "w2d6", date: "2026-08-30", done: false, skipped: false },
    ]);
  });

  // Self-heal: a plan already corrupted by the old slot-id carry holds `done`
  // on future dates. Re-stamping it must not launder that forward.
  it("drops a done flag landing on a future date", () => {
    const old = mk([{ id: "w2d2", date: "2026-09-02", done: true }]);
    const built = mk([{ id: "w2d2", date: "2026-09-02" }]);
    expect(flags(carryProgress(old, built, "rebuild"))).toEqual([
      { id: "w2d2", date: "2026-09-02", done: false, skipped: false },
    ]);
  });

  it("hands a same-day flag to the matching kind, not the other one", () => {
    const old = mk([
      { id: "w1d2", date: "2026-08-04", type: "OTHER", skipped: true },
      { id: "w1d3", date: "2026-08-04", type: "EASY", done: true },
    ]);
    const built = mk([
      { id: "w1d2", date: "2026-08-04", type: "EASY" },
      { id: "w1d3", date: "2026-08-04", type: "OTHER" },
    ]);
    expect(flags(carryProgress(old, built, "rebuild"))).toEqual([
      { id: "w1d2", date: "2026-08-04", done: true, skipped: false },
      { id: "w1d3", date: "2026-08-04", done: false, skipped: true },
    ]);
  });

  // Race ids are real identity, so they follow the race even if its date moved.
  it("matches races by id across a date change", () => {
    const old = mk([{ id: "race-abc", date: "2026-10-11", type: "RACE", done: true }]);
    const built = mk([{ id: "race-abc", date: "2026-10-18", type: "RACE" }]);
    const out = carryProgress(old, built, "rebuild")!.weeks[0]!.sessions[0];
    expect(out!.date).toBe("2026-10-18");
    expect(out!.done).toBe(false); // future race, not yet run
  });

  it("carries a skipped race by id", () => {
    const old = mk([{ id: "race-abc", date: "2026-10-11", type: "RACE", skipped: true }]);
    const built = mk([{ id: "race-abc", date: "2026-10-18", type: "RACE" }]);
    expect(carryProgress(old, built, "rebuild")!.weeks[0]!.sessions[0]!.skipped).toBe(true);
  });

  describe("coach mode", () => {
    it("keeps flags on a session the coach shifted to another date", () => {
      const old = mk([{ id: "w1d2", date: "2026-08-04", skipped: true }]);
      const proposal = mk([{ id: "w1d2", date: "2026-08-05" }]);
      expect(carryProgress(old, proposal, "coach")!.weeks[0]!.sessions[0]!.skipped).toBe(true);
    });

    // cancel_session marks skipped on the PROPOSAL; the re-stamp must not
    // overwrite it with the live plan's un-skipped state.
    it("unions skipped so cancel_session survives the re-stamp", () => {
      const old = mk([{ id: "w1d2", date: "2026-08-04", skipped: false }]);
      const proposal = mk([{ id: "w1d2", date: "2026-08-04", skipped: true }]);
      expect(carryProgress(old, proposal, "coach")!.weeks[0]!.sessions[0]!.skipped).toBe(true);
    });

    it("keeps a session the user skipped while the chat was open", () => {
      const old = mk([{ id: "w1d2", date: "2026-08-04", skipped: true }]);
      const proposal = mk([{ id: "w1d2", date: "2026-08-04", skipped: false }]);
      expect(carryProgress(old, proposal, "coach")!.weeks[0]!.sessions[0]!.skipped).toBe(true);
    });

    // The coach can't edit a done session, so a far-future done only exists in
    // an already-corrupt plan. Heal it here too, or a runner who edits through
    // the coach but never rebuilds keeps it forever.
    it("drops a far-future done flag as a rebuild does", () => {
      const old = mk([{ id: "w1d2", date: "2026-12-25", done: true }]);
      const proposal = mk([{ id: "w1d2", date: "2026-12-25" }]);
      expect(carryProgress(old, proposal, "coach")!.weeks[0]!.sessions[0]!.done).toBe(false);
    });
  });

  // A race buildPlan's overlay drops onto a day REPLACES that day's training
  // session, and pre-skipping the session you're racing instead is normal. The
  // race must not inherit its flags and render as cancelled the moment it's
  // added.
  it("does not let a newly added race claim the displaced session's flags", () => {
    const old = mk([{ id: "w5d3", date: "2026-09-06", type: "EASY", skipped: true }]);
    const built = mk([{ id: "race-ed1", date: "2026-09-06", type: "RACE" }]);
    expect(flags(carryProgress(old, built, "rebuild"))).toEqual([
      { id: "race-ed1", date: "2026-09-06", done: false, skipped: false },
    ]);
  });

  // Guards the splice: a `find`/`filter` refactor would hand one old flag to
  // every same-day session instead of exactly one.
  it("lets only one session claim a given old flag", () => {
    const old = mk([{ id: "w1d2", date: "2026-08-04", type: "EASY", skipped: true }]);
    const built = mk([
      { id: "w1d2", date: "2026-08-04", type: "EASY" },
      { id: "w1d3", date: "2026-08-04", type: "EASY" },
    ]);
    const out = flags(carryProgress(old, built, "rebuild"));
    expect(out.filter(s => s.skipped)).toHaveLength(1);
  });

  it("does not leak claimed candidates between calls", () => {
    const old = mk([{ id: "w1d2", date: "2026-08-04", skipped: true }]);
    const built = mk([{ id: "w1d2", date: "2026-08-04" }]);
    expect(carryProgress(old, built, "rebuild")!.weeks[0]!.sessions[0]!.skipped).toBe(true);
    expect(carryProgress(old, built, "rebuild")!.weeks[0]!.sessions[0]!.skipped).toBe(true);
  });

  // Ticking Saturday's long run off on Thursday is a supported gesture — the
  // guard is aimed at the weeks-out smear, not at a few days' grace.
  it("keeps a done flag ticked a few days early", () => {
    const old = mk([{ id: "w1d2", date: "2026-08-17", done: true }]);
    const built = mk([{ id: "w1d2", date: "2026-08-17" }]);
    expect(carryProgress(old, built, "rebuild")!.weeks[0]!.sessions[0]!.done).toBe(true);
  });

  it("returns the new plan untouched when there is no old plan", () => {
    const built = mk([{ id: "w1d2", date: "2026-08-04" }]);
    expect(carryProgress(null, built, "rebuild")).toBe(built);
  });

  // Hand-built fixtures can pair an old and a new plan on the same dates, which
  // a real rebuild cannot: buildPlan anchors week 1 on the NEXT MONDAY, so the
  // new plan holds no date that has already passed. Feeding it two genuine
  // buildPlan outputs is the only way to see what a rebuild actually does.
  describe("against real buildPlan output", () => {
    const S = [{ dayOffset: 2, minutes: 45 }, { dayOffset: 6, minutes: 90 }];

    it("never revives an elapsed session onto a future date", () => {
      vi.setSystemTime(new Date("2026-06-03T10:00:00"));
      const before = buildPlan("2026-10-11", 14400, S, 20, 0) as unknown as Plan;
      let n = 0;
      before.weeks.forEach(w => w.sessions.forEach(s => { if (n < 6) { s.done = true; n++; } }));
      const doneDates = before.weeks.flatMap(w => w.sessions).filter(s => s.done).map(s => s.date);

      vi.setSystemTime(new Date("2026-06-26T10:00:00"));
      const rebuilt = buildPlan("2026-10-11", 14100, S, 20, 0) as unknown as Plan;
      const merged = carryProgress(before, rebuilt, "rebuild");
      const carried = merged.weeks.flatMap(w => w.sessions).filter(s => s.done);

      // Under the old id matching all six ticks landed on July sessions the
      // runner had never seen. Every done flag must still sit on a day that
      // actually happened — none may appear in the newly built weeks.
      const newStart = rebuilt.weeks[0]!.startDate!;
      expect(doneDates.every(d => d < newStart)).toBe(true);
      expect(carried.every(s => s.date < newStart)).toBe(true);
    });

    it("carries nothing spurious when the plan is rebuilt the same day", () => {
      vi.setSystemTime(new Date("2026-06-03T10:00:00"));
      const before = buildPlan("2026-10-11", 14400, S, 20, 0) as unknown as Plan;
      const rebuilt = buildPlan("2026-10-11", 14100, S, 20, 0) as unknown as Plan;
      const merged = carryProgress(before, rebuilt, "rebuild");
      expect(merged.weeks.flatMap(w => w.sessions).filter(s => s.done || s.skipped)).toHaveLength(0);
    });
  });

  // ── retained history ──────────────────────────────────────────────────────
  // buildPlan anchors week 1 on the next Monday, so a rebuilt plan holds no elapsed date and completed sessions vanished;
  // prepending the weeks the rebuild cannot reach restores them.
  describe("keeps the weeks the rebuild cannot reach", () => {
    const S = [{ dayOffset: 2, minutes: 45 }, { dayOffset: 6, minutes: 90 }];
    const sessionsOf = (p: Plan) => p.weeks.flatMap(w => w.sessions);
    const doneCount = (p: Plan) => sessionsOf(p).filter(s => s.done).length;

    // A plan started 3 weeks ago with every elapsed session ticked, then
    // rebuilt today — the availability/goal edit that used to wipe the record.
    const threeWeeksIn = () => {
      vi.setSystemTime(new Date("2026-06-03T10:00:00")); // Wed; plan starts Mon Jun 8
      const before = buildPlan("2026-10-11", 14400, S, 20, 0) as unknown as Plan;
      vi.setSystemTime(new Date("2026-06-24T10:00:00")); // Wed, 3 weeks later
      const today = "2026-06-24";
      before.weeks.forEach(w => w.sessions.forEach(s => { if (s.date < today) s.done = true; }));
      return before;
    };

    it("keeps the elapsed weeks and their done ticks, so the completed count survives", () => {
      const before = threeWeeksIn();
      const wasDone = doneCount(before);
      expect(wasDone).toBeGreaterThan(0);

      const rebuilt = buildPlan("2026-10-11", 14100, S, 20, 0) as unknown as Plan;
      const merged = carryProgress(before, rebuilt, "rebuild");

      // The promise the rebuild note makes: completed runs stay.
      expect(doneCount(merged)).toBe(wasDone);
      expect(merged.weeks.length).toBe(rebuilt.weeks.length + 3);
    });

    it("keeps the part-run current week, so no day is left uncovered", () => {
      const before = threeWeeksIn();
      const rebuilt = buildPlan("2026-10-11", 14100, S, 20, 0) as unknown as Plan;
      const merged = carryProgress(before, rebuilt, "rebuild");

      // Rebuilding on a Wednesday, the new plan starts the following Monday.
      // Without the current week the runner would have no sessions at all
      // between today and then.
      expect(rebuilt.weeks[0]!.startDate).toBe("2026-06-29");
      const thisWeek = merged.weeks.find(w => w.startDate === "2026-06-22");
      expect(thisWeek).toBeDefined();
      expect(sessionsOf(merged).some(s => s.date >= "2026-06-24" && s.date < "2026-06-29")).toBe(true);
    });

    it("joins the two halves into one contiguous, uniquely-keyed plan", () => {
      const before = threeWeeksIn();
      const rebuilt = buildPlan("2026-10-11", 14100, S, 20, 0) as unknown as Plan;
      const merged = carryProgress(before, rebuilt, "rebuild");

      // Week numbers run 1..n with no repeats or gaps, so "week n of m",
      // overdueByWeek's keys and the coach's week_number tools all line up.
      expect(merged.weeks.map(w => w.weekNumber)).toEqual(merged.weeks.map((_, i) => i + 1));
      // Weeks stay one Monday apart across the join.
      const starts = merged.weeks.map(w => w.startDate);
      expect(starts).toEqual([...starts].sort());
      for (let i = 1; i < starts.length; i++) {
        const gap = Math.round((new Date(starts[i] + "T00:00:00").getTime()
          - new Date(starts[i - 1] + "T00:00:00").getTime()) / 86400000);
        expect(gap).toBe(7);
      }
      // Retained history is re-keyed: buildPlan mints "w1d2" every time, and a
      // duplicate id is a validator error and a duplicate React key.
      const ids = sessionsOf(merged).map(s => s.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("overdue lookups still resolve against the merged week numbers", () => {
      const before = threeWeeksIn();
      // Leave the most recent week untouched so it reads as overdue.
      before.weeks.forEach(w => w.sessions.forEach(s => {
        if (s.date >= "2026-06-15") s.done = false;
      }));
      const rebuilt = buildPlan("2026-10-11", 14100, S, 20, 0) as unknown as Plan;
      const merged = carryProgress(before, rebuilt, "rebuild");

      const counts = overdueByWeek(merged, new Date("2026-06-24T10:00:00"));
      const numbers = merged.weeks.map(w => w.weekNumber);
      expect(Object.keys(counts).length).toBeGreaterThan(0);
      for (const key of Object.keys(counts)) expect(numbers).toContain(Number(key));
    });

    it("caps retained history over repeated rebuilds", () => {
      vi.setSystemTime(new Date("2026-01-07T10:00:00"));
      let plan = buildPlan("2026-12-13", 14400, S, 20, 0) as unknown as Plan;
      // Rebuild every three weeks for most of a year — the growth case a naive
      // "keep everything" would turn into an ever-fatter synced blob.
      for (let week = 3; week <= 39; week += 3) {
        const at = new Date("2026-01-07T10:00:00");
        at.setDate(at.getDate() + week * 7);
        vi.setSystemTime(at);
        const rebuilt = buildPlan("2026-12-13", 14400, S, 20, 0) as unknown as Plan;
        plan = carryProgress(plan, rebuilt, "rebuild");
        const newStart = rebuilt.weeks[0]!.startDate!;
        const history = plan.weeks.filter(w => (w.startDate || "") < newStart);
        expect(history.length).toBeLessThanOrEqual(8);
      }
      // And the ids never stack a second "past-" prefix on a re-carried week.
      expect(sessionsOf(plan).every(s => !s.id.startsWith("past-past-"))).toBe(true);
    });
  });
});

describe.each([
  ["monday anchor", "2026-09-14"],
  ["midweek anchor", "2026-09-16"],
])("buildPlan · self-reported level floors the easy days (%s)", (_label, anchor) => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(anchor + "T09:00:00")); });
  afterEach(() => { vi.useRealTimers(); });

  const raceIn = (days: number) => { const d = new Date(anchor + "T00:00:00"); d.setDate(d.getDate() + days); return ymd(d); };
  const DAYS = [{dayOffset: 1, minutes: 60}, {dayOffset: 2, minutes: 60}, {dayOffset: 4, minutes: 60}, {dayOffset: 6, minutes: 120}];
  const week1Easy = (opts: object, days = 35) => {
    const plan = buildPlan(raceIn(days), 6600, DAYS, 21.1, 150, opts);
    return plan.weeks[0]!.sessions.filter(s => s.type === "EASY").map(s => s.km as number);
  };
  const habit = (kms: number[]) => kms.map((km, i) => {
    const d = new Date(anchor + "T00:00:00"); d.setDate(d.getDate() - (i + 1) * 3);
    return { date: ymd(d), km, type: "EASY" };
  });

  it.each([["regular", 35], ["regular", 84], ["frequent", 35], ["frequent", 84]])(
    "%s level, no runs, race in %i days: week-1 easy days open well above 2.5 km", (level, days) => {
      const kms = week1Easy({ level }, days);
      expect(kms.length).toBeGreaterThan(0);
      for (const km of kms) expect(km).toBeGreaterThanOrEqual(5);
    });

  it("never exceeds the day's own time budget", () => {
    const plan = buildPlan(raceIn(84), 6600, [{dayOffset: 1, minutes: 20}, {dayOffset: 6, minutes: 90}], 21.1, 0, { level: "frequent" });
    const easy = plan.weeks[0]!.sessions.find(s => s.type === "EASY")!;
    expect(easy.km as number).toBeLessThanOrEqual(20 * 60 / 330 + 0.01);
  });

  it("logged runs win over the level", () => {
    const runs = habit([3, 3.2, 3.1, 3]);
    expect(week1Easy({ level: "frequent", recentRuns: runs as never }, 84))
      .toEqual(week1Easy({ recentRuns: runs as never }, 84));
  });

  // The whole plan, not only the easy days: a log of short runs is not "I run often".
  it("logged runs win over the level for the long run too", () => {
    const runs = habit([3, 3.2, 3.1, 3]);
    expect(buildPlan(raceIn(84), 6600, DAYS, 21.1, 150, { level: "frequent", recentRuns: runs as never }))
      .toEqual(buildPlan(raceIn(84), 6600, DAYS, 21.1, 150, { recentRuns: runs as never }));
  });

  it("the level still stands in until there are three logged runs", () => {
    const runs = habit([3, 3.2]);
    const longOf = (opts: object) => buildPlan(raceIn(84), 6600, DAYS, 21.1, 150, opts).weeks[0]!.sessions.find(s => s.type === "LONG")!.km as number;
    expect(longOf({ level: "frequent", recentRuns: runs })).toBeGreaterThan(longOf({ recentRuns: runs }));
  });

  it.each([[undefined], [null], ["none"], ["bogus"]])("level %s leaves the plan unchanged", (level) => {
    expect(buildPlan(raceIn(84), 6600, DAYS, 21.1, 150, { level: level as never }))
      .toEqual(buildPlan(raceIn(84), 6600, DAYS, 21.1, 150));
  });
});

// Recovery after the race (opts.recovery / opts.afterRace). The clock is pinned
// and both alignments run; every date is derived from the anchor or read off
// the plan.
describe.each([
  ["monday anchor", "2026-09-14"],
  ["midweek anchor", "2026-09-16"],
])("buildPlan · recovery after the race (%s)", (_label, anchor) => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(anchor + "T09:00:00")); });
  afterEach(() => { vi.useRealTimers(); });

  const dayAfter = (from: string, n: number) => { const d = new Date(from + "T00:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
  // The first date on `dow` (0 = Sunday) at least `weeks` weeks out.
  const raceOn = (dow: number, weeks = 12) => {
    let d = dayAfter(anchor, weeks * 7);
    while (new Date(d + "T00:00:00").getDay() !== dow) d = dayAfter(d, 1);
    return d;
  };
  const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6].map(dayOffset => ({ dayOffset, minutes: 60 }));
  const HARD = ["TEMPO", "INTERVALS", "LONG"];
  const after = (p: ReturnType<typeof buildPlan>, race: string) =>
    p.weeks.flatMap(w => w.sessions).filter(s => s.type !== "RACE" && s.date > race);

  it.each([
    [5, 4, 1], [10, 6, 2], [21.1, 12, 2], [42.2, 21, 3], [50, 26, 4],
  ])("a %s km race leaves %i easy-only days after a %i-day rest", (km, days, rest) => {
    for (const dow of [3, 0]) { // a Wednesday race, then a Sunday one
      const race = raceOn(dow);
      const p = buildPlan(race, 3600, EVERY_DAY, km, 0, { recovery: true });
      expect(p.recovery).toEqual({ race, km, until: dayAfter(race, days) });
      const tail = after(p, race);
      // Every configured day is a session, from the first day past the rest to the last.
      expect(tail.map(s => s.date)).toEqual(Array.from({ length: days - rest }, (_, i) => dayAfter(race, rest + 1 + i)));
      expect(tail.some(s => HARD.includes(s.type))).toBe(false);
      expect(tail.every(s => s.type === "EASY" && s.sd?.kind === "recovery" && s.km >= 1.5 && s.km <= 8)).toBe(true);
      const ids = p.weeks.flatMap(w => w.sessions.map(s => s.id));
      expect(new Set(ids).size).toBe(ids.length);
      // Distance ramps up through the tail, never down.
      expect(tail.map(s => s.km)).toEqual([...tail.map(s => s.km)].sort((a, b) => a - b));
    }
  });

  it("puts days left in the race week in it, and later days in RECOVERY weeks Monday to Monday", () => {
    const race = raceOn(3);
    const p = buildPlan(race, 6600, EVERY_DAY, 21.1, 0, { recovery: true });
    const raceWeek = p.weeks.find(w => w.phase === "RACE")!;
    expect(raceWeek.sessions.map(s => s.type)).toContain("RACE");
    expect(raceWeek.sessions.filter(s => s.date > race).length).toBeGreaterThan(0);
    const rec = p.weeks.filter(w => w.phase === "RECOVERY");
    expect(rec.length).toBeGreaterThan(0);
    rec.forEach((w, i) => {
      expect(new Date(w.startDate + "T00:00:00").getDay()).toBe(1);
      expect(w.startDate).toBe(dayAfter(raceWeek.startDate, 7 * (i + 1)));
      expect(w.sessions.every(s => s.date >= w.startDate && s.date < dayAfter(w.startDate, 7))).toBe(true);
    });
    expect(p.weeks.map(w => w.weekNumber)).toEqual(p.weeks.map((_, i) => i + 1));
  });

  it("leaves a plan without the opt byte-identical and unstamped", () => {
    const race = raceOn(0);
    const plain = buildPlan(race, 3600, EVERY_DAY, 10, 0, { style: "balanced" });
    expect(plain).not.toHaveProperty("recovery");
    expect(plain).not.toHaveProperty("openedAfter");
    expect(buildPlan(race, 3600, EVERY_DAY, 10, 0, { style: "balanced", recovery: false })).toEqual(plain);
    // The training weeks themselves don't change with a tail appended.
    const withTail = buildPlan(race, 3600, EVERY_DAY, 10, 0, { style: "balanced", recovery: true });
    expect(withTail.weeks.filter(w => w.phase !== "RECOVERY").map(w => w.sessions.filter(s => s.date <= race)))
      .toEqual(plain.weeks.map(w => w.sessions));
  });

  it("writes no tail for a race that falls before its race week or beyond it", () => {
    // Before next Monday (a midweek anchor only: on a Monday, week 1 is today's).
    const near = dayAfter(anchor, 2), nextMonday = buildPlan(near, 3600, EVERY_DAY, 10, 0).weeks[0]!.startDate;
    for (const race of [...(near < nextMonday ? [near] : []), dayAfter(anchor, 40 * 7)]) {
      const p = buildPlan(race, 3600, EVERY_DAY, 10, 0, { recovery: true });
      expect(p).not.toHaveProperty("recovery");
      expect(p.weeks.some(w => w.phase === "RECOVERY")).toBe(false);
      expect(after(p, race)).toEqual([]);
    }
  });

  it("never pads a short horizon: no week starts after race day", () => {
    for (const days of [3, 7, 11, 18, 25, 32]) {
      const race = dayAfter(anchor, days);
      const plan = buildPlan(race, 7200, EVERY_DAY, 20, 0);
      expect(plan.weeks.at(-1)!.phase).toBe("RACE");
      for (const w of plan.weeks.slice(0, -1)) expect(w.startDate <= race).toBe(true);
      expect(plan.weeks.length).toBeLessThanOrEqual(Math.floor(days / 7) + 1);
    }
  });

  it("a race days away sits in its own race week and keeps its tail", () => {
    for (const days of [10, 17, 24]) {
      const race = dayAfter(anchor, days);
      const p = buildPlan(race, 3600, EVERY_DAY, 10, 0, { recovery: true });
      const raceWeek = p.weeks.find(w => w.phase === "RACE")!;
      expect(raceWeek.startDate <= race && race < dayAfter(raceWeek.startDate, 7)).toBe(true);
      expect(p.weeks.filter(w => w.phase !== "RACE" && w.phase !== "RECOVERY").every(w => w.phase === "TAPER")).toBe(true);
      expect(p.recovery?.race).toBe(race);
    }
  });

  // A runway with no build has nothing for the ramp rule to compare, so week 1 is read against the runner's own start.
  it("warns when a close race makes the first long run far longer than the runner starts on", () => {
    const THREE = [{ dayOffset: 1, minutes: 45 }, { dayOffset: 3, minutes: 45 }, { dayOffset: 6, minutes: 120 }];
    for (const days of [25, 32]) {
      const p = buildPlan(dayAfter(anchor, days), 7800, THREE, 21.1, 0, { level: "occasional" });
      expect(p.weeks[0]!.sessions.find(x => x.type === "LONG")!.km).toBeGreaterThan(p.startLongKm * 2);
      expect(p.horizon?.challenging).toBe(true);
      expect(p.horizon?.start).toBe(true);
    }
    // The same race for a runner already doing long runs that size is simply their training.
    const longRuns = [3, 10, 17].map(n => ({ date: dayAfter(anchor, -n), km: 18 }));
    expect(buildPlan(dayAfter(anchor, 32), 7800, THREE, 21.1, 0, { recentRuns: longRuns }).horizon).toBeUndefined();
    // A race week on its own asks for no long run at all.
    expect(buildPlan(dayAfter(anchor, 11), 7800, THREE, 21.1, 0, { level: "occasional" }).horizon).toBeUndefined();
    // Far enough out, the plan starts where the runner is.
    expect(buildPlan(dayAfter(anchor, 140), 7800, THREE, 21.1, 0, { level: "occasional" }).horizon).toBeUndefined();
  });

  it("sizes the tail off the last taper week's easy days and the day's time budget", () => {
    const race = raceOn(0);
    const p = buildPlan(race, 3600, EVERY_DAY, 10, 0, { recovery: true });
    const taper = p.weeks.filter(w => w.phase === "TAPER").at(-1)!;
    const easy = taper.sessions.filter(s => s.type === "EASY").map(s => s.km).sort((a, b) => a - b);
    const ref = easy.length % 2 ? easy[easy.length >> 1]! : (easy[easy.length / 2 - 1]! + easy[easy.length / 2]!) / 2;
    const tail = after(p, race);
    expect(tail[0]!.km).toBeCloseTo(Math.max(1.5, ref * 0.6), 1);
    const tight = buildPlan(race, 3600, [{ dayOffset: 2, minutes: 15 }, { dayOffset: 6, minutes: 60 }], 10, 0, { recovery: true });
    for (const s of after(tight, race)) expect(s.km).toBeLessThanOrEqual(Math.max(1.5, 15 * 60 / s.pace) + 0.05);
  });

  it("run/walk recovery sessions are WALK at the base ratio, never past the runner's ceiling", () => {
    const race = raceOn(0);
    const runWalk = { runWalkRunSec: 90, runWalkWalkSec: 45 };
    const p = buildPlan(race, 3600, EVERY_DAY, 10, 0, { recovery: true, style: "runwalk", runWalk });
    const tail = after(p, race);
    expect(tail.length).toBeGreaterThan(0);
    for (const s of tail) {
      const sd = s.sd as { kind: string; runSec: number; walkSec: number };
      expect(s.type).toBe("WALK");
      expect(sd.kind).toBe("runwalk");
      expect(sd.runSec).toBe(30); // a third of the 90 s ceiling
      expect(sd.runSec).toBeLessThanOrEqual(runWalk.runWalkRunSec);
      expect(sd.walkSec).toBe(45);
      expect(s.desc).toContain("run 30 s / walk 45 s");
    }
  });

  it("low-frequency recovery keeps the extra days as cross-training", () => {
    const race = raceOn(0);
    const days = [{ dayOffset: 1, minutes: 40 }, { dayOffset: 2, minutes: 40 }, { dayOffset: 3, minutes: 40 }, { dayOffset: 4, minutes: 40 }, { dayOffset: 6, minutes: 90 }];
    const tail = after(buildPlan(race, 6600, days, 21.1, 0, { recovery: true, style: "lowfreq" }), race);
    expect(tail.some(s => s.type === "OTHER")).toBe(true);
    expect(tail.some(s => s.type === "EASY")).toBe(true);
    expect(tail.every(s => !HARD.includes(s.type))).toBe(true);
  });

  // Pinned dates across the EU spring-forward: a day count off raw ms put a
  // tail session in the wrong week under TZ=Europe/Paris.
  it.each(["2027-03-14", "2027-03-17"])("keeps the tail in its own weeks across a clock change (marathon %s)", (race) => {
    vi.setSystemTime(new Date("2027-01-04T09:00:00"));
    const layout = [0, 2, 4, 6].map(dayOffset => ({ dayOffset, minutes: 60 }));
    const p = buildPlan(race, 14400, layout, 42.2, 0, { recovery: true });
    const ids = p.weeks.flatMap(w => w.sessions.map(s => s.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const w of p.weeks)
      expect(w.sessions.every(s => s.date >= w.startDate && s.date < dayAfter(w.startDate, 7))).toBe(true);
  });

  describe("a plan opened right after a race", () => {
    const DAYS = [{ dayOffset: 2, minutes: 45 }, { dayOffset: 4, minutes: 45 }, { dayOffset: 6, minutes: 90 }];
    const nextRace = () => dayAfter(anchor, 12 * 7);

    it("starts with whole RECOVERY weeks when the race's recovery runs past the next Monday", () => {
      const raceRun = dayAfter(anchor, -3);
      const until = dayAfter(raceRun, 21);
      const p = buildPlan(nextRace(), 6600, DAYS, 21.1, 0, { recovery: true, afterRace: { date: raceRun, km: 42.2 } });
      expect(p.openedAfter).toEqual({ race: raceRun, km: 42.2, until });
      const lead = p.weeks.findIndex(w => w.phase !== "RECOVERY");
      expect(lead).toBeGreaterThan(0);
      expect(p.weeks[lead - 1]!.startDate <= until).toBe(true);
      expect(p.weeks[lead]!.startDate > until).toBe(true);
      expect(p.weeks[lead]!.startDate).toBe(dayAfter(p.weeks[lead - 1]!.startDate, 7));
      for (const w of p.weeks.slice(0, lead)) {
        expect(w.sessions.every(s => s.date <= until && s.date >= w.startDate && !HARD.includes(s.type))).toBe(true);
      }
      expect(p.weeks.map(w => w.weekNumber)).toEqual(p.weeks.map((_, i) => i + 1));
      const ids = p.weeks.flatMap(w => w.sessions.map(s => s.id));
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("writes no recovery session on or past the race it leads into", () => {
      const raceRun = dayAfter(anchor, -3);
      const race = dayAfter(anchor, 13);
      const p = buildPlan(race, 6600, EVERY_DAY, 21.1, 0, { recovery: true, afterRace: { date: raceRun, km: 42.2 } });
      const sessions = p.weeks.flatMap(w => w.sessions);
      expect(sessions.filter(s => s.date >= race).map(s => s.type)).toEqual(["RACE"]);
      expect(sessions.some(s => s.type === "EASY" && s.date > race && s.date <= p.openedAfter!.until)).toBe(false);
    });

    it("adds no recovery weeks after a 5K run well over a week ago", () => {
      const raceRun = dayAfter(anchor, -10);
      const p = buildPlan(nextRace(), 6600, DAYS, 21.1, 0, { recovery: true, afterRace: { date: raceRun, km: 5 } });
      expect(p.weeks[0]!.phase).not.toBe("RECOVERY");
      expect(p).not.toHaveProperty("openedAfter");
    });

    it("keeps the first training week free of quality after a long race", () => {
      const raceRun = dayAfter(anchor, -13); // half marathon: recovery ended before the next Monday
      const trained = Array.from({ length: 4 }, (_, wk) => [1, 3, 5].map(d => ({
        date: dayAfter(anchor, -(wk * 7 + d)), type: "EASY", km: 8,
      }))).flat();
      const race = dayAfter(anchor, 33); // a short runway puts quality in the first week
      const plain = buildPlan(race, 3000, DAYS, 10, 0, { recentRuns: trained });
      const quality = (p: typeof plain) => p.weeks[0]!.sessions.filter(s => s.type === "TEMPO" || s.type === "INTERVALS");
      expect(quality(plain).length).toBeGreaterThan(0);
      const demoted = buildPlan(race, 3000, DAYS, 10, 0, { recentRuns: trained, afterRace: { date: raceRun, km: 21.1 } });
      expect(demoted.weeks[0]!.phase).not.toBe("RECOVERY");
      expect(quality(demoted)).toEqual([]);
      expect(demoted.weeks[0]!.sessions.map(s => s.km)).toEqual(plain.weeks[0]!.sessions.map(s => s.km));
      // A 10 km race carries no such rule.
      const short = buildPlan(race, 3000, DAYS, 10, 0, { recentRuns: trained, afterRace: { date: raceRun, km: 10 } });
      expect(quality(short).length).toBe(quality(plain).length);
    });

    it("leaves the race run out of the fitness floors", () => {
      const raceRun = dayAfter(anchor, -6);
      const runs = [{ date: raceRun, type: "RACE", km: 42.2 }, { date: dayAfter(anchor, -20), type: "EASY", km: 6 }];
      const firstLong = (p: ReturnType<typeof buildPlan>) => p.weeks.flatMap(w => w.sessions).find(s => s.type === "LONG")!.km;
      const build = (recentRuns: typeof runs, afterRace?: { date: string; km: number }) =>
        buildPlan(nextRace(), 6600, DAYS, 21.1, 0, { recentRuns, recovery: true, ...(afterRace ? { afterRace } : {}) });
      const ran = { date: raceRun, km: 42.2 };
      expect(firstLong(build(runs))).toBeGreaterThan(firstLong(build(runs, ran)));
      expect(firstLong(build(runs, ran))).toBe(firstLong(build([runs[1]!], ran)));
    });
  });
});
