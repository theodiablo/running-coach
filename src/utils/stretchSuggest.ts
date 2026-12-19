// When Home suggests a stretch, and which one. Derived on every render from the
// runs, the plan and the stretch log, never stored (the same rule as overdue
// sessions). At most one suggestion a day. Rules: docs/stretching.md.

import { isCrossTraining } from "../types";
import type { Plan, Run } from "../types";
import { nextVariant } from "../stretch/routines";
import type { CooldownFocus, RoutineId, VariantId } from "../stretch/routines";
import { weekKey, ymd } from "./format";

/** `variant` is absent on entries logged before routines had versions: those were the original. */
export type StretchLogEntry = { date: string; at: number; routine: RoutineId; sec: number; variant?: VariantId };

export const STRETCH_LOG_CAP = 200;

/** A cool-down after a run today, or a recovery session the day after a big one, in the version after the last one done. */
export type StretchSuggestion =
  | { routine: "cooldown"; variant: VariantId; focus: CooldownFocus; km: number }
  | { routine: "recovery"; variant: VariantId; km: number; race: boolean };

export const MIN_RUN_SEC = 15 * 60;
export const BIG_RUN_SEC = 90 * 60;
/** Metres of climb per km from which a run counts as hilly. */
export const HILLY_M_PER_KM = 15;

const HARD_TYPES = new Set(["TEMPO", "INTERVALS", "RACE"]);
const typeOf = (r: { type?: unknown }) => String(r.type ?? "").toUpperCase();

const counts = (r: Run) => !isCrossTraining(r) && (Number(r.km) || 0) > 0 && (r.durationSec ?? 0) >= MIN_RUN_SEC;

/** When a run ended, if it says when it started; null for a hand-logged run. */
function runEndMs(r: Run): number | null {
  const start = r.startedAt ? Date.parse(r.startedAt) : NaN;
  return Number.isFinite(start) ? start + (r.durationSec ?? 0) * 1000 : null;
}

export function cooldownFocus(r: Run): CooldownFocus {
  const km = Number(r.km) || 0;
  if (km > 0 && (Number(r.elevation) || 0) / km >= HILLY_M_PER_KM) return "hills";
  if (HARD_TYPES.has(typeOf(r))) return "hard";
  return "standard";
}

// A run's `date` is the day it started, so one that ran past midnight belongs to both.
const endsOn = (r: Run, day: string) => { const end = runEndMs(r); return end !== null && ymd(new Date(end)) === day; };

function hardSessionToday(plan: Plan | null, day: string): boolean {
  return !!plan?.weeks?.some(w => w.sessions.some(s =>
    s.date === day && !s.done && !s.skipped && HARD_TYPES.has(typeOf(s))));
}

export function stretchSuggestion(args: {
  runs: Run[];
  plan: Plan | null;
  log: StretchLogEntry[];
  now: Date;
  enabled?: boolean;
  dismissedOn?: string | undefined;
}): StretchSuggestion | null {
  const { runs, plan, log, now, enabled = true, dismissedOn } = args;
  const today = ymd(now);
  if (!enabled || dismissedOn === today) return null;
  const stretchedToday = log.filter(e => e.date === today);

  const ranToday = runs.filter(r => (r.date === today || endsOn(r, today)) && counts(r));
  if (ranToday.length) {
    const ends = ranToday.map(runEndMs);
    const lastEnd = ends.every(e => e !== null) ? Math.max(...(ends as number[])) : null;
    const covered = lastEnd === null ? stretchedToday.length > 0 : stretchedToday.some(e => e.at >= lastEnd);
    if (covered) return null;
    const main = ranToday.reduce((a, b) => ((b.durationSec ?? 0) > (a.durationSec ?? 0) ? b : a));
    const km = ranToday.reduce((sum, r) => sum + (Number(r.km) || 0), 0);
    return { routine: "cooldown", variant: nextVariant("cooldown", log), focus: cooldownFocus(main), km };
  }

  if (stretchedToday.length || hardSessionToday(plan, today)) return null;
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  const yesterday = ymd(y);
  const big = runs.find(r => r.date === yesterday && counts(r)
    && (typeOf(r) === "LONG" || typeOf(r) === "RACE" || (r.durationSec ?? 0) >= BIG_RUN_SEC));
  if (!big) return null;
  return { routine: "recovery", variant: nextVariant("recovery", log), km: Number(big.km) || 0, race: typeOf(big) === "RACE" };
}

/** Sessions logged since Monday: a count to show, never a streak. */
export function stretchesThisWeek(log: StretchLogEntry[], now: Date): number {
  const monday = new Date(now);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const from = ymd(monday);
  return log.filter(e => e.date >= from && e.date <= ymd(now)).length;
}

/** One Monday-to-Sunday week of the log, its sessions newest first. */
export type StretchWeek = { start: string; entries: StretchLogEntry[]; sec: number };

/** The log as weeks, newest first; weeks with nothing logged are left out, never shown as gaps. */
export function stretchWeeks(log: StretchLogEntry[]): StretchWeek[] {
  const byWeek = new Map<string, StretchLogEntry[]>();
  for (const e of log) {
    const k = weekKey(e.date);
    byWeek.set(k, [...(byWeek.get(k) ?? []), e]);
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([start, entries]) => ({
      start,
      entries: [...entries].sort((a, b) => b.at - a.at),
      sec: entries.reduce((sum, e) => sum + e.sec, 0),
    }));
}

/** Sessions, seconds and weeks covered in the last `days` (all of the log when null), for the Stats card. */
export function stretchSummary(log: StretchLogEntry[], now: Date, days: number | null): { count: number; sec: number; weeks: number } {
  const today = ymd(now);
  let from: string;
  if (days === null) from = log.reduce((m, e) => (e.date < m ? e.date : m), today);
  else { const d = new Date(now); d.setDate(d.getDate() - days); from = ymd(d); }
  const inRange = log.filter(e => e.date >= from && e.date <= today);
  const spanDays = (new Date(today + "T00:00:00").getTime() - new Date(from + "T00:00:00").getTime()) / 86400000 + 1;
  return {
    count: inRange.length,
    sec: inRange.reduce((s, e) => s + e.sec, 0),
    weeks: days === null ? Math.max(1, Math.round(spanDays / 7)) : days / 7,
  };
}

/** The stored log, keeping only well-formed entries (the blob is user-writable and restorable). */
export function readStretchLog(v: unknown): StretchLogEntry[] {
  if (!Array.isArray(v)) return [];
  return v.filter((e): e is StretchLogEntry => !!e && typeof e === "object"
    && typeof e.date === "string" && typeof e.at === "number" && typeof e.routine === "string" && typeof e.sec === "number"
    && (e.variant === undefined || typeof e.variant === "string"))
    .slice(-STRETCH_LOG_CAP);
}

export function appendStretchLog(log: StretchLogEntry[], entry: StretchLogEntry): StretchLogEntry[] {
  return [...log, entry].slice(-STRETCH_LOG_CAP);
}
