import { stretchSuggestion, type StretchLogEntry } from "./stretchSuggest";
import { routineVariant } from "../stretch/routines";
import { routineMinutes } from "./stretchEngine";
import { reminderId } from "./sessionReminders";
import { ymd } from "./format";
import type { Plan, Run, SettingsState } from "../types";

// The morning after a long run: one notification offering recovery mobility (docs/motivation.md,
// Part 3). Fixed time, not the training-reminder time, which is usually an evening.
export const STRETCH_REMINDER_HOUR = 8;
export const STRETCH_REMINDER_MIN = 30;

export type StretchReminder = { id: number; at: Date; min: number; race: boolean };

// On only as an explicit opt-in, and never when stretching suggestions are off altogether.
export const stretchRemindersOn = (s: Pick<SettingsState, "stretchReminders" | "stretchSuggest">) =>
  s.stretchReminders === true && s.stretchSuggest !== false;

// The next morning (this one, if 08:30 is still ahead, else tomorrow's) on which Home would suggest
// recovery mobility. Asks stretchSuggestion AS OF that morning, so the rule has one definition.
export function stretchReminderDue(args: {
  runs: Run[]; plan: Plan | null; log: StretchLogEntry[]; now: Date; dismissedOn?: string | undefined;
}): StretchReminder | null {
  const { now, ...rest } = args;
  for (const plus of [0, 1]) {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + plus, STRETCH_REMINDER_HOUR, STRETCH_REMINDER_MIN);
    if (at.getTime() <= now.getTime()) continue;
    const s = stretchSuggestion({ ...rest, now: at });
    if (s?.routine === "recovery") {
      return { id: reminderId("stretch:" + ymd(at)), at, min: routineMinutes(routineVariant("recovery", s.variant)), race: s.race };
    }
  }
  return null;
}
