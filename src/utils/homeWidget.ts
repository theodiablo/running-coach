import { currentLocaleTag, dayName, t } from "../i18n";
import { isCrossTraining } from "../types";
import type { Participation, Plan, PlanSession, Run, SettingsState } from "../types";
import { addDays, estMin, fmt } from "./format";
import { effectiveMaxHR, sessionHR } from "./hr";
import { WIDGET_LINES, WIDGET_PAYLOAD_VERSION } from "./homeWidgetTypes";
import type {
  WidgetDay, WidgetEntry, WidgetLine, WidgetPayload, WidgetStat, WidgetTint, WidgetUpcoming,
} from "./homeWidgetTypes";
import { overdueSessions } from "./overdue";
import { canRecordSession } from "./plan";
import { daysBetween } from "./raceTargets";
import { isTrainingRun, runsLeft } from "./runsLeft";
import { reminderId, sessionRungs } from "./sessionReminders";
import { parseRepsRaw } from "./sessionSteps";

// The one author of the widget's text, pure and clock-free (docs/home-widget.md, "How it is built").

export type WidgetInput = {
  plan: Plan | null;
  runs: readonly Run[];
  settings: SettingsState;
  today: string;
  since?: string;
  imports?: boolean;
  why?: string;
  seed?: number;
  // Names a race and its own goal; the main race's goal is settings.goalSec.
  participations?: readonly Participation[];
};

export const WIDGET_DAYS = 28;
const AFTER_CYCLES = 4;
// A longer reason makes too long a title on the small widget; the smaller ask still quotes it.
const REASON_TITLE_MAX = 45;
// A longer race name wraps beside the Start button, which the widget then drops; "Race" stands in.
const RACE_NAME_MAX = 20;
// Any fixed day: it only numbers the days of the come-back rotation.
const ROTATION_ANCHOR = "2026-01-05";

type SessionType = "EASY" | "LONG" | "TEMPO" | "INTERVALS" | "WALK" | "OTHER" | "RACE";

const TINTS: Record<SessionType, WidgetTint> = {
  EASY: "easy", LONG: "long", TEMPO: "tempo", INTERVALS: "intervals", WALK: "walk", OTHER: "other", RACE: "race",
};
const EFFORT: Record<SessionType, number> = {EASY: 2, LONG: 2, TEMPO: 4, INTERVALS: 5, WALK: 1, OTHER: 2, RACE: 4};
const PLAN_LINES: readonly WidgetLine[] = ["stillYourPlan", "planFits", "tooMuchPlan"];

const typeOf = (type: string | undefined): SessionType => (type && type in TINTS ? type as SessionType : "EASY");
const kindName = (type: string | undefined) => t("widget.kinds." + typeOf(type));
const capital = (s: string) => s.charAt(0).toLocaleUpperCase(currentLocaleTag()) + s.slice(1);
const dateOf = (date: string) => new Date(date + "T12:00:00");
const weekday = (date: string) => dateOf(date).toLocaleDateString(currentLocaleTag(), {weekday: "long"});
const dayOrTomorrow = (from: string, date: string) => daysBetween(from, date) === 1 ? t("widget.tomorrow") : weekday(date);
const untouched = (s: PlanSession) => !s.done && !s.skipped;
const mod = (n: number, m: number) => ((n % m) + m) % m;

// Catalogue labels end in the edition's year ("Behobia 2027"), which the widget has no room for.
const raceName = (label: unknown) => {
  const bare = String(label ?? "").trim().replace(/\s+\d{4}$/, "");
  return bare.length <= RACE_NAME_MAX ? bare : "";
};

// The session a widget tap starts: the one the widget shows for that day.
export const widgetStartSession = <S extends PlanSession>(sessions: readonly S[], date: string): S | undefined => {
  const todo = sessions.filter(s => s.date === date && !s.done && !s.skipped);
  return todo.find(s => s.type === "RACE") ?? todo.find(s => s.type !== "OTHER") ?? todo[0];
};

const kmText = (km: number | string | null | undefined) => (Number(km) > 0 ? fmt.km(km) + " km" : "");

const durationText = (s: PlanSession) =>
  isCrossTraining(s) && s.sd?.minutes ? fmt.mins(s.sd.minutes) : estMin(Number(s.km) || 0, Number(s.pace) || 0);

// Cross-training's km is a running equivalent, so its time is what gets shown.
const sizeText = (s: PlanSession) =>
  (isCrossTraining(s) && s.sd?.minutes ? "" : kmText(s.km)) || durationText(s);

const sessionText = (s: PlanSession) => {
  const name = kindName(s.type);
  const size = sizeText(s);
  return size ? name + " · " + size : name;
};

// The reminders' quoting rule: the copy closes the quote with a full stop of its own.
const youSaid = (why: string) => {
  const said = why.trim().replace(/[.!?…\s]+$/, "");
  return said ? t("reminders.notif.youSaid", {why: said}) : "";
};

function shuffled<T>(items: readonly T[], key: string): T[] {
  let a = reminderId(key);
  const random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function lineFor(date: string, seed: number, hasWhy: boolean): WidgetLine {
  const pool = WIDGET_LINES.filter(l => hasWhy || l !== "reason");
  const n = pool.length;
  const day = daysBetween(ROTATION_ANCHOR, date);
  const cycle = Math.floor(day / n);
  const order = shuffled(pool, seed + ":" + cycle);
  // No line two days running across a reshuffle.
  if (order[0] === shuffled(pool, seed + ":" + (cycle - 1))[n - 1]) [order[0], order[1]] = [order[1]!, order[0]!];
  return order[mod(day, n)]!;
}

function comeBack(date: string, seed: number, quote: string): WidgetEntry {
  const line = lineFor(date, seed, !!quote);
  const changes = PLAN_LINES.includes(line);
  const target = changes ? "changePlan" : "start";
  const support = line === "reason" ? "" : t("widget.lines." + line + ".support", {defaultValue: ""});
  return {
    state: "comeback", line, tint: "plum", label: t("widget.labels.today"),
    title: line === "reason" ? quote : t("widget.lines." + line + ".title"),
    ...(support && {kind: support}),
    cta: t(changes ? "widget.cta.changePlan" : "widget.cta.start"), ctaTarget: target, target,
  };
}

const smallAsk = (label: string, quote: string): WidgetEntry => ({
  state: "small", tint: "plum", label, title: t("widget.small.title"), kind: t("widget.small.kind"),
  ...(quote && {phrase: quote}), cta: t("widget.cta.start"), ctaTarget: "start", target: "start",
});

const noPlan = (): WidgetEntry => ({
  state: "noplan", tint: "rest", label: t("widget.labels.app"), title: t("widget.noplan"), target: "home",
});

// Past the plan's last session: not a newcomer, so no "first week".
const finished = (): WidgetEntry => ({
  state: "noplan", tint: "rest", label: t("widget.labels.app"), title: t("widget.finished.title"),
  kind: t("widget.finished.kind"), target: "home",
});

const stale = (): WidgetEntry => ({
  state: "stale", tint: "rest", label: t("widget.labels.app"), title: t("widget.stale"), target: "home",
});

// The spot under the number: heart rate once recorded, pace once tracked, else how it should feel.
function spot(s: PlanSession, title: string, runs: readonly Run[], settings: SettingsState, today: string) {
  const type = typeOf(s.type);
  const reps = type !== "INTERVALS" ? null
    : s.sd?.reps && s.sd.repM ? {count: s.sd.reps, m: s.sd.repM} : parseRepsRaw(s.desc || "");
  const duration = durationText(s);
  const caption = duration && duration !== title ? duration : "";
  const band = runs.slice(0, 10).some(r => r.hr)
    ? sessionHR(type, {maxHR: effectiveMaxHR(settings, dateOf(today)), restHR: settings.restHR})
    : null;
  const pace = Number(s.pace) || 0;
  let first: WidgetStat;
  let effort: number | undefined;
  if (band) first = {value: band.lo + "–" + band.hi + " bpm", caption: t("widget.zone." + type)};
  else if (type !== "OTHER" && pace > 0 && runs.some(r => r.source === "gps")) {
    const text = reps ? t("widget.intervals.fast") : caption;
    first = {value: fmt.pace(pace) + " /km", ...(text && {caption: text})};
  } else {
    first = {value: t("widget.feel." + type), ...(caption && {caption})};
    effort = EFFORT[type];
  }
  const stats = reps ? [first, {value: t("widget.intervals.jog"), caption: t("widget.intervals.between")}] : [first];
  const structure = reps
    ? t("widget.intervals.title", {reps: reps.count, dist: reps.m % 1000 === 0 ? reps.m / 1000 + " km" : reps.m + " m"})
    : "";
  return {stats, effort, structure};
}

export function buildWidgetPayload(input: WidgetInput): WidgetPayload {
  const {plan, settings, today, since, imports = false, seed = 0, participations = []} = input;
  const why = (input.why ?? "").trim();
  const quote = youSaid(why);
  const poolQuote = why.length > REASON_TITLE_MAX ? "" : quote;
  const runs = input.runs.slice().sort((a, b) => b.date.localeCompare(a.date));
  const sessions = (plan?.weeks ?? []).flatMap(w => w.sessions).filter(s => !!s.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const rungs = sessionRungs(plan, {runs, since, today, imports});
  const first = sessions[0]?.date ?? "";
  const last = sessions[sessions.length - 1];
  const lastTraining = sessions.filter(s => s.type !== "RACE").pop();
  const afterFrom = addDays(today, WIDGET_DAYS);

  // No "Start run" for a session the phone can't record (a swim).
  const startCta = (s: PlanSession): Pick<WidgetEntry, "cta" | "ctaTarget"> =>
    canRecordSession(s) ? {cta: t("widget.cta.start"), ctaTarget: "start"} : {};

  const upcomingAfter = (date: string): WidgetUpcoming[] =>
    sessions.filter(s => untouched(s) && s.date > date).slice(0, 2).map(s => ({
      day: capital(dayName((dateOf(s.date).getDay() + 6) % 7)), text: sessionText(s), tint: TINTS[typeOf(s.type)],
    }));

  const footerFor = (date: string): string => {
    const left = runsLeft(plan, date);
    if (left?.count) return t("widget.footer.runsLeft", {count: left.count});
    const weeks = plan?.weeks ?? [];
    const week = weeks.filter(w => w.startDate && w.startDate <= date).pop() ?? weeks[0];
    return week ? t("widget.footer.week", {week: week.weekNumber, total: weeks[weeks.length - 1]!.weekNumber}) : "";
  };

  const largeExtras = (date: string) => {
    const upcoming = upcomingAfter(date);
    const footer = footerFor(date);
    const left = runsLeft(plan, date)?.count;
    return {...(upcoming.length && {upcoming}), ...(footer && {footer}), ...(left && {runsLeft: left})};
  };

  const doneEntry = (date: string): WidgetEntry | null => {
    const todays = runs.filter(r => r.date === date);
    const running = todays.find(r => !isCrossTraining(r));
    // Cross-training alone must not hide a running session still to do today.
    if (!running && sessions.some(s => s.date === date && untouched(s) && !isCrossTraining(s))) return null;
    const run = running ?? todays[0];
    const session = sessions.find(s => s.date === date && s.done);
    if (!run && !session) return null;
    const type = typeOf(run?.type ?? session?.type);
    const cross = run ? isCrossTraining(run) : type === "OTHER";
    const isFirst = !!run && !cross && runs.length === 1;
    const minutes = run?.durationSec ? fmt.mins(Math.max(1, Math.round(run.durationSec / 60))) : "";
    const title = (run ? kmText(run.km) || minutes : session && sizeText(session)) || kindName(type);
    const next = sessions.find(s => untouched(s) && s.date > date);
    const seeYou = !next ? ""
      : daysBetween(date, next.date) === 1 ? t("widget.done.seeYouTomorrow") : t("widget.done.seeYou", {day: weekday(next.date)});
    const phrase = [isFirst ? t("widget.done.firstPhrase") : "", seeYou].filter(Boolean).join(" ");
    return {
      state: "done", tint: TINTS[type], label: t("widget.labels.today"), title,
      kind: t(isFirst ? "widget.done.firstKind" : cross ? "widget.done.otherKind" : "widget.done.kind"),
      ...(phrase && {phrase}), target: "home",
    };
  };

  // The race's name, the runner's own goal, and the training behind it: never a projected time.
  const raceEntry = (race: PlanSession, date: string): WidgetEntry => {
    const part = race.editionId ? participations.find(p => p.editionId === race.editionId) : undefined;
    const km = Number(race.km) || 0;
    const goal = Number(race.id === "race" ? settings.goalSec : part?.goalSec) || 0;
    const banked = sessions.filter(s => s.done && isTrainingRun(s) && s.date < date).length;
    const bank = banked ? t("widget.race.banked", {count: banked}) : "";
    // Without a goal the bank takes its spot, so the footer falls back to the week.
    const stats: WidgetStat[] = goal > 0
      ? [{value: t("widget.race.goal", {time: fmt.dur(goal)}), ...(km > 0 && {caption: fmt.pace(goal / km) + " /km"})}]
      : bank ? [{value: bank}] : [];
    const pool = t("widget.race.phrases", {returnObjects: true}) as string[];
    const upcoming = upcomingAfter(date);
    const footer = (goal > 0 && bank) || footerFor(date);
    return {
      state: "race", tint: "race", label: t("widget.labels.raceDay"),
      title: kmText(race.km) || kmText(settings.distanceKm) || kindName("RACE"),
      kind: raceName(part?.label) || kindName("RACE"), ...(stats.length && {stats}),
      phrase: pool[reminderId(race.id + date) % pool.length]!, ...startCta(race),
      ...(upcoming.length && {upcoming}), ...(footer && {footer}), target: "home",
    };
  };

  const entryFor = (date: string): WidgetEntry => {
    if (!last) return noPlan();
    if (date > last.date) return finished();
    const dated = sessions.filter(s => s.date === date);
    if (date === today) {
      const done = doneEntry(date);
      if (done) return done;
      if (dated.length && dated.every(s => !untouched(s)) && dated.some(s => s.skipped)) {
        const next = sessions.find(s => untouched(s) && s.date > date);
        return {
          state: "skipped", tint: "rest", label: t("widget.labels.today"),
          title: next ? t("widget.skipped.titleNext", {day: dayOrTomorrow(date, next.date)}) : t("widget.skipped.title"),
          ...(next && {kind: sessionText(next)}), target: "home",
        };
      }
    }
    const race = dated.find(s => s.type === "RACE" && untouched(s));
    if (race) return raceEntry(race, date);

    const todo = dated.filter(s => s.type !== "RACE" && untouched(s));
    const session = todo.find(s => s.type !== "OTHER") ?? todo[0];
    const next = session ?? sessions.find(s => s.type !== "RACE" && untouched(s) && s.date >= date);
    // With only the race (or nothing) ahead, the last training session's rung still holds.
    const standing = rungs.get((next ?? lastTraining ?? last).id) ?? "normal";
    const comingBack = standing === "drift" || standing === "quiet";

    if (session) {
      if (standing === "small" && isTrainingRun(session))
        return smallAsk(t("widget.labels.today"), quote);
      if (comingBack) return comeBack(date, seed, poolQuote);
      const type = typeOf(session.type);
      const size = sizeText(session) || kindName(type);
      const {stats, effort, structure} = spot(session, size, runs, settings, today);
      const lastBeforeRace = isTrainingRun(session) && runsLeft(plan, date)?.count === 1;
      const pool = t("widget.phrases." + (lastBeforeRace ? "last" : type), {returnObjects: true}) as string[];
      return {
        state: "run", tint: TINTS[type], label: t("widget.labels.today"), title: structure || size, kind: kindName(type),
        stats, ...(effort && {effort}), phrase: pool[reminderId(session.id) % pool.length]!,
        ...startCta(session), ...largeExtras(date), target: "home",
      };
    }

    if (date < first) {
      return {
        state: "preplan", tint: "rest", label: t("widget.labels.today"),
        // A week or more out, a bare weekday would read as this week's.
        title: daysBetween(date, first) < 7 ? t("widget.preplan.title", {day: weekday(first)})
          // Some short months end in a full stop already.
          : t("widget.preplan.titleDate", {date: fmt.sht(first).replace(/\.$/, "")}),
        phrase: t("widget.preplan.phrase"), target: "home",
      };
    }
    if (standing === "small")
      return smallAsk(next ? capital(weekday(next.date)) : t("widget.labels.today"), quote);
    if (comingBack) return comeBack(date, seed, poolQuote);

    // With imports a later day can't know what stayed untouched.
    const open = date === today || !imports ? overdueSessions(plan, new Date(date + "T00:00:00"))[0] : undefined;
    if (open) {
      const type = typeOf(open.type);
      return {
        state: "open", tint: TINTS[type], label: t("widget.labels.stillOpen"), amber: true,
        title: sizeText(open) || kindName(type), kind: kindName(type),
        // Short value first: a small widget keeps it and drops the caption.
        stats: [{value: daysBetween(open.date, date) < 7
          ? t("widget.open.from", {day: weekday(open.date)}) : t("widget.open.lastWeek"), caption: t("widget.open.today")}],
        ...startCta(open), ...largeExtras(date), target: "home",
      };
    }
    return {
      state: "rest", tint: "rest", label: t("widget.labels.restDay"), title: t("widget.rest.title"),
      ...(next && {kind: t("widget.rest.next", {day: weekday(next.date), session: sessionText(next)})}),
      ...largeExtras(date), target: "home",
    };
  };

  const days: WidgetDay[] = Array.from({length: WIDGET_DAYS}, (_, i) => {
    const date = addDays(today, i);
    return {date, ...entryFor(date)};
  });

  let after: WidgetEntry[];
  if (!last) after = [noPlan()];
  else if (last.date < afterFrom) after = [finished()];
  // A plan that starts past the baked days has nothing to come back to yet.
  else if (imports || first >= afterFrom) after = [stale()];
  else {
    const size = WIDGET_LINES.length - (poolQuote ? 0 : 1);
    after = Array.from({length: AFTER_CYCLES * size}, (_, i) => comeBack(addDays(afterFrom, i), seed, poolQuote));
    // The rotation wraps: keep its two ends different.
    if (after[0]!.line === after[after.length - 1]!.line) after.pop();
  }
  return {v: WIDGET_PAYLOAD_VERSION, days, afterFrom, after};
}

// The same pick the native side makes.
export function widgetEntryFor(payload: WidgetPayload, today: string): WidgetEntry {
  const day = payload.days.find(d => d.date === today);
  if (day) return day;
  const past = daysBetween(payload.afterFrom, today);
  return payload.after[past > 0 ? past % payload.after.length : 0]!;
}
