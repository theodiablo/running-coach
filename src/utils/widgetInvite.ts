import { sessionRungs } from "./sessionReminders";
import type { Plan, Run } from "../types";

type WidgetInviteInput = {
  supported: boolean;
  seen: boolean;
  // Widgets already on the home screen; null = not known.
  count: number | null;
  recorderOpen: boolean;
  runs: readonly Run[];
  plan: Plan | null;
  remindersOn: boolean;
  today: string;
  since: string;
  imports: boolean;
};

// The first release with the widget: a run logged before it means the runner had the app already.
export const WIDGET_RELEASED = "2026-12-30";
// The iPhone widget came later.
export const WIDGET_RELEASED_IOS = "2026-12-31";

// An existing runner gets the announcement sheet, a new one the quieter Home card.
export const hadAppBeforeWidget = (runs: readonly Pick<Run, "date">[], released = WIDGET_RELEASED) =>
  runs.some(r => !!r.date && r.date < released);

// Home's one-time widget invitation (docs/home-widget.md, "The invitation"): after the first run, or for a
// runner who has not started, once the reminders reach the smaller ask.
export function widgetInviteDue({ supported, seen, count, recorderOpen, runs, plan, remindersOn, today, since, imports }: WidgetInviteInput): boolean {
  if (!supported || seen || count !== 0 || recorderOpen) return false;
  if (runs.length) return true;
  if (!plan || !remindersOn) return false;
  const next = plan.weeks.flatMap(w => w.sessions)
    .filter(s => s.type !== "RACE" && !s.done && !s.skipped && !!s.date && s.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!next) return false;
  const rung = sessionRungs(plan, { runs, since, today, imports }).get(next.id);
  return rung === "small" || rung === "drift" || rung === "quiet";
}
