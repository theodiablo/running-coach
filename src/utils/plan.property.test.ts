import { describe, it, expect, afterEach, vi } from "vitest";
import * as fc from "fast-check";
import { buildPlan, carryProgress, nextMondayYmd, HISTORY_ID_PREFIX, LONG_RUN_MAX_SEC, type BuildPlanOptions } from "./plan";
import { validatePlan, steepStart } from "./coachValidation";
import { runWalkConfig } from "./runwalk";
import { addDays as addDaysJs } from "../../supabase/functions/_shared/coach/weeks.ts";
import type { Plan } from "../types";

// Generated counterparts of coachValidation.test.ts's fixed matrix: the clock,
// the race, the runner and the layout all vary, so a plan shape only reachable
// on one weekday or one horizon gets found and shrunk to its smallest case.
const addDays = addDaysJs as (ymd: string, n: number) => string;
const RUNS = { numRuns: 60 };
const STYLES = ["balanced", "polarized", "runwalk", "lowfreq", "hansons"] as const;

afterEach(() => { vi.useRealTimers(); });
const pinClock = (anchor: string) => vi.setSystemTime(new Date(anchor + "T09:00:00"));

// Any day over three years: every weekday, both DST changes, a leap day.
const anchorArb = fc.integer({ min: 0, max: 3 * 365 }).map(n => addDays("2026-01-01", n));

const layoutArb = fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 6 })
  .chain(days => fc.tuple(...days.map(() => fc.integer({ min: 30, max: 120 })))
    .map(mins => days.sort((a, b) => a - b).map((dayOffset, i) => ({ dayOffset, minutes: mins[i]! }))));
// Sunday and the next Monday are adjacent too.
const hasAdjacentDays = (layout: { dayOffset: number }[]) =>
  layout.some(a => layout.some(b => (b.dayOffset - a.dayOffset + 7) % 7 === 1));

const raceArb = fc.record({
  anchor: anchorArb,
  weeksOut: fc.integer({ min: 8, max: 30 }),
  distanceKm: fc.constantFrom(5, 10, 21.1, 42.2),
  paceSec: fc.integer({ min: 240, max: 480 }),
  elevation: fc.constantFrom(0, 0, 150, 600),
  layout: layoutArb,
  style: fc.constantFrom(...STYLES),
  level: fc.constantFrom(undefined, "occasional", "regular", "frequent"),
  recovery: fc.boolean(),
});
type RaceInput = typeof raceArb extends fc.Arbitrary<infer T> ? T : never;
// A 5K on three short days: the long run is too small for the taper to shed volume through it alone.
const SHORT_RACE_TAPER: RaceInput = {
  anchor: "2027-11-15", weeksOut: 8, distanceKm: 5, paceSec: 336, elevation: 0, style: "lowfreq", level: undefined, recovery: false,
  layout: [1, 4, 6].map(dayOffset => ({ dayOffset, minutes: 30 })),
};

const build = (r: RaceInput, extra: BuildPlanOptions = {}) => {
  pinClock(r.anchor);
  const raceDate = addDays(r.anchor, r.weeksOut * 7);
  const opts: BuildPlanOptions = { style: r.style, level: r.level, recovery: r.recovery, ...extra };
  return buildPlan(raceDate, Math.round(r.paceSec * r.distanceKm), r.layout, r.distanceKm, r.elevation, opts) as unknown as Plan;
};
const sessions = (p: Plan) => p.weeks.flatMap(w => w.sessions);

// Short days at a slow pace: quality sessions come out smaller than the taper's easy days, so the taper has little to shed.
const shortDayArb = raceArb.map(r => ({ ...r, paceSec: 420 + (r.paceSec % 61), layout: r.layout.map(l => ({ ...l, minutes: 30 })) }));

// A slow 10K on the same days: the taper's easy days outgrow the quality sessions they replace.
const SLOW_SHORT_DAYS_TAPER: RaceInput = { ...SHORT_RACE_TAPER, distanceKm: 10, paceSec: 420 };

describe("buildPlan (properties)", () => {
  it("lays out contiguous Monday weeks from the next Monday, each holding only its own days", async () => {
    await fc.assert(fc.property(raceArb, r => {
      const plan = build(r);
      expect(plan.weeks[0]!.startDate).toBe(nextMondayYmd(new Date(r.anchor + "T09:00:00")));
      plan.weeks.forEach((w, i) => {
        expect(w.weekNumber).toBe(i + 1);
        expect(new Date(w.startDate + "T00:00:00").getDay()).toBe(1);
        if (i) expect(w.startDate).toBe(addDays(plan.weeks[i - 1]!.startDate!, 7));
        // Past the 24-week cap the race sits beyond its placeholder week, which the validator exempts too.
        for (const s of w.sessions) {
          if (s.type === "RACE") expect(s.date >= w.startDate!).toBe(true);
          else expect(s.date >= w.startDate! && s.date < addDays(w.startDate!, 7)).toBe(true);
          expect(typeof s.km === "number" && Number.isFinite(s.km) && s.km >= 0).toBe(true);
        }
      });
      const ids = sessions(plan).map(s => s.id);
      expect(new Set(ids).size).toBe(ids.length);
    }), RUNS);
  });

  it("puts the race on race day, once", async () => {
    await fc.assert(fc.property(raceArb, r => {
      const plan = build(r);
      const races = sessions(plan).filter(s => s.type === "RACE");
      expect(races.map(s => s.date)).toEqual([addDays(r.anchor, r.weeksOut * 7)]);
    }), RUNS);
  });

  // Balanced keeps a known back-to-back exposure on adjacent user days (waived by the validator's baseline).
  it("is validator-clean by construction for every style, ramp aside", async () => {
    await fc.assert(fc.property(fc.oneof(raceArb, shortDayArb), r => {
      fc.pre(r.style !== "balanced" || !hasAdjacentDays(r.layout));
      const errors = validatePlan(build(r), { today: r.anchor }).errors as { code: string }[];
      expect(errors.filter(e => e.code !== "RAMP_EXCEEDED")).toEqual([]);
    }), { ...RUNS, examples: [[SHORT_RACE_TAPER], [SLOW_SHORT_DAYS_TAPER]] });
  });

  // Aimed at where challenging plans live: a half or marathon, soon, on few days.
  const tightArb = raceArb.chain(r => fc.record({
    weeksOut: fc.integer({ min: 5, max: 10 }),
    distanceKm: fc.constantFrom(21.1, 42.2),
    layout: layoutArb.map(l => l.slice(-3)),
    level: fc.constant(undefined),
  }).map(t => ({ ...r, ...t })));

  // A runway too short to hold a build: every pre-race week is a taper, or the peak lands in week 1.
  const shortArb = raceArb.chain(r => fc.record({
    weeksOut: fc.integer({ min: 1, max: 5 }),
    distanceKm: fc.constantFrom(10, 21.1, 42.2),
  }).map(t => ({ ...r, ...t })));

  // The runner gets the plan they asked for; a build-up that breaks the ramp rule says so (src/utils/horizon.ts).
  it("flags a challenging horizon exactly when the build-up breaks the ramp rule or week 1 starts too long", async () => {
    await fc.assert(fc.property(fc.oneof(raceArb, tightArb, shortArb), r => {
      const plan = build(r);
      const ramp = (validatePlan(plan, { today: r.anchor }).errors as { code: string }[]).some(e => e.code === "RAMP_EXCEEDED");
      const start = steepStart(plan, r.anchor);
      expect(!!plan.horizon).toBe(ramp || start);
      expect(!!plan.horizon?.start).toBe(start && !ramp);
    }), RUNS);
  });

  // The start check reads week 1's long run against the long run this runner would start on, nothing else.
  it("calls a first long run steep only above the start the plan itself worked out", async () => {
    await fc.assert(fc.property(shortArb, r => {
      const plan = build(r);
      const w1 = plan.weeks[0];
      const long = Math.max(0, ...w1!.sessions.filter(s => s.type === "LONG").map(s => Number(s.km)));
      const over = w1!.phase !== "RACE" && long > plan.startLongKm! * 1.3 + 3;
      expect(steepStart(plan, r.anchor)).toBe(over);
      // Lived, the week is no longer a warning about what is ahead.
      expect(steepStart(plan, addDays(String(w1!.startDate), 7))).toBe(false);
    }), RUNS);
  });

  it("only suggests changes that clear the ramp rule", async () => {
    await fc.assert(fc.property(tightArb, r => {
      const h = build(r).horizon;
      fc.pre(!!h && (!!h.planSessions || !!h.goalSec));
      const raceDate = addDays(r.anchor, r.weeksOut * 7);
      const rebuilt = (goal: number, layout: typeof r.layout) => buildPlan(raceDate, goal, layout, r.distanceKm, r.elevation,
        { style: r.style, level: r.level, recovery: r.recovery }) as unknown as Plan;
      const goal = Math.round(r.paceSec * r.distanceKm);
      if (h!.planSessions) {
        expect(h!.planSessions.length).toBeGreaterThan(r.layout.length);
        expect(rebuilt(goal, h!.planSessions).horizon).toBeUndefined();
      }
      if (h!.goalSec) {
        expect(h!.goalSec).toBeGreaterThan(goal);
        expect(rebuilt(h!.goalSec, r.layout).horizon).toBeUndefined();
      }
    }), RUNS);
  });

  it("never runs a long run past three hours at its own pace", async () => {
    await fc.assert(fc.property(raceArb, r => {
      for (const s of sessions(build(r)).filter(s => s.type === "LONG"))
        expect(Number(s.km) * Number(s.pace)).toBeLessThanOrEqual(LONG_RUN_MAX_SEC + 60);
    }), RUNS);
  });

  it("never hands a run/walk runner an interval longer than their own ceiling", async () => {
    const ceiling = fc.record({ runWalkRunSec: fc.integer({ min: 30, max: 600 }), runWalkWalkSec: fc.integer({ min: 30, max: 180 }) });
    await fc.assert(fc.property(raceArb, ceiling, (r, runWalk) => {
      const plan = build({ ...r, style: "runwalk" }, { runWalk });
      for (const s of sessions(plan)) {
        const sd = s.sd as { runSec?: number; runMin?: number } | undefined;
        const runSec = sd?.runSec ?? (sd?.runMin != null ? sd.runMin * 60 : null);
        if (runSec != null) expect(runSec).toBeLessThanOrEqual(runWalkConfig(runWalk).runSec);
      }
    }), RUNS);
  });
});

// ── carryProgress ────────────────────────────────────────────────────────────
// An old plan with arbitrary progress on it, rebuilt some days later with possibly different days.

const FLAGS = ["none", "none", "done", "linked", "skipped"] as const;
const rebuildArb = raceArb.chain(r => fc.record({
  r: fc.constant(r),
  laterDays: fc.integer({ min: 0, max: Math.min(70, (r.weeksOut - 1) * 7) }),
  newLayout: fc.oneof(fc.constant(r.layout), layoutArb),
  flags: fc.array(fc.constantFrom(...FLAGS), { minLength: 1, maxLength: 64 }),
}));
type Rebuild = typeof rebuildArb extends fc.Arbitrary<infer T> ? T : never;

function withProgress(plan: Plan, flags: Rebuild["flags"]): Plan {
  let n = 0;
  return { ...plan, weeks: plan.weeks.map(w => ({ ...w, sessions: w.sessions.map(s => {
    const f = flags[n++ % flags.length];
    if (f === "done") return { ...s, done: true };
    if (f === "linked") return { ...s, done: true, runId: "run-" + n };
    if (f === "skipped") return { ...s, skipped: true };
    return s;
  }) })) };
}

describe("carryProgress rebuild (properties)", () => {
  // build() derives the race date from anchor + weeksOut, so a rebuild keeps the old race by passing it in.
  const rebuildAt = (x: Rebuild) => {
    const raceDate = addDays(x.r.anchor, x.r.weeksOut * 7);
    const old = withProgress(build(x.r), x.flags);
    const today = addDays(x.r.anchor, x.laterDays);
    pinClock(today);
    const np = buildPlan(raceDate, Math.round(x.r.paceSec * x.r.distanceKm), x.newLayout, x.r.distanceKm, x.r.elevation,
      { style: x.r.style, level: x.r.level, recovery: x.r.recovery }) as unknown as Plan;
    return { old, np, today, carried: carryProgress(old, np, "rebuild") };
  };

  it("joins kept history onto the new plan as one contiguous, renumbered run of weeks", async () => {
    await fc.assert(fc.property(rebuildArb, x => {
      const { carried, np } = rebuildAt(x);
      const history = carried.weeks.length - np.weeks.length;
      expect(history).toBeGreaterThanOrEqual(0);
      expect(history).toBeLessThanOrEqual(8);
      carried.weeks.forEach((w, i) => {
        expect(w.weekNumber).toBe(i + 1);
        if (i) expect(w.startDate).toBe(addDays(carried.weeks[i - 1]!.startDate!, 7));
        for (const s of w.sessions) {
          const prefixed = s.id.startsWith(HISTORY_ID_PREFIX);
          expect(prefixed).toBe(i < history);
          expect(s.id.startsWith(HISTORY_ID_PREFIX + HISTORY_ID_PREFIX)).toBe(false);
        }
      });
      const ids = sessions(carried).map(s => s.id);
      expect(new Set(ids).size).toBe(ids.length);
    }), RUNS);
  });

  it("never leaves a runId without its done, nor a done weeks ahead of today", async () => {
    await fc.assert(fc.property(rebuildArb, x => {
      const { carried, today } = rebuildAt(x);
      for (const s of sessions(carried)) {
        if (s.runId) expect(s.done).toBe(true);
        if (s.done && !s.id.startsWith(HISTORY_ID_PREFIX)) expect(s.date <= addDays(today, 7)).toBe(true);
      }
    }), RUNS);
  });

  // Matching is by calendar date: a day that held one session before and holds one now keeps its progress.
  it("carries progress by date onto the day it was made", async () => {
    await fc.assert(fc.property(rebuildArb, x => {
      const { old, carried, today } = rebuildAt(x);
      const oneOn = (p: Plan, date: string) => sessions(p).filter(s => s.date === date && !s.id.startsWith(HISTORY_ID_PREFIX));
      for (const n of sessions(carried).filter(s => !s.id.startsWith(HISTORY_ID_PREFIX))) {
        const before = oneOn(old, n.date), now = oneOn(carried, n.date);
        if (before.length !== 1 || now.length !== 1 || (before[0]!.type === "RACE") !== (n.type === "RACE")) continue;
        const o = before[0];
        const done = !!o!.done && o!.date <= addDays(today, 7);
        expect({ done: !!n.done, skipped: !!n.skipped, runId: n.runId ?? null })
          .toEqual({ done, skipped: !!o!.skipped, runId: done ? o!.runId ?? null : null });
      }
    }), RUNS);
  });

  it("keeps lived weeks verbatim, ids aside", async () => {
    await fc.assert(fc.property(rebuildArb, x => {
      const { old, np, carried } = rebuildAt(x);
      const history = carried.weeks.slice(0, carried.weeks.length - np.weeks.length);
      const byStart = new Map(old.weeks.map(w => [w.startDate, w]));
      for (const w of history) {
        const o = byStart.get(w.startDate)!;
        expect(w.sessions.map(s => ({ ...s, id: s.id.slice(HISTORY_ID_PREFIX.length) }))).toEqual(o.sessions);
      }
    }), RUNS);
  });

  it("is idempotent: carrying the result again onto the same rebuild changes nothing", async () => {
    await fc.assert(fc.property(rebuildArb, x => {
      const { np, carried } = rebuildAt(x);
      expect(carryProgress(carried, np, "rebuild")).toEqual(carried);
    }), RUNS);
  });
});
