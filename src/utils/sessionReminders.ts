import { t } from "../i18n";
import { describeSession } from "./sessionDesc";
import { estMin, ymd } from "./format";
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

export type ScheduledReminder = {
  id: number;
  // Which notification kind carries it (src/notify/kinds.ts), and where a tap on it leads.
  kind: "session" | "checkin";
  target: "session" | "whatsNext";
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

// No pace suffix: describeSession already embeds it wherever it is meaningful,
// and appending fmt.pace unconditionally rendered "· --:--/km" on WALK, OTHER
// and any coach-authored session without one.
function textFor(s: PlanSession, prefs: ReminderPrefs) {
  const title = prefs.leadDays === 1 ? t("reminders.notif.tomorrow") : t("reminders.notif.today");
  const type = t("common.types." + s.type, {defaultValue: String(s.type)});
  const km = Number(s.km) || 0;
  const est = estMin(km, Number(s.pace) || 0);
  const body = [type, km > 0 ? km + " km" : "", est ? "~" + est : ""].filter(Boolean).join(" · ");
  return {title, body, largeBody: body + "\n" + describeSession(s)};
}

// Every reminder that should currently be pending, soonest first. Only future, untouched
// sessions qualify (a done/skipped one must never ping), so it is recomputed from the plan
// on every change rather than patched.
export function reminderSchedule(
  plan: Plan | null,
  prefs: ReminderPrefs,
  now: Date,
  max: number = MAX_PENDING,
): ScheduledReminder[] {
  if (!prefs.enabled || !plan?.weeks?.length) return [];
  const out: ScheduledReminder[] = [];
  for (const w of plan.weeks) {
    for (const s of w.sessions) {
      if (s.done || s.skipped || !s.date) continue;
      const at = fireAt(s.date, prefs);
      if (at.getTime() <= now.getTime()) continue;
      const {title, body, largeBody} = textFor(s, prefs);
      out.push({id: reminderId(s.id), kind: "session", target: "session", at, sessionId: s.id, title, body, largeBody});
    }
  }
  // The one non-session reminder: the recovery after the race is over. It lives
  // on the plan that carries the recovery, so a new plan (the answer to it) drops it.
  const until = plan.recovery?.until;
  if (until && plan.recovery?.race) {
    // The day after the last easy day, so "your recovery is over" is true when it fires.
    const [y, m, d] = until.split("-").map(Number);
    // Never the evening before: until the day after, Home still shows the recovery, not the question.
    const at = fireAt(ymd(new Date(y!, (m || 1) - 1, (d || 1) + 1)), {...prefs, leadDays: 0});
    const key = "whatsnext:" + plan.recovery.race;
    if (at.getTime() > now.getTime()) {
      const body = t("reminders.notif.whatsNextBody");
      out.push({id: reminderId(key), kind: "checkin", target: "whatsNext", at, sessionId: key, title: t("reminders.notif.whatsNext"), body, largeBody: body});
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, Math.max(0, max));
}

// Short "next up" line for the settings screen, so the toggle can say what the
// user will actually receive. Null when nothing is scheduled.
export function nextReminderPreview(plan: Plan | null, prefs: ReminderPrefs, now: Date): Date | null {
  return reminderSchedule(plan, prefs, now, 1)[0]?.at ?? null;
}
