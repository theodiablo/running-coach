// Training-plan builder.
import { VERT_COST } from "../constants";
import { addDays as plusDays, estMin, fmt, ymd } from "./format";
import {
  DEFAULT_STYLE, STYLE_SHAPE, isStyleId, levelEasyKm, levelStartLongKm, pickHardDays, stylePacing,
  type StyleId,
} from "./planStyles";
import { runWalkConfig, runwalkRunSec, type RunWalkConfig } from "./runwalk";
import { FIRST_WEEK_BACK_KM, recoveryRule } from "./recovery";
import { OPEN_BLOCK_WEEKS, checkpointDesc } from "./openBlocks";
import { resolveOpenPace } from "./openPace";
import { assessHorizon, type HorizonCheck } from "./horizon";
import * as sharedWeeks from "../../supabase/functions/_shared/coach/weeks.ts";
import { steepStart } from "./coachValidation";
import { isCrossTraining } from "../types";
import type { OpenTarget, PaceSource, Plan, PlanGoal, PlanProgress, RecoveryWindow, RunActivity, SessionSd } from "../types";

export type PlanSessionInput = { dayOffset: number; minutes: number };
type PlanSession = {
  id: string;
  date: string;
  type: string;
  desc: string;
  // Structured descriptor rendered per-locale by the UI (sessionDesc.ts).
  // `desc` stays the English canonical form for old clients and the coach model.
  sd?: SessionSd;
  km: number;
  pace: number;
  done: boolean;
  runId: string | null;
  editionId?: string | null;
};
type PlanWeek = { weekNumber: number; startDate: string; phase: string; sessions: PlanSession[]; leadIn?: boolean };
// Open plans also read durations and measured efforts off the same runs (openPace.ts).
type RecentRun = { date?: string; km?: number; type?: string; durationSec?: number; bestEfforts?: Record<string, number> | undefined };
export type OpenGoalOpts = { kind: "block" | "open"; target?: OpenTarget | undefined; light?: boolean | undefined };
type OverlayRace = { editionId: string; date: string; distanceKm: number; elevation?: number };
export type BuildPlanOptions = {
  recentRuns?: RecentRun[] | undefined;
  races?: OverlayRace[] | undefined;
  mainEditionId?: string | null | undefined;
  style?: string | null | undefined;
  // Self-reported training level — a fitness floor for the starting long run
  // when there's no recent run history (typically the very first plan).
  level?: string | null | undefined;
  // Run/Walk style only: the runner's ratio ceiling (settings.runWalkRunSec /
  // runWalkWalkSec). Absent = the 3 min / 1 min default.
  runWalk?: { runWalkRunSec?: number; runWalkWalkSec?: number } | null;
  // Write the easy-only recovery after race day (docs/training-plan.md).
  recovery?: boolean | undefined;
  // A race the runner has just run (recentRace): the plan opens inside its
  // recovery, and its race run is no measure of fitness.
  afterRace?: { date: string; km: number } | null | undefined;
  // A plan with no race: 4-week blocks ending in a checkpoint run. Absent or
  // kind "race" = the race plan, whose output is frozen by snapshot tests.
  goal?: OpenGoalOpts | { kind: "race" } | null | undefined;
  // Weeks since block 1 began, so an extension's blocks line up with the plan's.
  blockOffset?: number | undefined;
  // A plan replacing nothing opens with a part-week before week 1 (docs/training-plan.md, "Starting this week").
  startNow?: boolean | undefined;
};
type BuiltPlan = {
  raceDate: unknown;
  goalSec: unknown;
  distanceKm: unknown;
  raceElevation: number;
  targetPace: number;
  racePace: number;
  longRunPeakKm: number;
  startLongKm: number;
  planSessions: PlanSessionInput[];
  style: StyleId;
  weeks: PlanWeek[];
  recovery?: RecoveryWindow;
  openedAfter?: RecoveryWindow;
  goal?: PlanGoal;
  horizon?: HorizonCheck;
  // Races entered between today and week 1's Monday; buildPlan turns them into a part-week.
  earlyRaces?: PlanSession[];
};

// Everything a style's week composer needs from the buildPlan closure. One
// composer call fills one week's sessions (long run included) via `addS`.
type WeekCtx = {
  w: number;
  N: number;
  phase: string;
  isBase: boolean;
  isTaper: boolean;
  buildW: number; // 0-based week index within the post-base block
  rampFrac: number; // 0→1 progress through the pre-taper ramp (long-run ramp)
  easyFloor: number; // fitness-aware easy-day start (from logged runs, else the self-reported level, else 0)
  taperMult: number | null; // this taper week's shed multiplier; null pre-taper
  longSess: PlanSessionInput;
  qualSessions: PlanSessionInput[];
  longKm: number;
  addS: (dOff: number, type: string, km: number, desc: string, pace: number, sd: SessionSd) => void;
  paces: { easy: number; tmpo: number; intv: number; long: number; walk: number };
  tgt: number;
  dist: number;
  runWalk: RunWalkConfig;
};

// Weeks of the base block the runner has already effectively done (the phase-block twin of the long run's fitness floor).
// A "trained" week is one of the last 4 seven-day windows with runs on >=2 separate days (cross-training doesn't count)
// AND at least the plan's opening-week running volume. The ladder is coarse: 3 consistent weeks earn full credit, a lay-off none.
const TRAINED_WEEK_DAYS = 2;
function baseCredit(recentRuns: RecentRun[], today: Date, weekKmFloor: number) {
  // Calendar arithmetic, not fixed ms: across a DST change the ms form slides
  // the whole 4-week grid a day and moves runs into the wrong window.
  const weekAgo = (n: number) => {
    const d = new Date(today); d.setDate(d.getDate() - n * 7); return ymd(d);
  };
  const trainedWeeks = [0, 1, 2, 3].filter(i => {
    const from = weekAgo(i + 1), to = weekAgo(i);
    const runs = recentRuns.filter(r =>
      r && r.date && r.date > from && r.date <= to && (r.km ?? 0) > 0 && !isCrossTraining(r));
    return new Set(runs.map(r => r.date)).size >= TRAINED_WEEK_DAYS
      && runs.reduce((km, r) => km + (r.km ?? 0), 0) >= weekKmFloor;
  }).length;
  return trainedWeeks >= 3 ? 2 : trainedWeeks >= 2 ? 1 : 0;
}

const daysBetween = (a: string, b: string) =>
  Math.round((new Date(b + "T00:00:00").getTime() - new Date(a + "T00:00:00").getTime()) / 86400000);

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const v = xs.slice().sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
};

// How far a session may be trimmed by the ramp guard. An intervals session's
// distance is computed FROM its reps and its desc names them, so shrinking it
// past one rep would leave the two disagreeing — hold it at reps-1.
function trimFloor(s: PlanSession, floorKm: number) {
  const sd = s.sd as { kind?: string; reps?: number; repM?: number } | undefined;
  if (sd?.kind === "intervals" && sd.reps && sd.repM)
    return Math.max(floorKm, s.km - sd.repM / 1000);
  return floorKm;
}

// `opts` is additive so the positional call sites keep working. Every app call
// site must pass `style` — omitting it silently rebuilds as "balanced".
// A race plan whose build-up breaks the ramp rule carries `horizon` (src/utils/horizon.ts).
export function buildPlan(
  raceDate: unknown,
  goalSec: unknown,
  planSessions?: PlanSessionInput[],
  distanceKm?: unknown,
  raceElevation?: unknown,
  planOpts: BuildPlanOptions = {}
): BuiltPlan {
  const built = composePlan(raceDate, goalSec, planSessions, distanceKm, raceElevation, planOpts);
  const lead = (p: BuiltPlan) => {
    const { earlyRaces, ...rest } = p;
    if (earlyRaces?.length) return withRaceWeek(rest, earlyRaces);
    return planOpts.startNow ? withLeadIn(rest, planOpts.recentRuns || [], planOpts.races || []) : rest;
  };
  if (built.goal) return lead(built);
  const horizon = assessHorizon(built, { goalSec, planSessions: built.planSessions, distanceKm: Number(built.distanceKm) },
    (g, ps) => composePlan(raceDate, g, ps, distanceKm, raceElevation, planOpts));
  return lead(horizon ? { ...built, horizon } : built);
}

const slotIdFor = (n: number, date: string) => "w" + n + "d" + (new Date(date + "T00:00:00").getDay() + 6) % 7;
const shiftWeeks = (weeks: PlanWeek[]): PlanWeek[] => weeks.map(w => ({ ...w, weekNumber: w.weekNumber + 1,
  sessions: w.sessions.map(s => isSlotId(s.id) ? { ...s, id: slotIdFor(w.weekNumber + 1, s.date) } : s) }));

// The part-week is never the recovery block or the race week itself (readers find the race week by its phase).
const LEAD_PHASE: Record<string, PlanWeek["phase"]> = { RECOVERY: "BASE", RACE: "TAPER" };

// A race this week sits before week 1's Monday: it gets a part-week of its own, which carryProgress
// folds into the current week of the plan being rebuilt (docs/training-plan.md, "A race this week").
function withRaceWeek(built: BuiltPlan, races: PlanSession[]): BuiltPlan {
  const w1 = built.weeks[0];
  if (!w1?.startDate) return built;
  const sessions = races.slice().sort((a, b) => a.date.localeCompare(b.date));
  return { ...built, weeks: [{ weekNumber: 1, startDate: plusDays(w1.startDate, -7), phase: LEAD_PHASE[w1.phase] ?? w1.phase,
    leadIn: true, sessions }, ...shiftWeeks(built.weeks)] };
}

// Week 1's sessions, a week early, on the days still ahead this week: a rest day is left after a run logged today or yesterday.
function withLeadIn(built: BuiltPlan, recentRuns: RecentRun[], races: OverlayRace[]): BuiltPlan {
  const w1 = built.weeks[0];
  const today = ymd(startOfToday());
  if (built.openedAfter || !w1?.startDate || w1.phase !== "BASE" || w1.startDate !== nextMondayYmd() || w1.startDate === today) return built;
  // Never bring a steep first long run forward, nor train through a race already entered this week.
  if (steepStart(built, today) || races.some(r => r?.date >= today && r.date < w1.startDate!)) return built;
  const lastRun = recentRuns.reduce((m, r) => r?.date && r.date <= today && r.date > m && !isCrossTraining(r) ? r.date : m, "");
  const from = lastRun && plusDays(lastRun, 2) > today ? plusDays(lastRun, 2) : today;
  const sessions = w1.sessions.filter(s => s.type !== "RACE" && isSlotId(s.id)).map(s => ({ ...s, date: plusDays(s.date, -7) }))
    .filter(s => s.date >= from).map(s => ({ ...s, id: slotIdFor(1, s.date) }));
  if (!sessions.length) return built;
  return { ...built, weeks: [{ weekNumber: 1, startDate: plusDays(w1.startDate, -7), phase: w1.phase, leadIn: true, sessions }, ...shiftWeeks(built.weeks)] };
}

// The longest a long run may last (docs/training-plan.md, "Long-run peak").
export const LONG_RUN_MAX_SEC = 3 * 3600;

function composePlan(
  raceDate: unknown,
  goalSec: unknown,
  planSessions?: PlanSessionInput[],
  distanceKm?: unknown,
  raceElevation?: unknown,
  planOpts: BuildPlanOptions = {}
): BuiltPlan {
  const openGoal = isOpenGoal(planOpts.goal) ? planOpts.goal : null;
  const open = !!openGoal;
  if (!distanceKm) distanceKm = open ? 10 : 20;
  if (!planSessions?.length) planSessions = [{dayOffset:2,minutes:30},{dayOffset:6,minutes:60}];
  const light = !!openGoal?.light;
  // About two easy runs a week: the two longest of the configured days.
  if (light) planSessions = planSessions.slice().sort((a, b) => b.minutes - a.minutes).slice(0, 2);
  const afterRace = planOpts.afterRace && /^\d{4}-\d{2}-\d{2}$/.test(planOpts.afterRace.date) && Number(planOpts.afterRace.km) > 0
    ? planOpts.afterRace : null;
  // The race run says nothing about the fitness the next block starts from.
  const recentRuns = (planOpts.recentRuns || []).filter(r => !(afterRace && r && r.date === afterRace.date
    && (String(r.type).toUpperCase() === "RACE" || Math.abs((r.km ?? 0) - afterRace.km) <= Math.max(1, 0.25 * afterRace.km))));
  // No race to train a goal time for: the pace comes from the runner's own
  // goal, their recent efforts or the mid-pack suggestion (openPace.ts).
  let paceSource: PaceSource | undefined;
  if (open) {
    const r = resolveOpenPace(goalSec, Number(distanceKm), recentRuns);
    goalSec = r.goalSec; paceSource = r.source;
  }
  if (!goalSec) goalSec = 7200;
  const goal = Number(goalSec);
  const dist = Number(distanceKm);
  const today = new Date(); today.setHours(0,0,0,0);
  const raceDateText = String(raceDate || "");
  const race  = new Date(raceDateText + "T00:00:00");
  const dow   = today.getDay();
  const toMon = dow === 1 ? 0 : dow === 0 ? 1 : (8 - dow) % 7;
  const mon0  = new Date(today); mon0.setDate(today.getDate() + toMon);
  // Whole RECOVERY weeks come first when the race just run still has recovery
  // ahead of the next Monday; training then starts after them.
  const afterRule = afterRace ? recoveryRule(afterRace.km) : null;
  const afterUntil = afterRace && afterRule ? plusDays(afterRace.date, afterRule.days) : "";
  const lead = afterUntil && afterUntil >= ymd(mon0) ? Math.ceil((daysBetween(ymd(mon0), afterUntil) + 1) / 7) : 0;
  const w0    = new Date(mon0); w0.setDate(mon0.getDate() + lead * 7);
  const blockOffset = Math.max(0, Math.floor(Number(planOpts.blockOffset) || 0));
  const N     = open ? 2 * OPEN_BLOCK_WEEKS - (blockOffset % OPEN_BLOCK_WEEKS)
    : Math.max(0, Math.min(24, Math.floor(daysBetween(ymd(w0), raceDateText) / 7)));
  // Training paces target the *flat-equivalent* effort: finishing a hilly course
  // in the goal time needs the flat fitness of a faster runner, so each metre of
  // climb stretches the effective distance (same VERT_COST grade-adjust as the
  // predictions). On a flat course this collapses to goalSec / distanceKm.
  const gain      = Number(raceElevation || 0);
  const flatEqDist = dist + VERT_COST * gain / 1000;
  const tgt       = Math.round(goal / flatEqDist);
  // Real average ground pace on the course — what the race-day card should show.
  const racePace = Math.round(goal / dist);
  // Methodology style: pace multipliers come from the shared table (also read
  // by the coach agent) so plan and coach edits can never drift; plan shape
  // comes from STYLE_SHAPE. Absent/unknown style = "balanced" = the pre-styles
  // algorithm, byte-identical (its multipliers are the old hardcoded ratios).
  const style: StyleId = isStyleId(planOpts.style) ? planOpts.style : DEFAULT_STYLE;
  const pacing = stylePacing(style);
  const runWalk = runWalkConfig(planOpts.runWalk);
  const shape = STYLE_SHAPE[style];
  const easy  = Math.round(tgt * pacing.easy);
  const tmpo  = Math.round(tgt * pacing.tempo);
  const intv  = Math.round(tgt * pacing.intervals);
  const longP = Math.round(tgt * pacing.long);
  // Only styles that treat WALK as a real run/walk session carry a walk
  // multiplier; the easy fallback is never used by composers of other styles.
  const walkP = Math.round(tgt * (pacing.walk ?? pacing.easy));
  const sorted = planSessions.slice().sort((a, b) => b.minutes - a.minutes);
  const longSess = sorted[0]!;
  const qualSessions = sorted.slice(1);

  // Peak long run is driven by the RACE distance, not the session time budget: ~0.9x for short/half races, marathon a bit short,
  // hard-capped so an ultra can't generate an absurd long run. Session `minutes` no longer caps it (see PlanView's long-run nudge).
  // (Estimated weekly km at easy pace from the configured minutes lets a style cap the long run as a share of weekly volume, e.g. Hansons.)
  const estWeeklyKm = planSessions.reduce((s, q) => s + q.minutes * 60 / easy, 0);
  // ...and by time on feet: no long run past LONG_RUN_MAX_SEC at the runner's own long-run pace, so a slower goal peaks shorter.
  const peakLong = Math.min(shape.peakLong(dist, estWeeklyKm), LONG_RUN_MAX_SEC / longP);

  // Fitness-aware floor (a generation-time snapshot). The longest run in the last
  // ~5 weeks sets a starting long run so a fit athlete isn't sent back to square
  // one — but never above the race-scaled peak (don't inflate a 10 km block off
  // big long runs). Empty recentRuns → 0 floor → today's gentle default start.
  const cutoff = plusDays(ymd(today), -35);
  // Running only: a cross-training session's distance is not a long run, and
  // a logged bike ride would otherwise set the plan's starting long run.
  const runsInWindow = recentRuns.filter(
    r => r && r.date && r.date >= cutoff && (r.km ?? 0) > 0 && !isCrossTraining(r));
  const longestRecent = runsInWindow.reduce((m, r) => Math.max(m, r.km ?? 0), 0);
  const fitFloor = Math.min(longestRecent * 0.8, peakLong);
  // A real habit (3+ logged runs) outranks the self-reported level, which only
  // stands in until there is one: a log of short runs is not "I run often".
  const LOGGED_HABIT_MIN_RUNS = 3;
  const hasHabit = runsInWindow.length >= LOGGED_HABIT_MIN_RUNS;
  const levelFloor = hasHabit ? 0 : Math.min(levelStartLongKm(planOpts.level), peakLong);
  // Long run ramps linearly from this start to the peak over the pre-taper weeks.
  const startLong = Math.max(shape.floorKm, fitFloor, levelFloor);
  // Where the easy-day line STARTS, the way fitFloor starts the long run — see
  // docs/training-plan.md. Median (not max) of a real habit (not one or two
  // runs); each composer adds its own per-week growth on top and caps the
  // result by that week's long run and the day's time budget.
  const easyFloor = hasHabit
    ? median(runsInWindow.map(r => r.km ?? 0)) * 0.8
    : levelEasyKm(planOpts.level); // no habit logged: the self-reported level stands in
  const lastBuildW = N - 4; // 0-based index of the final pre-taper week (peak hits here)
  // Phase boundaries. The base block is what the composers treat as base (easy only), so it must never swallow the whole
  // pre-taper block (a short plan would label easy weeks PEAK and never prescribe a tempo): half the runway, capped at 4.
  const preTaper = N - 3;
  const fullBase = Math.min(4, Math.max(1, Math.ceil(preTaper / 2)));
  // ...and recent consistency shortens it (docs/training-plan.md), so a mid-block rebuild doesn't march the runner back through base.
  // The credit shortens the on-ramp; only a single-week runway can spend it entirely. The yardstick is week 1's actual
  // prescription (fitness-aware long run and easy days), not a flat 2.5, which handed credit to runners logging below it.
  const weekKmFloor = startLong + Math.max(2.5, easyFloor) * qualSessions.length;
  const onRamp = preTaper > 1 ? 1 : 0;
  const baseW  = Math.max(onRamp, fullBase - baseCredit(recentRuns, today, weekKmFloor));
  // At least one BUILD week wherever the runway allows: hansons puts its speed
  // block there before PEAK's goal-pace strength work, and runwalk steps its
  // run/walk ratio through it — collapsing BASE straight into PEAK skips both.
  const peakW  = Math.max(baseW + (preTaper - baseW > 1 ? 1 : 0), N - 7);

  const weeks: PlanWeek[] = [];

  for (let w = 0; w < N; w++) {
    const wS = new Date(w0); wS.setDate(w0.getDate() + w * 7);
    const isTaper = !open && w >= N - 3;
    const ow      = openGoal ? openWeekShape({ a: blockOffset + w, target: openGoal.target ?? "healthy", light, style,
      level0: startLong, ceil0: peakLong, floorKm: shape.floorKm }) : null;
    const isBase  = ow ? ow.isBase : w < baseW && !isTaper;
    const phase   = ow ? ow.phase : isTaper ? "TAPER" : isBase ? "BASE" : w >= peakW ? "PEAK" : "BUILD";
    const ss: PlanSession[] = [];

    const addS = (dOff: number, type: string, km: number, desc: string, pace: number, sd: SessionSd) => {
      const d = new Date(wS); d.setDate(wS.getDate() + dOff);
      if (d >= race) return;
      ss.push({
        id: "w" + (w+1+lead) + "d" + dOff,
        date: ymd(d),
        type, desc, sd,
        km: Math.round(Math.max(1.5, km) * 10) / 10,
        pace, done: false, runId: null,
      });
    };

    const rampFrac = ow ? ow.rampFrac : lastBuildW > 0 ? Math.min(1, w / lastBuildW) : 1;
    // The week's shed multiplier: one ladder per style, applied to every
    // session the taper shrinks, so a taper can never out-volume the peak.
    const taperIdx = w - (N - 3);
    const taperMult = isTaper
      ? shape.taperMults[taperIdx] ?? shape.taperMults[2]
      : null;
    let longKm;
    if (ow) {
      longKm = ow.longKm;
    } else if (isTaper) {
      // Taper long runs scale off the peak — shed volume, keep some endurance.
      longKm = peakLong * taperMult!;
    } else {
      // Ramp from the fitness-aware start to the race-scaled peak across the
      // pre-taper weeks (peak reached at the last build/peak week).
      longKm = startLong + (peakLong - startLong) * rampFrac;
      // Galloway-style cutback: every 3rd ramp week sheds ~30% (never the peak
      // week). Down-weeks are ramp-safe — the validator only limits increases.
      if (shape.cutbackEvery3 && w % 3 === 2 && w !== lastBuildW) longKm *= 0.7;
    }

    COMPOSERS[style]({
      w: ow ? ow.w : w, N, phase, isBase, isTaper, buildW: ow ? ow.buildW : w - baseW, rampFrac, easyFloor, taperMult,
      longSess, qualSessions, longKm,
      addS, paces: { easy, tmpo, intv, long: longP, walk: walkP }, tgt, dist, runWalk,
    });

    if (ow) for (const s of ss) {
      if (s.type !== "LONG") continue;
      // The checkpoint takes the cutback week's long-run slot. A lighter plan
      // has no long run, only easy ones.
      if (ow.checkpoint) {
        const rw = style === "runwalk";
        const ratio = rw && s.sd?.runSec != null && s.sd.walkSec != null
          ? "run " + fmt.interval(s.sd.runSec) + " / walk " + fmt.interval(s.sd.walkSec) : undefined;
        s.desc = checkpointDesc(s.km, ratio);
        s.sd = { kind: "checkpoint", km: s.km, variant: rw ? "runwalk" : "easy",
          ...(rw ? { ...(s.sd?.runSec !== undefined && { runSec: s.sd.runSec }), ...(s.sd?.walkSec !== undefined && { walkSec: s.sd.walkSec }) } : {}) };
        s.type = rw ? "WALK" : "EASY"; s.pace = rw ? walkP : easy;
      } else if (light && style !== "runwalk") {
        s.type = "EASY"; s.pace = easy;
        s.desc = "Easy run — relaxed aerobic effort";
        s.sd = { kind: "easy", variant: "relaxed" };
      }
    }
    ss.sort((a, b) => a.date.localeCompare(b.date));
    weeks.push({weekNumber: w+1+lead, startDate: ymd(wS), phase, sessions: ss});
  }

  // Belt-and-braces hard-day spacing for styled composers: demote the lower-priority of two hard sessions on consecutive days
  // to EASY (LONG > TEMPO > INTERVALS; tie: the later gives way). Balanced is exempt: its output predates styles and a
  // user-picked back-to-back pair is a validator-waived condition we must not rewrite.
  if (style !== DEFAULT_STYLE || open) {
    const HARD_PRIO: Record<string, number> = { LONG: 3, TEMPO: 2, INTERVALS: 1 };
    const all = weeks.flatMap(wk => wk.sessions)
      .filter(s => HARD_PRIO[s.type])
      .sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < all.length; i++) {
      const prev = all[i - 1]!, cur = all[i]!;
      if (!HARD_PRIO[prev.type] || !HARD_PRIO[cur.type]) continue;
      const gapDays = daysBetween(prev.date, cur.date);
      if (gapDays > 1) continue;
      const demote = HARD_PRIO[cur.type]! > HARD_PRIO[prev.type]! ? prev : cur;
      demote.type = "EASY";
      demote.pace = easy;
      demote.desc = "Easy run — relaxed aerobic effort";
      demote.sd = { kind: "easy", variant: "relaxed" };
    }
  }

  // First week back from a long race: no quality, volume as planned.
  if (afterRace && afterRace.km > FIRST_WEEK_BACK_KM) {
    for (const s of weeks[0]?.sessions ?? []) {
      if (s.type !== "TEMPO" && s.type !== "INTERVALS") continue;
      s.type = "EASY"; s.pace = easy;
      s.desc = "Easy run — relaxed aerobic effort";
      s.sd = { kind: "easy", variant: "relaxed" };
    }
  }

  // ── Secondary-race overlay ────────────────────────────────────────────────
  // User-added races inside the plan window become RACE sessions on their week; the plan still peaks/tapers for the main race.
  // Pace is a Riegel estimate off the main goal, never feeding training paces. `opts.races`: [{editionId, date, distanceKm, elevation}].
  const seenDates = new Set<string>();
  const earlyRaces: PlanSession[] = [];
  (planOpts.races || []).forEach(r => {
    if (!r || !r.date || !r.distanceKm) return;
    const d = new Date(r.date + "T00:00:00");
    // Still ahead this week, before week 1 starts: kept aside for a part-week of its own.
    const early = d >= today && d < mon0;
    if ((d < w0 && !early) || d >= race) return;          // outside the plan window
    if (daysBetween(r.date, raceDateText) < 7) return;            // too close to the main race (keep a hard race out of the final taper days)
    if (seenDates.has(r.date)) return;        // one race per date
    const wi = Math.floor(daysBetween(ymd(w0), r.date) / 7);
    if (!early && (wi < 0 || wi >= weeks.length)) return;
    seenDates.add(r.date);
    const secKm = r.distanceKm;
    // Riegel projection of the main goal to this distance (t2 = t1·(d2/d1)^1.06).
    const secPace = Math.round(goal * Math.pow(secKm / dist, 1.06) / secKm);
    const secElev = (r.elevation ?? 0) > 0 ? Math.round(r.elevation ?? 0) : 0;
    const session: PlanSession = {
      id: "race-" + (r.editionId || r.date), date: r.date, type: "RACE",
      desc: "Race — " + secKm + "km" + (secElev > 0 ? " · +" + secElev + "m" : ""),
      sd: { kind: "race", km: secKm, ...(secElev > 0 ? { elevM: secElev } : {}) },
      km: secKm, pace: secPace, done: false, runId: null, editionId: r.editionId || null,
    };
    if (early) { earlyRaces.push(session); return; }
    const wk = weeks[wi];
    if (!wk) return;
    // Replace a same-day training session if one exists, else add an extra one.
    const same = wk.sessions.findIndex(s => s.date === r.date);
    if (same >= 0) wk.sessions[same] = session;
    else wk.sessions.push(session);
    // Automatic, distance-scaled treatment (the user picks nothing): a substantial
    // race (≥ half the main distance) gets a mini-taper — ease the rest of that
    // week to recovery so we don't stack hard quality around it. A small race
    // (e.g. a 5 km before a marathon) just drops in.
    if (secKm >= 0.5 * dist) {
      wk.sessions = wk.sessions.map(s => s.type === "RACE" ? s : {
        ...s, type: "EASY", pace: easy,
        km: Math.round(Math.min(Number(s.km), 6) * 10) / 10,
        desc: "Easy run — keep it light around your race",
        sd: { kind: "easy", variant: "aroundRace" } as SessionSd,
      });
    }
    wk.sessions.sort((a, b) => a.date.localeCompare(b.date));
  });

  // Ramp guard: the validator's week-over-week rule (1.3x the bigger of two preceding weeks, +3 km slack) enforced at generation
  // time so a plan is validator-clean by construction; only a breaking week is touched (a clean plan is byte-identical).
  // Quality keeps its slot and intensity, only its distance gives way; never the long run.
  const RAMP_FACTOR = 1.3, RAMP_SLACK_KM = 3, TRIM_FLOOR_KM = 1.5;
  const wkKm = (wk: PlanWeek) => wk.sessions.reduce((t, s) => t + (s.type === "RACE" ? 0 : s.km), 0);
  weeks.forEach((wk, i) => {
    if (i === 0 || wk.phase === "TAPER" || weeks[i - 1]!.sessions.some(s => s.type === "RACE")) return;
    const ref = Math.max(wkKm(weeks[i - 1]!), i >= 2 ? wkKm(weeks[i - 2]!) : 0);
    if (ref <= 0) return;
    // Half a tenth of headroom: a week trimmed to sit exactly ON the ceiling
    // trips the validator's strict `>` on float noise alone.
    let over = wkKm(wk) - (ref * RAMP_FACTOR + RAMP_SLACK_KM) + 0.05;
    // Longest first: shed from the session that caused the jump, not the crumbs.
    const trimmable = wk.sessions.filter(s => s.type !== "LONG" && s.type !== "RACE")
      .sort((a, b) => b.km - a.km);
    for (const s of trimmable) {
      if (over <= 0) break;
      const room = s.km - trimFloor(s, TRIM_FLOOR_KM);
      if (room <= 0) continue;
      // Distances are stored to 0.1 km, so shave whole tenths — rounding a
      // just-enough cut back up leaves the week over the line it just cleared.
      const cut = Math.min(Math.ceil(over * 10) / 10, room);
      s.km = Math.round((s.km - cut) * 10) / 10;
      over -= cut;
    }
  });

  // Taper guard, same contract: the last two training weeks stay under 0.85x the pre-taper peak (the validator's TAPER_VOLUME).
  const TAPER_SHARE = 0.85;
  const peakKm = Math.max(0, ...weeks.filter(wk => wk.phase !== "TAPER").map(wkKm));
  weeks.slice(-2).forEach(wk => {
    if (wk.phase !== "TAPER" || peakKm <= 0) return;
    let over = wkKm(wk) - peakKm * TAPER_SHARE + 0.05;
    const trimmable = wk.sessions.filter(s => s.type !== "LONG" && s.type !== "RACE").sort((x, y) => y.km - x.km);
    for (const s of trimmable) {
      if (over <= 0) break;
      const cut = Math.min(Math.ceil(over * 10) / 10, s.km - TRIM_FLOOR_KM);
      if (cut <= 0) continue;
      s.km = Math.round((s.km - cut) * 10) / 10;
      over -= cut;
    }
  });

  const rWS = new Date(w0); rWS.setDate(w0.getDate() + N * 7);
  const raceWeek: PlanWeek = {
    weekNumber: N + 1 + lead,
    startDate: ymd(rWS),
    phase: "RACE",
    sessions: [{
      id: "race", date: raceDateText, type: "RACE",
      desc: "Race Day — " + distanceKm + "km"
        + (gain > 0 ? " · +" + Math.round(gain) + "m climb" : "")
        + "! Everything you trained for.",
      sd: { kind: "raceday", km: dist, ...(gain > 0 ? { elevM: Math.round(gain) } : {}) },
      km: dist, pace: racePace, done: false, runId: null,
      // Stamp the main race so multi-race detection reads all RACE sessions
      // uniformly off the plan. Null for a hand-entered (non-catalogue) target,
      // which then stays un-detected, exactly as before.
      editionId: planOpts.mainEditionId ?? null,
    }],
  };
  if (!open) weeks.push(raceWeek);

  // ── Recovery ───────────────────────────────────────────────────────────────
  // Easy-only sessions on the runner's own training days, after the race (own
  // tail) and, for a plan opened right after one, before the first training
  // week. Slot-shaped ids, so carryProgress matches them by date.
  const keyDays = new Set([longSess.dayOffset, ...pickHardDays(qualSessions.map(q => q.dayOffset), longSess.dayOffset, 2)]);
  const recRunSec = runwalkRunSec(runWalk, "BASE");
  const recDate = (from: Date, i: number) => { const d = new Date(from); d.setDate(from.getDate() + i); return d; };
  // Candidate days of a window on configured weekdays, past its rest days.
  const recSlots = (from: Date, rule: { days: number; rest: number }) => {
    const out: { d: Date; dOff: number; minutes: number }[] = [];
    for (let i = rule.rest + 1; i <= rule.days; i++) {
      const d = recDate(from, i), dOff = (d.getDay() + 6) % 7;
      const minutes = Math.max(0, ...planSessions.filter(q => q.dayOffset === dOff).map(q => q.minutes));
      if (minutes) out.push({ d, dOff, minutes });
    }
    return out;
  };
  const recSess = (slot: { d: Date; dOff: number; minutes: number }, i: number, n: number, ref: number, wNum: number): PlanSession => {
    const base = { id: "w" + wNum + "d" + slot.dOff, date: ymd(slot.d), done: false, runId: null };
    const kmFor = (pace: number) => {
      const ramped = Math.min(8, Math.max(1.5, ref * (n > 1 ? 0.6 + 0.3 * i / (n - 1) : 0.6)));
      return Math.round(Math.max(1.5, Math.min(ramped, slot.minutes * 60 / pace)) * 10) / 10;
    };
    if (style === "lowfreq" && !keyDays.has(slot.dOff))
      return { ...base, type: "OTHER", km: kmFor(easy), pace: easy, sd: { kind: "cross", minutes: slot.minutes },
        desc: "Optional cross-training — " + fmt.mins(slot.minutes) + " easy bike, swim or elliptical (skip if tired)" };
    if (style === "runwalk") {
      const walkSec = runWalk.walkSec;
      return { ...base, type: "WALK", km: kmFor(walkP), pace: walkP,
        desc: "Run/walk — run " + fmt.interval(recRunSec) + " / walk " + fmt.interval(walkSec) + ", short and relaxed",
        sd: { kind: "runwalk", variant: "shortTaper", runSec: recRunSec, walkSec } };
    }
    return { ...base, type: "EASY", km: kmFor(easy), pace: easy, sd: { kind: "recovery" },
      desc: "Recovery run — very easy effort, walk breaks welcome" };
  };

  let recovery: RecoveryWindow | undefined;
  const rEnd = new Date(rWS); rEnd.setDate(rWS.getDate() + 7);
  // A race before its week (a very close one) or past it (a capped plan) has no tail to hang on the grid.
  if (planOpts.recovery && race >= rWS && race < rEnd) {
    const rule = recoveryRule(dist);
    recovery = { race: raceDateText, km: dist, until: plusDays(raceDateText, rule.days) };
    const taperEasy = (weeks.slice().reverse().find(wk => wk.phase === "TAPER")?.sessions ?? [])
      .filter(s => s.type === "EASY" || s.type === "WALK").map(s => s.km);
    const ref = median(taperEasy) || 3;
    const slots = recSlots(race, rule);
    const lastWeek = (d: Date) => Math.floor(daysBetween(ymd(rEnd), ymd(d)) / 7);
    slots.forEach((slot, i) => {
      if (slot.d < rEnd) {
        raceWeek.sessions.push(recSess(slot, i, slots.length, ref, raceWeek.weekNumber));
        return;
      }
      const j = lastWeek(slot.d);
      while (weeks.length < N + 1 + j + 1) {
        const k = weeks.length - N - 1;
        const startDate = new Date(rEnd); startDate.setDate(rEnd.getDate() + 7 * k);
        weeks.push({ weekNumber: weeks.length + 1 + lead, startDate: ymd(startDate), phase: "RECOVERY", sessions: [] });
      }
      weeks[N + 1 + j]!.sessions.push(recSess(slot, i, slots.length, ref, weeks[N + 1 + j]!.weekNumber));
    });
    for (const wk of weeks) wk.sessions.sort((a, b) => a.date.localeCompare(b.date));
  }

  let openedAfter: RecoveryWindow | undefined;
  if (afterRace && afterRule) {
    if (afterUntil >= ymd(today)) openedAfter = { race: afterRace.date, km: afterRace.km, until: afterUntil };
    if (lead > 0) {
      const slots = recSlots(new Date(afterRace.date + "T00:00:00"), afterRule).filter(s => s.d >= mon0 && (open || s.d < race));
      const ref = easyFloor || 3;
      const leadWeeks: PlanWeek[] = Array.from({ length: lead }, (_, j) => {
        const startDate = new Date(mon0); startDate.setDate(mon0.getDate() + 7 * j);
        const end = new Date(startDate); end.setDate(startDate.getDate() + 7);
        return { weekNumber: j + 1, startDate: ymd(startDate), phase: "RECOVERY",
          sessions: slots.map((slot, i) => ({ slot, i })).filter(({ slot }) => slot.d >= startDate && slot.d < end)
            .map(({ slot, i }) => recSess(slot, i, slots.length, ref, j + 1)) };
      });
      weeks.unshift(...leadWeeks);
    }
  }
  return {raceDate, goalSec, distanceKm, raceElevation: gain, targetPace: tgt, racePace,
    longRunPeakKm: Math.round(peakLong * 10) / 10, startLongKm: Math.round(startLong * 10) / 10, planSessions, style, weeks,
    ...(recovery ? { recovery } : {}), ...(openedAfter ? { openedAfter } : {}), ...(earlyRaces.length ? { earlyRaces } : {}),
    ...(openGoal ? { goal: {
      kind: openGoal.kind, target: openGoal.target ?? "healthy", distanceKm: dist, ...(light ? { light: true } : {}),
      blockWeeks: OPEN_BLOCK_WEEKS, startDate: plusDays(ymd(w0), -7 * blockOffset), ...(paceSource !== undefined && { paceSource }),
    } } : {})};
}

export const isOpenGoal = (g: BuildPlanOptions["goal"]): g is OpenGoalOpts =>
  !!g && (g.kind === "block" || g.kind === "open");

// One week of an open plan, by position since block 1 (`a`, 0-based). Weeks 1-3 ramp the long run from where the block starts
// to where it ends; week 4 is a cutback (x0.8) whose long-run slot becomes the checkpoint. A block starts a little under where
// the last ended and never ends lower; "further" also grows its ceiling 10% a block from the race-scaled one.
type OpenShapeIn = { a: number; target: OpenTarget; light: boolean; style: StyleId; level0: number; ceil0: number; floorKm: number };
function openWeekShape(i: OpenShapeIn) {
  const b = Math.floor(i.a / OPEN_BLOCK_WEEKS), pos = i.a % OPEN_BLOCK_WEEKS;
  let start = i.level0, end = i.level0;
  for (let k = 0; k <= b; k++) {
    if (k > 0) start = end * 0.85;
    const ceil = i.light ? Math.max(i.floorKm, Math.min(i.level0, 7))
      : i.target === "further" ? Math.min(36, i.ceil0 * (1 + 0.1 * k)) : i.ceil0;
    const step = i.light ? 1 : i.target === "further" ? 1.25 : 1.1;
    end = Math.max(Math.min(ceil, start * step + 2), end);
  }
  const ramp = (p: number) => start + (end - start) * (p + 1) / (OPEN_BLOCK_WEEKS - 1);
  const checkpoint = pos === OPEN_BLOCK_WEEKS - 1;
  const quality = i.target === "faster" && !i.light && (pos === 1 || pos === 2);
  return {
    b, pos, checkpoint,
    longKm: checkpoint ? 0.8 * end : ramp(pos),
    isBase: !quality,
    // Run/walk ramps its ratio with the phase, so its later blocks read BUILD.
    phase: quality || (i.style === "runwalk" && b >= 1 && !checkpoint) ? "BUILD" : "BASE",
    buildW: quality ? b * 2 + pos - 1 : 0,
    rampFrac: Math.min(1, (pos + 1) / (OPEN_BLOCK_WEEKS - 1)),
    w: Math.min(i.a, 8),
  };
}

// The easy day's distance: each style's growth line from the runner's floor, capped by the day's time budget AND this week's
// long run (a floor from the block's starting long run outlives a cutback week; an easy day at or past the long run is pointless).
const easyLine = (c: WeekCtx, budgetKm: number, start: number, step: number,
                  week = c.w, longKm = c.longKm) => {
  const line = start + step * week;
  // The long-run cap bounds the FLOOR's contribution only. Applied to the whole
  // line it also shrank plans that had no floor at all (an unfit runner's long
  // run is small, so 0.85x of it undercut the style's own opening), which left
  // the taper with nothing to shed and tripped TAPER_VOLUME.
  return Math.min(budgetKm, Math.max(line, Math.min(c.easyFloor, longKm * 0.85)));
};

// Taper easy day: an absolute ladder, held under the week's own long run so a short race's taper still sheds volume.
const taperEasyKm = (c: WeekCtx, budgetKm: number) =>
  Math.min(budgetKm, Math.max(2, 4 - (c.w - (c.N - 3)) * 0.5), c.longKm * 0.85);

// ── Style week composers ─────────────────────────────────────────────────────
// One function per style fills a week's sessions. `balanced` is the pre-styles loop body moved verbatim (snapshot-frozen); the
// others stay inside the validator envelope: hard days via pickHardDays (+ sweep above), gentle growth, no tempo/intervals in taper.

function composeBalanced(c: WeekCtx) {
  const { isBase, isTaper, addS, tgt } = c;
  const { easy, tmpo } = c.paces;
  addS(c.longSess.dayOffset, "LONG", c.longKm,
    "Long run — easy effort at " + fmt.pace(easy) + "/km", easy,
    { kind: "long", variant: "easy" });

  c.qualSessions.forEach(q => {
    const maxQ = q.minutes * 60 / easy;
    let type, desc, pace, km, sd: SessionSd;
    if (isBase || isTaper) {
      type = "EASY"; pace = easy;
      km   = isBase ? easyLine(c, maxQ, 2.5, 0.2)
        : taperEasyKm(c, maxQ);
      desc = "Easy run — relaxed aerobic effort";
      sd   = { kind: "easy", variant: "relaxed" };
    } else {
      if (c.buildW % 2 === 0) {
        type = "TEMPO"; pace = tmpo;
        km   = Math.min(maxQ * 0.85, q.minutes * 60 / tmpo * 0.8);
        desc = "Tempo run — " + fmt.pace(tmpo) + "/km, comfortably hard";
        sd   = { kind: "tempo", variant: "comfortablyHard" };
      } else {
        // Reps derive from the day's time budget, and the total distance is
        // computed FROM the reps (plus a 1.5 km warmup/recovery allowance) —
        // never clipped after the fact, so the description and the shown km
        // always agree. A short day honestly gets fewer reps.
        const reps = Math.max(3, Math.min(5, Math.floor((maxQ * 0.85 - 1.5) / 0.8)));
        type = "INTERVALS"; pace = tgt;
        km   = reps * 0.8 + 1.5;
        desc = "Intervals — " + reps + "x800m at " + fmt.pace(tgt) + "/km + 90s recovery";
        sd   = { kind: "intervals", variant: "standard", reps, repM: 800, recover: "90s" };
      }
    }
    addS(q.dayOffset, type, km, desc, pace, sd);
  });
}

// 80/20: one genuinely hard session a week (alternating tempo/intervals, a
// notch harder than balanced), everything else — long run included — slower
// and truly easy. The hard slot goes to the quality day farthest from the
// long run so the week breathes.
function composePolarized(c: WeekCtx) {
  const { isBase, isTaper, addS } = c;
  const { easy, tmpo, intv, long } = c.paces;
  addS(c.longSess.dayOffset, "LONG", c.longKm,
    "Long run — easy effort at " + fmt.pace(long) + "/km", long,
    { kind: "long", variant: "easy" });

  const hardDay = pickHardDays(
    c.qualSessions.map(q => q.dayOffset), c.longSess.dayOffset, 1)[0];

  c.qualSessions.forEach(q => {
    const maxQ = q.minutes * 60 / easy;
    if (isBase || isTaper || q.dayOffset !== hardDay) {
      // Build-phase easy days keep the base-phase growth line (+0.3/wk from
      // the same 2.5 start) so the week-5 hard session lands on top of a
      // smooth easy-volume curve instead of a step — the ramp rule's margin
      // is thinnest exactly at that transition.
      const easyKm = isTaper ? taperEasyKm(c, maxQ)
        : easyLine(c, maxQ, 2.5, isBase ? 0.2 : 0.3);
      addS(q.dayOffset, "EASY", easyKm,
        "Easy run — relaxed, conversational pace", easy,
        { kind: "easy", variant: "conversational" });
      return;
    }
    if (c.buildW % 2 === 0) {
      addS(q.dayOffset, "TEMPO",
        Math.min(maxQ * 0.85, q.minutes * 60 / tmpo * 0.8),
        "Tempo run — " + fmt.pace(tmpo) + "/km, your one hard session this week", tmpo,
        { kind: "tempo", variant: "oneHard" });
    } else {
      // Budget-derived reps; total = reps + allowance (see composeBalanced).
      const reps = Math.max(3, Math.min(5, Math.floor((maxQ * 0.85 - 1.5) / 0.8)));
      addS(q.dayOffset, "INTERVALS", reps * 0.8 + 1.5,
        "Intervals — " + reps + "x800m at " + fmt.pace(intv) + "/km + 90s jog recovery", intv,
        { kind: "intervals", variant: "standard", reps, repM: 800, recover: "90sJog" });
    }
  });
}

// Galloway run/walk: scheduled walk breaks from day one, no speedwork, gentle ramp with cutbacks. Non-long days are WALK-typed
// (not "hard") so any layout is valid. The ratio ramps to the runner's own ceiling (c.runWalk) and never past it (src/utils/runwalk.ts).
function composeRunwalk(c: WeekCtx) {
  const { N, phase, isTaper, addS } = c;
  const { long, walk } = c.paces;
  const runSec = runwalkRunSec(c.runWalk, phase);
  const walkSec = c.runWalk.walkSec;
  const ratio = "run " + fmt.interval(runSec) + " / walk " + fmt.interval(walkSec);
  const sd = { runSec, walkSec };
  addS(c.longSess.dayOffset, "LONG", c.longKm,
    "Long run/walk — " + ratio + ", conversational", long,
    { kind: "runwalk", variant: "long", ...sd });

  c.qualSessions.forEach(q => {
    // Short days ramp with the block, then shed off the last pre-taper week (an absolute taper ladder raised short days above their
    // own peak on short/credited blocks). The shed reference is peakLong: in a taper week longKm is already peakLong * taperMult.
    const budget = q.minutes * 60 / walk;
    const km = isTaper
      ? easyLine(c, budget, 2.5, 0.25, Math.max(0, N - 4), c.longKm / c.taperMult!) * c.taperMult!
      : easyLine(c, budget, 2.5, 0.25);
    addS(q.dayOffset, "WALK", km,
      "Run/walk — " + ratio + ", "
        + (isTaper ? "short and relaxed" : "conversational"), walk,
      { kind: "runwalk", variant: isTaper ? "shortTaper" : "short", ...sd });
  });
}

// FIRST-style "3 quality runs": long + intervals + tempo, pace-prescribed and a notch faster; extra days become optional
// cross-training (OTHER, constant volume so it never drives the ramp). <3 days: 2 = long + alternating quality; 1 = long only.
function composeLowfreq(c: WeekCtx) {
  const { isBase, isTaper, addS } = c;
  const { easy, tmpo, intv, long } = c.paces;
  addS(c.longSess.dayOffset, "LONG", c.longKm,
    "Long run — steady effort at " + fmt.pace(long) + "/km", long,
    { kind: "long", variant: "steady" });

  const hardDays = pickHardDays(
    c.qualSessions.map(q => q.dayOffset), c.longSess.dayOffset, 2);

  c.qualSessions.forEach(q => {
    const maxQ = q.minutes * 60 / easy;
    const slot = hardDays.indexOf(q.dayOffset);
    if (slot === -1) {
      // Extra day beyond the three key runs: optional cross-training. The km
      // figure is an easy-run-equivalent effort, kept flat week to week (only
      // the taper shrinks it, so TAPER_VOLUME still sees a real drop).
      const baseKm = Math.max(1.5, maxQ * 0.5);
      const km = isTaper ? baseKm * c.taperMult! : baseKm;
      addS(q.dayOffset, "OTHER", km,
        "Optional cross-training — " + fmt.mins(q.minutes)
          + " easy bike, swim or elliptical (skip if tired)", easy,
        { kind: "cross", minutes: q.minutes });
      return;
    }
    if (isBase || isTaper) {
      const easyKm = isBase ? easyLine(c, maxQ, 2.5, 0.2)
        : taperEasyKm(c, maxQ);
      addS(q.dayOffset, "EASY", easyKm,
        "Easy run — relaxed aerobic effort", easy,
        { kind: "easy", variant: "relaxed" });
      return;
    }
    // Two placed quality days: first = intervals, second = tempo. If only one
    // could be placed, it alternates so both stimuli still appear.
    const doIntervals = hardDays.length >= 2 ? slot === 0 : c.buildW % 2 === 1;
    if (doIntervals) {
      // Budget-derived reps; total = reps + allowance (see composeBalanced).
      const nominal = q.minutes <= 30 ? 6 : q.minutes <= 45 ? 5 : 6;
      const repKm   = q.minutes <= 30 ? 0.4 : q.minutes <= 45 ? 0.8 : 1;
      const reps = Math.max(3, Math.min(nominal, Math.floor((maxQ * 0.85 - 1.5) / repKm)));
      addS(q.dayOffset, "INTERVALS", reps * repKm + 1.5,
        "Intervals — " + reps + "x" + (repKm < 1 ? repKm * 1000 + "m" : "1km")
          + " at " + fmt.pace(intv) + "/km + recovery jogs", intv,
        { kind: "intervals", variant: "standard", reps, repM: repKm * 1000, recover: "jogs" });
    } else {
      addS(q.dayOffset, "TEMPO",
        Math.min(maxQ * 0.85, q.minutes * 60 / tmpo * 0.8),
        "Tempo run — " + fmt.pace(tmpo) + "/km, strong and controlled", tmpo,
        { kind: "tempo", variant: "strong" });
    }
  });
}

// Hansons-style cumulative fatigue: a capped, steady long run; two spaced
// "something of substance" days (speed/strength intervals + a goal-pace tempo
// that grows with the ramp); every other day moderate easy volume that fills
// most of its time budget — frequency over single-session heroics.
function composeHansons(c: WeekCtx) {
  const { w, N, phase, isBase, isTaper, rampFrac, addS, dist } = c;
  const { easy, tmpo, intv, long } = c.paces;
  addS(c.longSess.dayOffset, "LONG", c.longKm,
    "Long run — steady, moderate effort at " + fmt.pace(long) + "/km", long,
    { kind: "long", variant: "steadyModerate" });

  const sosDays = pickHardDays(
    c.qualSessions.map(q => q.dayOffset), c.longSess.dayOffset, 2);

  c.qualSessions.forEach(q => {
    const maxQ = q.minutes * 60 / easy;
    const slot = sosDays.indexOf(q.dayOffset);
    // Easy volume ramps from a gentle start toward ~90% of the day's budget, in step with the long-run ramp (inside the 1.3x rule).
    // The floor raises the start but never so far that no ramp is left: fatigue is built by the climb, not by opening at the ceiling.
    const easyStart = Math.max(3, Math.min(c.easyFloor, maxQ * 0.6));
    const easyFill = Math.min(maxQ * 0.9, c.longKm * 0.85,
      easyStart + Math.max(0, maxQ * 0.9 - easyStart) * rampFrac);

    if (isTaper) {
      // First taper week keeps one short goal-pace tempo (its dates are ≥15
      // days out — clear of the validator's 7-day no-tempo window); the final
      // two weeks are all easy.
      if (slot === 1 && w === N - 3) {
        addS(q.dayOffset, "TEMPO", Math.min(maxQ * 0.85, 5),
          "Tempo — short, at goal race pace " + fmt.pace(tmpo) + "/km", tmpo,
          { kind: "tempo", variant: "goalPaceShort" });
      } else {
        addS(q.dayOffset, "EASY", Math.min(maxQ, Math.max(2, 4 - (w - (N - 3)) * 0.5)),
          "Easy run — relaxed aerobic effort", easy,
          { kind: "easy", variant: "relaxed" });
      }
      return;
    }
    if (isBase || slot === -1) {
      addS(q.dayOffset, "EASY", easyFill, "Easy run — relaxed aerobic effort", easy,
        { kind: "easy", variant: "relaxed" });
      return;
    }
    if (slot === 0) {
      // Speed early, strength (near goal pace) once the peak phase starts.
      // Reps/sets derive from the day's budget so desc and km agree.
      if (phase === "PEAK") {
        const sets = maxQ * 0.85 >= 10 ? 3 : 2;
        addS(q.dayOffset, "INTERVALS", sets * 3 + 1,
          "Strength — " + sets + "x3km at goal pace minus 10s (" + fmt.pace(Math.max(1, tmpo - 10))
            + "/km) + 1km jog recovery", Math.max(1, tmpo - 10),
          { kind: "intervals", variant: "strength", reps: sets, repM: 3000, recover: "1kmJog", offsetSec: 10 });
      } else {
        const reps = Math.max(4, Math.min(8, Math.floor((maxQ * 0.85 - 1.5) / 0.6)));
        addS(q.dayOffset, "INTERVALS", reps * 0.6 + 1.5,
          "Speed — " + reps + "x600m at " + fmt.pace(intv) + "/km + 90s jog recovery", intv,
          { kind: "intervals", variant: "speed", reps, repM: 600, recover: "90sJog" });
      }
    } else {
      // The signature Hansons tempo: goal race pace, growing with the ramp,
      // capped at ~30% of race distance and the day's time budget.
      const tempoTarget = Math.min(q.minutes * 60 / tmpo * 0.85, 0.3 * dist);
      const km = Math.min(tempoTarget, 6 + Math.max(0, tempoTarget - 6) * rampFrac);
      addS(q.dayOffset, "TEMPO", km,
        "Tempo — at goal race pace " + fmt.pace(tmpo) + "/km, steady", tmpo,
        { kind: "tempo", variant: "goalPace" });
    }
  });
}

const COMPOSERS: Record<StyleId, (c: WeekCtx) => void> = {
  balanced: composeBalanced,
  polarized: composePolarized,
  runwalk: composeRunwalk,
  lowfreq: composeLowfreq,
  hansons: composeHansons,
};

type OpenSessionPlan = {
  weeks?: { weekNumber: number; sessions?: { id: string; date: string; type?: string; done?: boolean; skipped?: boolean }[] }[];
};

// Prefill for logging a plan session by hand (the "Record" buttons that open the manual form).
// A cross-training session's `km` is SYNTHETIC (the coach validator rejects km <= 0), so passing it through would contaminate
// volume, pace and PBs; its *duration* is the real prescription, so prefill that. See docs/indoor-sessions.md.
type CrossSession = { type: string; sd?: SessionSd };

// The indoor recorder's activity for a coach-converted cross-training day; a swim
// has none — the phone stays out of the pool.
export function sessionRecorderActivity(s: CrossSession): RunActivity | undefined {
  const a = s.sd?.kind === "crossActivity" ? s.sd.activity : undefined;
  return a && a !== "swim" ? a : undefined;
}

// Whether "Start run" means anything for this session (false only for a swim).
export const canRecordSession = (s: CrossSession) =>
  !(s.sd?.kind === "crossActivity" && s.sd.activity === "swim");

// The row's "how much" line: a cross-training day's real prescription is its
// minutes, not its synthetic km (see planSessionPrefill).
export function sessionMeta(s: CrossSession & { km?: number | string; pace?: number | null }): string {
  if (isCrossTraining(s) && s.sd?.minutes) return fmt.mins(s.sd.minutes);
  return s.km + " km · ~" + estMin(Number(s.km), s.pace ?? 0) + " · " + fmt.pace(s.pace) + "/km";
}

export function planSessionPrefill(
  s: { id: string; date: string; type: string; km?: number | string; pace?: number; sd?: SessionSd },
  wNum: number,
) {
  // The whole row rides along, not just its ids: the log form re-checks the
  // pairing against what the runner types (src/utils/sessionMatch.ts).
  const base = { date: s.date, type: s.type, session: { ...s, wNum } };
  if (!isCrossTraining(s))
    return { ...base, km: Number(s.km), pace: s.pace };
  const activity = s.sd?.kind === "crossActivity" ? sessionRecorderActivity(s) ?? "other" : undefined;
  return { ...base, ...(s.sd?.minutes ? { durationSec: s.sd.minutes * 60 } : {}), ...(activity ? { activity } : {}) };
}

// First not-done, not-skipped, non-RACE session on a date, so a run logged that day can auto-tick it via LogView's onSaved.
// Returns {wNum, sId} or null. Pure. `opts.crossTraining` true/false restricts to the cross-training/running day; omitted =
// either (the import-review toast). See docs/indoor-sessions.md.
export function findOpenPlanSession(
  plan: OpenSessionPlan | null | undefined,
  date: string,
  opts: { crossTraining?: boolean } = {},
): { wNum: number; sId: string } | null {
  if (!plan?.weeks || !date) return null;
  for (const w of plan.weeks) {
    for (const s of w.sessions || []) {
      if (s.date !== date || s.type === "RACE" || s.done || s.skipped) continue;
      if (opts.crossTraining != null && isCrossTraining(s) !== opts.crossTraining) continue;
      return { wNum: w.weekNumber, sId: s.id };
    }
  }
  return null;
}

// ── Week windows ────────────────────────────────────────────────────────────
// A plan week owns [startDate, startDate + 7), elapsed once that span ends. The predicate lives with the edge functions (the
// coach reads it server side); this is a Date-taking adapter, not a second copy (two copies disagreed by a day in non-UTC zones).
type WeekWindow = { startDate?: string };

// Named type rather than the untyped import binding: a bare `@ts-expect-error`
// import lands as `any`, so a signature change in weeks.ts would compile clean
// here and silently mis-split past from upcoming. Same pattern as planStyles.ts.
const weeks = sharedWeeks as { isElapsedWeek: (w: WeekWindow, today?: string) => boolean };

export const startOfDay = (d: Date) => { const c = new Date(d); c.setHours(0, 0, 0, 0); return c; };
export const startOfToday = () => startOfDay(new Date());
export const weekStart = (w: WeekWindow) => new Date((w.startDate || "") + "T00:00:00");
export const isElapsedWeek = (w: WeekWindow, today: Date = startOfToday()) =>
  weeks.isElapsedWeek(w, ymd(today));

// A training session's id (w{n}d{dOff}) names a SLOT in the plan grid, not a
// day — buildPlan mints the same "w2d4" for week 2 / offset 4 whatever date
// that lands on. The race ids (race, race-{editionId}) name a race rather than
// a grid position, so they survive their own date moving.
const isSlotId = (id: string) => /^w\d+d\d+$/.test(id);

// How much already-lived history a rebuild keeps. Without a cap a plan rebuilt
// every few weeks for a year accumulates every week it ever had, in the synced
// blob and in the coach's context; eight weeks is about a training block.
const KEEP_HISTORY_WEEKS = 8;

// Retained history keeps its ids out of the rebuilt plan's way: buildPlan numbers weeks from 1, so an old "w1d2" and a fresh
// one would collide (coach DUPLICATE_ID, shared React key). Applied once; a re-carry doesn't stack another prefix.
export const HISTORY_ID_PREFIX = "past-";
const historyId = (id: string) => id.startsWith(HISTORY_ID_PREFIX) ? id : HISTORY_ID_PREFIX + id;

// A done flag may legitimately sit a little ahead of today — ticking Saturday's
// long run off on Thursday is a supported gesture (PlanSessionRow's toggle has
// no date guard). Weeks ahead is not an early tick: that's the slot-id smear
// this function used to cause, so heal it instead of carrying it forward.
const DONE_LOOKAHEAD_DAYS = 7;

// The stored session shape from types.ts, not this file's builder-local
// `PlanSession` (declared near the top) — only the stored one carries `skipped`.
type StoredSession = Plan["weeks"][number]["sessions"][number];
type StoredWeek = Plan["weeks"][number];
type Carried = { flag: PlanProgress; type: string };

// Re-apply done/skipped/runId from an old plan onto a new one. Pure. Modes: "coach" (proposal derived from the live plan: ids are
// identity) and "rebuild" (fresh slot ids, so match by calendar date; id-matching once smeared progress onto the wrong days).
// Rebuilds also PREPEND the weeks the new plan doesn't reach (history block below). `mode` is required on purpose: a
// defaulting caller would silently get date matching plus the skipped overwrite below.
export function carryProgress(oldPlan: Plan | null, rebuilt: Plan, mode: "rebuild" | "coach"): Plan {
  if (!oldPlan) return rebuilt;
  // "Keep my plan" holds while the build-up stays steep; a rebuild that clears it drops the note.
  const np = oldPlan.horizon?.dismissed && rebuilt.horizon ? { ...rebuilt, horizon: { ...rebuilt.horizon, dismissed: true } } : rebuilt;
  const oldSessions = oldPlan.weeks.flatMap(w => w.sessions);
  const mapWeeks = (fn: (s: StoredSession) => StoredSession): Plan =>
    ({ ...np, weeks: np.weeks.map(w => ({ ...w, sessions: w.sessions.map(fn) })) });

  const cut = new Date(); cut.setHours(0, 0, 0, 0);
  cut.setDate(cut.getDate() + DONE_LOOKAHEAD_DAYS);
  const doneCutoff = ymd(cut);
  // Dropping `done` has to drop the run with it: a session left
  // `{done:false, runId:"r1"}` reads as untouched everywhere, while r1 stays
  // claimed and so is offered to no session at all — not even this one
  // (src/utils/sessionMatch.ts).
  const progressOf = (s: PlanProgress): PlanProgress => ({
    ...(s.done !== undefined && { done: s.done }), ...(s.skipped !== undefined && { skipped: s.skipped }), ...(s.runId !== undefined && { runId: s.runId }),
  });
  const carry = (s: StoredSession, f: PlanProgress) => {
    const done = !!f.done && s.date <= doneCutoff;
    return { ...s, ...f, done, runId: done ? f.runId ?? null : null };
  };

  if (mode === "coach") {
    const flags = new Map<string, PlanProgress>();
    oldSessions.forEach(s => flags.set(s.id, progressOf(s)));
    return mapWeeks(s => {
      const f = flags.get(s.id);
      if (!f) return s;
      // skipped is a union, not an overwrite: cancel_session marks skipped on
      // the PROPOSAL, which must survive this re-stamp (and a session the user
      // skipped while the chat was open survives the coach plan). done/runId
      // stay client-owned overwrites.
      const skipped = f.skipped || s.skipped;
      return { ...carry(s, f), ...(skipped !== undefined && { skipped }) };
    });
  }

  const byId = new Map<string, PlanProgress>();
  const byDate = new Map<string, Carried[]>();
  oldSessions.forEach(s => {
    const flag = progressOf(s);
    if (!isSlotId(s.id)) { byId.set(s.id, flag); return; }
    const day = byDate.get(s.date) ?? [];
    day.push({ flag, type: s.type });
    byDate.set(s.date, day);
  });

  const stamp = (s: StoredSession): StoredSession => {
    // A race id is identity: it matches its old self or nothing. Falling
    // through to the date pool here would hand a newly added race the flags of
    // the training session buildPlan's overlay just displaced — rendering the
    // race the runner only just added as cancelled.
    if (!isSlotId(s.id)) {
      const f = byId.get(s.id);
      return f ? carry(s, f) : s;
    }
    const cands = byDate.get(s.date);
    if (!cands?.length) return s;
    // buildPlan emits one session per date, so this is normally a single
    // candidate. Prefer the same type, then the same running/cross-training
    // kind, so a day that ever holds both can't cross the two. Consumed once
    // claimed, so two new sessions can't both take one old flag.
    let i = cands.findIndex(c => c.type === s.type);
    if (i < 0) i = cands.findIndex(c => isCrossTraining({ type: c.type }) === isCrossTraining(s));
    if (i < 0) i = 0;
    return carry(s, cands.splice(i, 1)[0]!.flag);
  };

  // The weeks the rebuilt plan doesn't reach (it starts on the NEXT MONDAY): carried verbatim, not re-stamped. Two bounds:
  // *Before np's start* keeps the join contiguous, including the part-run current week; *Already begun* makes a week history,
  // so an old plan whose weeks all sit in the future (race pushed back) isn't retained as though lived.
  // A race this week arrives as a part-week of its own (withRaceWeek); the old plan's current week absorbs it below.
  const raceWeek = np.weeks[0]?.leadIn && np.weeks[0].sessions.every(s => s.type === "RACE") ? np.weeks[0] : null;
  const todayStr = ymd(startOfToday());
  const absorbs = !!raceWeek && oldPlan.weeks.some(w => w.startDate === raceWeek.startDate && (w.startDate || "") <= todayStr);
  const body = absorbs ? np.weeks.slice(1) : np.weeks;
  const npStart = body[0]?.startDate || "";
  const bare = (id: string) => id.startsWith(HISTORY_ID_PREFIX) ? id.slice(HISTORY_ID_PREFIX.length) : id;
  const added = absorbs ? raceWeek!.sessions : [];
  // The current week follows the race list in both directions: a race added lands on its day (over an
  // untouched session there), and one taken off the plan leaves. Days already lived stay as they were.
  const withRaces = (w: StoredWeek): StoredWeek => {
    if (!(todayStr >= (w.startDate || "") && todayStr < plusDays(w.startDate || todayStr, 7))) return w;
    const kept = w.sessions.filter(s => {
      if (s.date < todayStr || s.done || s.runId) return true;
      if (s.type === "RACE" && bare(s.id).startsWith("race-")) return false;
      return !added.some(r => r.date === s.date);
    });
    // Re-added on its day, unless that day's race is already settled; a skip the runner made stays.
    const fresh = added.filter(r => !kept.some(s => bare(s.id) === r.id && s.date === r.date))
      .map(r => w.sessions.some(s => s.skipped && bare(s.id) === r.id && s.date === r.date) ? { ...r, skipped: true } : r);
    // A race moved within the week leaves its lived day behind: that one takes a dated id, so the two never share one.
    const settled = kept.map(s => fresh.some(r => bare(s.id) === r.id) ? { ...s, id: `${s.id}@${s.date}` } : s);
    return { ...w, sessions: [...settled, ...fresh].sort((a, b) => a.date.localeCompare(b.date)) };
  };
  const history = (npStart
    ? oldPlan.weeks.filter(w => (w.startDate || "") < npStart && (w.startDate || "") <= todayStr)
    : [])
    .slice(-KEEP_HISTORY_WEEKS)
    .map(w => withRaces({ ...w, sessions: w.sessions.map(s => ({ ...s, id: historyId(s.id) })) }))
    // A part-week that only ever held a race, once that race is off the plan.
    .filter((w, i) => !(i === 0 && w.leadIn && !w.sessions.length));

  // Renumber across the join so "week n of m", overdueByWeek's keys and the
  // coach's week_number tools all address the merged plan coherently.
  return { ...np, weeks: [...history, ...body.map(w => ({ ...w, sessions: w.sessions.map(stamp) }))]
    .map((w, i) => ({ ...w, weekNumber: i + 1 })) };
}

// ── Open plans ───────────────────────────────────────────────────────────────

// buildPlan anchors week 1 here: today when it is a Monday, else the next one.
export function nextMondayYmd(now: Date = new Date()): string {
  const d = startOfDay(now);
  const dow = d.getDay();
  d.setDate(d.getDate() + (dow === 1 ? 0 : dow === 0 ? 1 : (8 - dow) % 7));
  return ymd(d);
}

export const weeksBetween = (from: string, to: string) => Math.round(daysBetween(from, to) / 7);

// The first date after the plan's last week.
export const planEndYmd = (plan: Plan | null | undefined): string | null => {
  const last = plan?.weeks?.[plan.weeks.length - 1];
  return last?.startDate ? plusDays(last.startDate, 7) : null;
};

// Append the weeks `built` adds past the end of an open plan. Append-only: the runner's edits and ticks survive, and `built`
// (made with the plan's blockOffset) is read only from the plan's end on. Weeks are renumbered after the last, slot ids
// re-minted, collisions suffixed (DUPLICATE_ID otherwise). Pure.
export function extendOpenPlan(plan: Plan, built: Pick<Plan, "weeks">): Plan {
  const end = planEndYmd(plan);
  if (!end) return plan;
  const fresh = built.weeks.filter(w => (w.startDate || "") >= end && w.phase !== "RECOVERY");
  if (!fresh.length) return plan;
  const taken = new Set(plan.weeks.flatMap(w => w.sessions.map(s => s.id)));
  const last = plan.weeks[plan.weeks.length - 1]!;
  const added = fresh.map((w, i) => {
    const weekNumber = last.weekNumber + i + 1;
    return { ...w, weekNumber, sessions: w.sessions.map(s => {
      let id = isSlotId(s.id) ? "w" + weekNumber + "d" + (new Date(s.date + "T00:00:00").getDay() + 6) % 7 : s.id;
      while (taken.has(id)) id += "x";
      taken.add(id);
      return { ...s, id };
    }) };
  });
  const through = plusDays(added[added.length - 1]!.startDate || end, 6);
  return { ...plan, weeks: [...plan.weeks, ...added], goal: { ...(plan.goal as PlanGoal), extendedThrough: through } };
}
