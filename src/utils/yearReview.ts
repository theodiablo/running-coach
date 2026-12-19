// The year-in-review story's pages, derived from the runner's own log. Pure: `today` is passed in.
// No rankings, no comparison with anyone else, no streaks. docs/share-card.md.
import { claimedEfforts } from "../share/cardModel";
import { isCrossTraining } from "../types";
import type { Participation, Run } from "../types";
import { BEST_EFFORT_DISTANCES, measuredEfforts } from "./bestEfforts";
import type { BestEffortKey } from "./bestEfforts";
import { computeBadges } from "./badges";
import type { Badge } from "./badges";
import { fmt } from "./format";
import { journeyFor, timeOnTheMove } from "./journeys";
import { catalogueRaceLabel } from "./races";
import type { StretchLogEntry } from "./stretchSuggest";
import { yearStats } from "./yearStats";
import type { PeriodTotals } from "./yearStats";

export const MIN_YEAR_RUNS = 5;
export const MAX_BADGE_GLYPHS = 6;
export const MAX_RACE_NAMES = 3;

export type BestRow = { key: BestEffortKey; sec: number; kind: "pb" | "first" };
export type RaceRow = { name: string; timeSec: number | null };

export type YearPage =
  | { kind: "opener" }
  | { kind: "numbers"; km: number; runs: number; timeSec: number; activeWeeks: number; elevation: number | null }
  | { kind: "journey"; km: number; from: string; to: string; routeKm: number; times: number; time: { hours: number; days: number } | null }
  | { kind: "months"; kmByMonth: number[]; biggest: number }
  | { kind: "longest"; km: number; date: string; durationSec: number | null }
  | { kind: "bests"; rows: BestRow[] }
  | { kind: "badges"; badges: Badge[]; count: number }
  | { kind: "races"; races: RaceRow[]; count: number }
  | { kind: "summary"; totals: PeriodTotals };

export type YearReview = { year: number; totals: PeriodTotals; pages: YearPage[] };

// Dec 1-31 covers that year; Jan 1-31 the one just ended; any other day, nothing to offer.
export function yearInReviewWindow(today: string): number | null {
  const year = Number(today.slice(0, 4));
  const month = today.slice(5, 7);
  if (month === "12") return year;
  if (month === "01") return year - 1;
  return null;
}

const running = (r: Run) => !isCrossTraining(r);

// The best time of the year per distance, only where it is still the best on the log at year end.
function yearBests(inYear: Run[], upTo: Run[]): BestRow[] {
  const rows: BestRow[] = [];
  for (const { key } of BEST_EFFORT_DISTANCES) {
    let best: { run: Run; sec: number } | null = null;
    for (const run of inYear) {
      const sec = measuredEfforts(run)[key];
      if (sec != null && (!best || sec < best.sec)) best = { run, sec };
    }
    const claim = best && claimedEfforts(best.run, upTo).find(c => c.effort.key === key);
    if (claim) rows.push({ key, sec: claim.effort.sec, kind: claim.kind });
  }
  return rows;
}

// Badges the year added: on the log through 31 Dec but not on the log before 1 Jan. A race that is
// only on the list (not done) has no date it was added, so it counts on neither side.
function badgesEarned(runs: Run[], participations: Participation[], stretch: StretchLogEntry[] | null, year: number): Badge[] {
  const end = `${year}-12-31`;
  const upTo = (date: string) => ({
    runs: runs.filter(r => r.date && r.date <= date),
    parts: participations.filter(p => (p.status === "done" ? !!p.raceDate && p.raceDate <= date : true)),
    stretch: stretch && stretch.filter(e => e.date <= date),
  });
  const after = upTo(end);
  const before = upTo(`${year - 1}-12-31`);
  const had = new Set(computeBadges(before.runs, before.parts, before.stretch).filter(b => b.unlocked).map(b => b.id));
  // A wishlist entry has no date it was added: one finished this year would read as earned now.
  return computeBadges(after.runs, after.parts, after.stretch).filter(b => b.unlocked && !had.has(b.id) && b.id !== "race-wishlist");
}

function racesDone(participations: Participation[], year: number): { rows: RaceRow[]; count: number } {
  const done = participations
    .filter(p => p.status === "done" && !!p.raceDate && p.raceDate >= `${year}-01-01` && p.raceDate <= `${year}-12-31`)
    .sort((a, b) => String(a.raceDate).localeCompare(String(b.raceDate)));
  const rows = done.flatMap(p => {
    const name = String(p.label || catalogueRaceLabel(p.editionId, [p], "") || (p.distanceKm ? `${fmt.km(p.distanceKm)} km` : ""));
    return name ? [{ name, timeSec: Number(p.timeSec) > 0 ? Number(p.timeSec) : null }] : [];
  });
  return { rows, count: done.length };
}

export function yearReview(input: {
  runs: Run[];
  participations: Participation[];
  stretch: StretchLogEntry[] | null;
  year: number;
  today: string;
  // BCP-47 tag picking the journey ladder (`regionTag`); absent = the neutral default.
  tag?: string;
}): YearReview | null {
  const { runs, participations, stretch, year, today, tag = "" } = input;
  const from = `${year}-01-01`;
  const to = today < `${year}-12-31` ? today : `${year}-12-31`;
  const inYear = runs.filter(r => r.date >= from && r.date <= to && running(r));
  if (inYear.length < MIN_YEAR_RUNS) return null;

  const totals = yearStats(runs, year, today);
  const pages: YearPage[] = [{ kind: "opener" }];

  if (totals.km > 0) {
    pages.push({ kind: "numbers", km: totals.km, runs: totals.runs, timeSec: totals.timeSec, activeWeeks: totals.activeWeeks, elevation: totals.elevation });
  }

  const journey = totals.km > 0 ? journeyFor(totals.km, tag) : null;
  if (journey) pages.push({ kind: "journey", km: totals.km, ...journey, time: timeOnTheMove(totals.timeSec) });

  const kmByMonth = Array.from({ length: 12 }, () => 0);
  for (const r of inYear) kmByMonth[Number(r.date.slice(5, 7)) - 1]! += Number(r.km) || 0;
  if (kmByMonth.filter(k => k > 0).length >= 2) {
    pages.push({ kind: "months", kmByMonth, biggest: kmByMonth.indexOf(Math.max(...kmByMonth)) });
  }

  if (totals.longest) {
    const { km, date } = totals.longest;
    const run = inYear.find(r => r.date === date && (Number(r.km) || 0) === km);
    pages.push({ kind: "longest", km, date, durationSec: run && Number(run.durationSec) > 0 ? Number(run.durationSec) : null });
  }

  const upTo = runs.filter(r => r.date <= to && running(r) && Number(r.km) > 0);
  const bests = yearBests(inYear.filter(r => Number(r.km) > 0), upTo);
  if (bests.length) pages.push({ kind: "bests", rows: bests });

  const earned = badgesEarned(runs, participations, stretch, year);
  if (earned.length) pages.push({ kind: "badges", badges: earned.slice(0, MAX_BADGE_GLYPHS), count: earned.length });

  const races = racesDone(participations, year);
  if (races.count) pages.push({ kind: "races", races: races.rows.slice(0, MAX_RACE_NAMES), count: races.count });

  if (totals.km > 0) pages.push({ kind: "summary", totals });
  return { year, totals, pages };
}
