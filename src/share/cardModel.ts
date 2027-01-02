// What each share card style shows, and which style the builder pre-selects.
// Pure: strings are i18n keys + vars, figures go through fmt. docs/share-card.md.
import { rankRunEfforts, isPersonalBest, isFirstEffort } from "../utils/bestEfforts";
import type { EffortRank } from "../utils/bestEfforts";
import { planPhase, mainRace } from "../utils/planPhase";
import { fmt, addDays } from "../utils/format";
import { isCrossTraining, RUN_ACTIVITIES } from "../types";
import { TCLR } from "../constants";
import { CHEERS_MAX, shownCheers } from "../live/cheerCount";
import type { Participation, Plan, PlanSession, PlanWeek, Run, SettingsState } from "../types";

export type CardStyle = "route" | "number" | "week";
export type Line = { key: string; vars?: Record<string, string | number> };
export type Stat = { label: Line; value: string; unit?: string };

export type CardInput = {
  run: Run;
  runs: Run[];
  plan: Plan | null | undefined;
  settings: SettingsState;
  participations: Participation[] | null | undefined;
  today: string;
  // The finish screen's run isn't linked yet: the session the recorder was opened from.
  session?: PlanSession | null | undefined;
  // Whether routeShape found a line worth drawing (masked, unless the run is a race).
  hasRoute: boolean;
  raceLabel?: string | null;
};

const HEAD_RUN = 6;
const HEAD_PB = 3;
const HEAD_RACE = 4;

// A stable pick per run, so reopening the builder doesn't reshuffle the line.
function pick(seed: string, n: number) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return (h % n) + 1;
}

// "12 cheers", or "500+ cheers" at the cap; nothing without any (a count of cheers is not health data).
export function cheersLine(run: Run): Line | null {
  const n = shownCheers(run.cheers);
  if (n <= 0) return null;
  return n >= CHEERS_MAX ? { key: "shareCard.cheersMax" } : { key: "shareCard.cheers", vars: { count: n } };
}

const isIndoor = (run: Run) => isCrossTraining(run) || !(Number(run.km) > 0);

export function settledSession(plan: Plan | null | undefined, run: Run): PlanSession | null {
  if (!plan?.weeks || !run.id) return null;
  for (const w of plan.weeks) for (const s of w.sessions) if (s.runId === run.id && s.done) return s;
  return null;
}

// A race's course is public, so its card draws the whole line. docs/share-card.md ("Trim both ends").
export function isRaceRun({ run, plan, participations, session }: Pick<CardInput, "run" | "plan" | "participations" | "session">): boolean {
  // A race session run on another day is a jog, not the race.
  const linked = [session, settledSession(plan, run)].find(s => s && s.date === run.date);
  return String(run.type || "").toUpperCase() === "RACE" || linked?.type === "RACE"
    || (!!run.id && !!participations?.some(p => p.runId === run.id && p.status === "done"));
}

const byLongest = (a: EffortRank, b: EffortRank) => b.km - a.km;

// Every effort of this run that may be claimed in public: measured, ranked against measured times, and still
// true against the whole log (a faster hand-logged 5K still rules out "best").
export type EffortClaim = { effort: EffortRank; kind: "pb" | "first" };
export function claimedEfforts(run: Run, runs: Run[]): EffortClaim[] {
  if (isIndoor(run)) return [];
  const efforts = rankRunEfforts(run, runs, { measuredOnly: true });
  const whole = new Map(rankRunEfforts(run, runs).map(e => [e.key, e]));
  const holds = (e: EffortRank, test: (x: EffortRank) => boolean) => test(e) && !!whole.get(e.key) && test(whole.get(e.key)!);
  return efforts.flatMap((e): EffortClaim[] => holds(e, isPersonalBest) ? [{ effort: e, kind: "pb" }]
    : holds(e, isFirstEffort) ? [{ effort: e, kind: "first" }] : []);
}

export function headlineEffort(run: Run, runs: Run[]): { effort: EffortRank; kind: "pb" | "first" } | null {
  const all = claimedEfforts(run, runs);
  const best = (kind: "pb" | "first") => all.filter(c => c.kind === kind).sort((a, b) => byLongest(a.effort, b.effort))[0];
  return best("pb") ?? best("first") ?? null;
}

function currentWeek(plan: Plan, today: string): PlanWeek | null {
  return plan.weeks.find(w => !!w.startDate && w.startDate <= today && today <= addDays(w.startDate, 6)) ?? null;
}

// Week is only true to this week: an older run would sit next to this week's sessions.
export function weekAvailable(input: CardInput): boolean {
  return !!weekModel(input);
}

export function cardStyles(input: CardInput): { offered: CardStyle[]; preselected: CardStyle } {
  const week = weekAvailable(input);
  const offered: CardStyle[] = [...(input.hasRoute ? ["route" as const] : []), "number", ...(week ? ["week" as const] : [])];
  const pb = headlineEffort(input.run, input.runs)?.kind === "pb";
  const settled = !!(input.session || settledSession(input.plan, input.run));
  const preselected: CardStyle = pb ? "number" : settled && week ? "week" : input.hasRoute ? "route" : "number";
  return { offered, preselected };
}

// Heart rate is health data: on a public card only when the runner turns it on.
export function statsFor(run: Run, showPace: boolean, showHr = false): Stat[] {
  const time: Stat = { label: { key: "shareCard.stat.time" }, value: fmt.dur(run.durationSec) };
  if (isIndoor(run)) {
    return showHr && run.hr ? [time, { label: { key: "shareCard.stat.hr" }, value: String(run.hr), unit: "bpm" }] : [time];
  }
  const out: Stat[] = [{ label: { key: "shareCard.stat.distance" }, value: fmt.km(run.km), unit: "km" }, time];
  // A pace slower than 99:59 /km is a typo or a stroll logged as a run: no figure, so none to publish.
  const paceSec = run.durationSec ? Math.round(run.durationSec / Number(run.km)) : 0;
  if (showPace && paceSec && paceSec < 6000) out.push({ label: { key: "shareCard.stat.pace" }, value: fmt.pace(paceSec), unit: "/km" });
  // Only a climb the run actually recorded or was given: flat and unknown both read as nothing.
  const climb = Math.round(Number(run.elevation) || 0);
  if (climb >= 1) out.push({ label: { key: "shareCard.stat.elevation" }, value: `+${climb}`, unit: "m" });
  return out;
}

export type RouteModel = { headline: Line; pill: { dist: string; time: string } | null; stats: Stat[] };

export function routeModel(input: CardInput, showPace: boolean, showHr = false): RouteModel {
  const { run, runs } = input;
  const best = headlineEffort(run, runs);
  const pb = best?.kind === "pb" ? best.effort : null;
  const seed = String(run.id || run.date);
  return {
    // A race says so, even on a best: the pill already carries the best.
    headline: isRaceRun(input) ? { key: `shareCard.head.race.r${pick(seed, HEAD_RACE)}` }
      : pb ? { key: `shareCard.head.pb.p${pick(seed, HEAD_PB)}` } : { key: `shareCard.head.run.r${pick(seed, HEAD_RUN)}` },
    pill: pb ? { dist: `bestEfforts.dist.${pb.key}`, time: fmt.dur(pb.sec) } : null,
    stats: statsFor(run, showPace, showHr),
  };
}

export type NumberModel = {
  tag: Line | null;
  label: Line | null;
  figure: string;
  unit?: string;
  context: Line | null;
  stats: Stat[];
};

export function numberModel(input: CardInput, showPace: boolean, showHr = false): NumberModel {
  const { run, runs } = input;
  const stats = statsFor(run, showPace, showHr);
  const best = headlineEffort(run, runs);
  if (best) {
    const e = best.effort;
    const gain = best.kind === "pb" && e.gainSec && e.gainSec > 0 ? e.gainSec : null;
    return {
      tag: { key: best.kind === "pb" ? "shareCard.number.tagPb" : "shareCard.number.tagFirst" },
      label: { key: `bestEfforts.dist.${e.key}` },
      figure: fmt.dur(e.sec),
      context: gain ? { key: "shareCard.number.faster", vars: { delta: gain < 60 ? `${gain} s` : fmt.dur(gain) } } : null,
      stats,
    };
  }
  if (isIndoor(run)) {
    // An activity the key list doesn't know reads as a workout, never as a raw key.
    const act = RUN_ACTIVITIES.find(a => a === run.activity) ?? "other";
    return { tag: null, label: { key: `shareCard.activity.${act}` }, figure: fmt.dur(run.durationSec), context: null, stats };
  }
  return { tag: null, label: null, figure: fmt.km(run.km), unit: "km", context: null, stats };
}

export type DayState = "done" | "open" | "rest";
export type WeekDay = { date: string; state: DayState; isRunDay: boolean };

export type WeekModel = {
  header: { kind: "race"; title: string | null; daysToGo: number } | { kind: "block"; block: number };
  weekN: number;
  weekM: number;
  phase: Line | null;
  days: WeekDay[];
  done: number;
  planned: number;
  weekKm: number;
  // "Today" when the run is today, else its weekday (0 = Monday).
  runDay: { today: true } | { today: false; weekday: number };
  runType: Line;
  stats: Stat[];
};

export function weekModel(input: CardInput, showPace = true, showHr = false): WeekModel | null {
  const { plan, run, today } = input;
  if (!plan?.weeks?.length) return null;
  const info = planPhase({ plan, settings: input.settings, participations: input.participations, runs: input.runs }, today);
  if (!info || !(info.phase === "active" || info.phase === "raceWeek" || info.phase === "open")) return null;
  const week = currentWeek(plan, today);
  if (!week?.startDate) return null;
  const end = addDays(week.startDate, 6);
  if (run.date < week.startDate || run.date > end) return null;

  let header: WeekModel["header"], weekN: number, weekM: number;
  if (info.phase === "open") {
    const g = plan.goal;
    const per = Number(g?.blockWeeks) > 0 ? Number(g?.blockWeeks) : 4;
    const elapsed = g?.startDate ? Math.max(0, Math.floor((Date.parse(week.startDate) - Date.parse(g.startDate)) / (7 * 86400000))) : 0;
    header = { kind: "block", block: info.block };
    weekN = (elapsed % per) + 1;
    weekM = per;
  } else {
    const race = mainRace(plan, input.settings);
    if (!race) return null;
    header = { kind: "race", title: input.raceLabel ?? null, daysToGo: Math.max(0, -info.daysSince) };
    weekN = week.weekNumber;
    weekM = race.wNum;
  }

  const linked = input.session || settledSession(plan, run);
  // An unlinked run never claims the day's planned session: that dot keeps its own state.
  const days: WeekDay[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(week.startDate as string, i);
    const sess = week.sessions.filter(s => s.date === date && !s.skipped);
    const isRunDay = date === run.date;
    const state: DayState = sess.some(s => s.done) || (isRunDay && (!!linked || !sess.length)) ? "done" : sess.length ? "open" : "rest";
    return { date, state, isRunDay };
  });
  const sessions = week.sessions.filter(s => !s.skipped);
  const pending = input.session && !input.session.done && sessions.some(s => s.id === input.session?.id) ? 1 : 0;
  const weekKm = input.runs
    .filter(r => r.date >= week.startDate! && r.date <= end && !isCrossTraining(r) && r !== run && (!run.id || r.id !== run.id))
    .reduce((s, r) => s + (Number(r.km) || 0), isCrossTraining(run) ? 0 : Number(run.km) || 0);
  const raw = String(linked?.type || run.type || "").toUpperCase();
  // A type the key list doesn't know reads as "Other", never as a raw key.
  const type = !raw || raw in TCLR ? raw : "OTHER";
  return {
    header, weekN, weekM,
    phase: week.phase ? { key: `common.phases.${week.phase}` } : null,
    days,
    done: sessions.filter(s => s.done).length + pending,
    planned: sessions.length,
    weekKm: Math.round(weekKm * 10) / 10,
    runDay: run.date === today ? { today: true } : { today: false, weekday: Math.round((Date.parse(run.date) - Date.parse(week.startDate)) / 86400000) },
    // The finish screen's run isn't typed yet: no type claimed, just "today's run".
    runType: linked || input.session === undefined ? { key: `common.types.${type || "EASY"}` } : { key: "shareCard.week.run" },
    stats: statsFor(run, showPace, showHr),
  };
}
