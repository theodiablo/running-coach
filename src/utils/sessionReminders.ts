import { t } from "../i18n";
import { describeSession } from "./sessionDesc";
import { estMin, ymd } from "./format";
import { mainRace } from "./planPhase";
import { daysBetween } from "./raceTargets";
import { isTrainingRun, runsLeft } from "./runsLeft";
import { raceClock, type GoalProjection } from "./goalProjection";
import type { Plan, PlanSession, SettingsState } from "../types";

// Pure scheduling math for plan-session reminders. Device-free on purpose: the
// native seam (src/notify/sessionReminders.ts) does nothing but hand this list
// to the OS scheduler, so everything that can be got wrong is testable here.

export type ReminderPrefs = {
  enabled: boolean;
  // "HH:MM", local time.
  time: string;
  // 0 = morning of the session, 1 = the evening before.
  leadDays: 0 | 1;
};

export type ReminderStage = "normal" | "small" | "drift" | "race" | "whatsNext";

// What the schedule reads besides the plan: the run log (activity resets the ladder) and the race's name.
export type ReminderContext = {
  runs?: readonly { date?: string }[] | null;
  raceName?: string | null;
  // The runner's own reason (settings.why), and where the training is heading (goalProjection).
  why?: string | null | undefined;
  projection?: GoalProjection | null | undefined;
  max?: number;
};
// The projection is baked at schedule time, so only reminders firing soon may carry it.
export const PROJECTION_LEAD_DAYS = 7;

export type ScheduledReminder = {
  id: number;
  // Which notification kind carries it (src/notify/kinds.ts), and where a tap on it leads.
  kind: "session" | "checkin";
  target: "session" | "whatsNext" | "changePlan";
  // The ladder rung it was written on (docs/motivation.md, "The ladder").
  stage: ReminderStage;
  at: Date;
  sessionId: string;
  title: string;
  // Collapsed line: type, distance, expected time. largeBody adds the session sentence.
  body: string;
  largeBody: string;
};

export const DEFAULT_REMINDER_PREFS: ReminderPrefs = {enabled: false, time: "18:00", leadDays: 1};

// Read the synced preference into the shape the scheduler wants. Absent fields
// mean "off at the defaults", which is exactly what every web session sees.
export const prefsFrom = (s: SettingsState): ReminderPrefs => ({
  enabled: !!s.sessionReminders,
  time: s.reminderTime || DEFAULT_REMINDER_PREFS.time,
  leadDays: s.reminderLeadDays === 0 ? 0 : 1,
});

// iOS keeps at most 64 pending local notifications and silently drops the rest;
// a 12-week plan carries ~48 sessions. Half the budget leaves room for anything
// else that ever schedules, and the list is re-synced on every plan change
// anyway, so the tail is never far away.
export const MAX_PENDING = 32;

// Notification ids are Java ints, so the hash is folded into 31 bits. It must be STABLE
// across launches: cancelling re-derives the id from the session id. Collisions are
// harmless (one reminder replaces another; the next sync restores it).
export function reminderId(sessionId: string): number {
  let h = 5381;
  for (let i = 0; i < sessionId.length; i++) h = ((h * 33) ^ sessionId.charCodeAt(i)) | 0;
  return Math.abs(h) & 0x7fffffff;
}

function parseTime(time: string): {hh: number; mm: number} {
  const [h, m] = String(time).split(":");
  const hh = Number(h), mm = Number(m);
  return {
    hh: Number.isFinite(hh) ? Math.min(23, Math.max(0, Math.trunc(hh))) : 18,
    mm: Number.isFinite(mm) ? Math.min(59, Math.max(0, Math.trunc(mm))) : 0,
  };
}

// When a session dated `date` should ping, in local time.
export function fireAt(date: string, prefs: ReminderPrefs): Date {
  const [y, m, d] = date.split("-").map(Number);
  const {hh, mm} = parseTime(prefs.time);
  return new Date(y!, (m || 1) - 1, (d || 1) - prefs.leadDays, hh, mm, 0, 0);
}

// The ladder's thresholds, in consecutive untouched sessions (docs/motivation.md, "The ladder").
export const SMALL_ASK_AFTER = 3;
export const CHECKIN_AFTER = 6;
export const CHECKIN_IDLE_DAYS = 14;
// One last check-in this many days before the race, if the reminders had gone quiet by then.
export const RACE_CHECKIN_DAYS = 14;
// A race name longer than this would truncate the notification title.
const RACE_NAME_MAX = 20;
// Sessions a rebuild carried over (carryProgress) belong to the plan before it.
const HISTORY_PREFIX = "past-";

type Rung = "normal" | "small" | "drift" | "quiet";

// Each session's rung, walking the plan in date order. A streak is consecutive untouched sessions
// of the current build with no run logged since; it is written ASSUMING the future stays
// untouched, since any activity opens the app and rebuilds the schedule.
function ladder(sessions: PlanSession[], lastRun: string): Map<string, Rung> {
  const rungs = new Map<string, Rung>();
  let streak = 0, start = "", crossed = false;
  for (const s of sessions) {
    // An untouched race is not a missed session; an answered one is activity like any other.
    if (s.type === "RACE" && !s.done && !s.skipped) continue;
    if (s.done || s.skipped || s.id.startsWith(HISTORY_PREFIX) || s.date <= lastRun) {
      streak = 0; crossed = false;
      rungs.set(s.id, "normal");
      continue;
    }
    // The idle-days rule waits for one smaller ask to have gone out first (a once-a-week plan).
    const due = streak >= CHECKIN_AFTER || (streak > SMALL_ASK_AFTER && daysBetween(start, s.date) >= CHECKIN_IDLE_DAYS);
    rungs.set(s.id, crossed ? "quiet" : due ? "drift" : streak >= SMALL_ASK_AFTER ? "small" : "normal");
    if (due) crossed = true;
    if (!streak) start = s.date;
    streak++;
  }
  return rungs;
}

const tipFor = (s: PlanSession): string => {
  const pool = [
    ...(t("reminders.tips.general", {returnObjects: true}) as string[]),
    ...(s.type === "LONG" ? t("reminders.tips.long", {returnObjects: true}) as string[] : []),
    ...(s.type === "TEMPO" || s.type === "INTERVALS" ? t("reminders.tips.hard", {returnObjects: true}) as string[] : []),
  ];
  // Rotated by session id, so a re-sync never changes a reminder's text.
  return pool[reminderId(s.id) % pool.length] ?? "";
};

// No pace suffix: describeSession already embeds it wherever it is meaningful,
// and appending fmt.pace unconditionally rendered "· --:--/km" on WALK, OTHER
// and any coach-authored session without one.
const youSaid = (why: string) => (why ? t("reminders.notif.youSaid", {why}) : "");

// One line on the goal. A gain first, then "on course"; a gap always has the goal beside the estimate.
function projectionLine(p: GoalProjection, left: number | null): string {
  const goal = raceClock(p.goalSec);
  if (p.gainedSec) return t("reminders.notif.gained", {count: Math.round(p.gainedSec / 60), goal});
  // Level to the minute is on course: "estimate 2:14, goal 2:14" would contradict itself.
  const est = raceClock(p.estSec);
  if (!p.over || est === goal) return t("reminders.notif.onCourse", {goal});
  const gap = t("reminders.notif.estimate", {est, goal});
  return left ? gap + " " + t("reminders.notif.closeGap", {count: left}) : gap;
}

type TextOpts = { small: boolean; race: string; why: string; projection: GoalProjection | null };

function textFor(s: PlanSession, prefs: ReminderPrefs, plan: Plan, {small, race, why, projection}: TextOpts) {
  const eve = prefs.leadDays === 1;
  const left = isTrainingRun(s) ? runsLeft(plan, s.date) : null;
  const tip = eve && isTrainingRun(s) ? "\n" + tipFor(s) : "";
  if (small && isTrainingRun(s)) {
    const still = left ? t("reminders.notif.stillTime", {count: left.count, race}) : "";
    // The collapsed line has room for one reason: theirs, when they gave one.
    const body = [t("reminders.notif.smallBody"), youSaid(why) || still].filter(Boolean).join(" ");
    const large = [t("reminders.notif.smallBody"), still, youSaid(why)].filter(Boolean).join(" ");
    return {title: t(eve ? "reminders.notif.smallTomorrow" : "reminders.notif.smallToday"), body, largeBody: large + tip};
  }
  const title = left
    ? t("reminders.notif.runsTo", {count: left.count, race, day: t(eve ? "reminders.notif.runTomorrow" : "reminders.notif.runToday")})
    : eve ? t("reminders.notif.tomorrow") : t("reminders.notif.today");
  const type = t("common.types." + s.type, {defaultValue: String(s.type)});
  const km = Number(s.km) || 0;
  const est = estMin(km, Number(s.pace) || 0);
  const body = [type, km > 0 ? km + " km" : "", est ? "~" + est : ""].filter(Boolean).join(" · ");
  const heading = projection && isTrainingRun(s) ? "\n" + projectionLine(projection, left?.count ?? null) : "";
  return {title, body, largeBody: body + "\n" + describeSession(s) + heading + tip};
}

const dayAt = (date: string, prefs: ReminderPrefs, plusDays = 0): Date => {
  const [y, m, d] = date.split("-").map(Number);
  return fireAt(ymd(new Date(y!, (m || 1) - 1, (d || 1) + plusDays + prefs.leadDays)), prefs);
};

// Every notification that should currently be pending, soonest first: the per-session reminders
// on their ladder rung, and the rare plan check-ins. Only future, untouched sessions qualify (a
// done/skipped one must never ping), so it is recomputed from the plan on every change.
export function reminderSchedule(
  plan: Plan | null,
  prefs: ReminderPrefs,
  now: Date,
  ctx: ReminderContext = {},
): ScheduledReminder[] {
  if (!prefs.enabled || !plan?.weeks?.length) return [];
  const sessions = plan.weeks.flatMap(w => w.sessions).filter(s => !!s.date).sort((a, b) => a.date.localeCompare(b.date));
  const lastRun = (ctx.runs ?? []).reduce((max, r) => (r.date && r.date > max ? r.date : max), "");
  const rungs = ladder(sessions, lastRun);
  // Catalogue labels end in the edition's year ("Behobia 2027"), which a title has no room for.
  const bare = (ctx.raceName ?? "").trim().replace(/\s+\d{4}$/, "");
  const named = bare.length <= RACE_NAME_MAX ? bare : "";
  const race = named || t("reminders.notif.raceDay");
  const ahead = (at: Date) => at.getTime() > now.getTime();
  const why = (ctx.why ?? "").trim();
  const projection = ctx.projection ?? null;
  const soon = now.getTime() + PROJECTION_LEAD_DAYS * 86400000;
  // The projection is about the race ahead: never on the recovery runs after it.
  const goalDay = mainRace(plan)?.date ?? "";
  const out: ScheduledReminder[] = [];

  for (const s of sessions) {
    if (s.done || s.skipped) continue;
    const at = fireAt(s.date, prefs);
    const rung = rungs.get(s.id) ?? "normal";
    if (!ahead(at) || rung === "quiet") continue;
    if (rung === "drift") {
      const body = t("reminders.notif.driftBody");
      out.push({id: reminderId(s.id), kind: "checkin", target: "changePlan", stage: "drift", at, sessionId: s.id,
        title: t("reminders.notif.drift"), body, largeBody: [body, youSaid(why)].filter(Boolean).join("\n")});
      continue;
    }
    const small = rung === "small";
    out.push({id: reminderId(s.id), kind: "session", target: "session", stage: small && isTrainingRun(s) ? "small" : "normal",
      at, sessionId: s.id, ...textFor(s, prefs, plan, {small, race, why, projection: at.getTime() <= soon && s.date < goalDay ? projection : null})});
  }

  // Quiet has one exception: the date still moves while the app is closed.
  const raceDate = mainRace(plan)?.date;
  if (raceDate) {
    const at = dayAt(raceDate, prefs, -RACE_CHECKIN_DAYS);
    const day = ymd(at);
    const before = sessions.filter(s => s.type !== "RACE" && s.date < day).pop();
    const rung = before && rungs.get(before.id);
    if (ahead(at) && (rung === "quiet" || rung === "drift")) {
      const key = "racecheck:" + raceDate;
      const body = t("reminders.notif.raceSoonBody");
      const largeBody = [body, youSaid(why)].filter(Boolean).join("\n");
      out.push({id: reminderId(key), kind: "checkin", target: "changePlan", stage: "race", at, sessionId: key,
        title: named ? t("reminders.notif.raceSoon", {race: named}) : t("reminders.notif.raceSoonGeneric"),
        body, largeBody});
    }
  }

  // The recovery after the race is over. It lives on the plan that carries the recovery,
  // so a new plan (the answer to it) drops it.
  const until = plan.recovery?.until;
  if (until && plan.recovery?.race) {
    // The day after the last easy day, so "your recovery is over" is true when it fires.
    const at = dayAt(until, prefs, 1 - prefs.leadDays);
    const key = "whatsnext:" + plan.recovery.race;
    if (ahead(at)) {
      const body = t("reminders.notif.whatsNextBody");
      out.push({id: reminderId(key), kind: "checkin", target: "whatsNext", stage: "whatsNext", at, sessionId: key,
        title: t("reminders.notif.whatsNext"), body, largeBody: body});
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, Math.max(0, ctx.max ?? MAX_PENDING));
}

// Short "next up" line for the settings screen, so the toggle can say what the
// user will actually receive. Null when nothing is scheduled.
export function nextReminderPreview(plan: Plan | null, prefs: ReminderPrefs, now: Date, ctx: ReminderContext = {}): Date | null {
  return reminderSchedule(plan, prefs, now, {...ctx, max: 1})[0]?.at ?? null;
}
