// The race-week "who's following you?" prompt (docs/live-sharing.md, "Race-week prompt"): which
// race it is about and whether it is spent. Pure, so the window and the spend are testable.
import { RACE_WEEK_DAYS, planPhase, type PhaseInput } from "./planPhase";
import { daysUntil, upcomingRace } from "./raceDay";
import type { SettingsState } from "../types";

export type RaceWeekTarget = { key: string; date: string; days: number };

// The runner's soonest race inside race week: the plan's own race (planPhase), or a listed participation.
export function raceWeekTarget(input: PhaseInput, today: string): RaceWeekTarget | null {
  const info = planPhase(input, today);
  const planned = info && info.phase === "raceWeek" && !info.settled
    ? { key: info.race.editionId ?? info.race.date, date: info.race.date }
    : null;
  const listed = upcomingRace(input.participations ?? [], today);
  const wishlisted = listed?.raceDate ? { key: listed.editionId ?? listed.raceDate, date: listed.raceDate } : null;
  const pick = [planned, wishlisted].filter(Boolean).sort((a, b) => a!.date.localeCompare(b!.date))[0];
  if (!pick) return null;
  const days = daysUntil(pick.date, today);
  return days <= RACE_WEEK_DAYS ? { ...pick, days } : null;
}

// Absent means never asked for this race: it reaches existing runners too (docs/live-sharing.md).
export const raceWeekLinkSpent = (settings: Pick<SettingsState, "raceLinkAsk">, key: string) =>
  settings.raceLinkAsk?.key === key;
