// Period comparisons (premium, client-only): two date ranges of the runner's own log side by side. docs/monetization.md.
import { isCrossTraining } from "../types";
import type { Run } from "../types";
import { ymd } from "./format";

export type DateRange = { from: string; to: string };
export type PresetId = "4w" | "12w" | "yoy";
export type PeriodStats = {
  km: number;
  runs: number;
  crossRuns: number;
  timeSec: number;
  longestKm: number | null;
  paceSecPerKm: number | null;
  avgHr: number | null;
};
export type Change = { abs: number; pct: number | null };
export type MetricKey = "km" | "runs" | "timeSec" | "longestKm" | "paceSecPerKm" | "avgHr";
export type PeriodComparison = {
  current: PeriodStats;
  previous: PeriodStats;
  // Null when the earlier period is empty or the metric is missing on either side.
  changes: Record<MetricKey, Change | null>;
  previousEmpty: boolean;
};

export const MIN_HR_RUNS = 3;

const METRICS: MetricKey[] = ["km", "runs", "timeSec", "longestKm", "paceSecPerKm", "avgHr"];

export function periodStats(runs: Run[], range: DateRange): PeriodStats {
  const inRange = runs.filter(r => r.date >= range.from && r.date <= range.to);
  const running = inRange.filter(r => !isCrossTraining(r));
  const km = running.reduce((s, r) => s + (Number(r.km) || 0), 0);
  const paced = running.filter(r => Number(r.km) > 0 && Number(r.durationSec) > 0);
  const pacedKm = paced.reduce((s, r) => s + Number(r.km), 0);
  const pacedSec = paced.reduce((s, r) => s + Number(r.durationSec), 0);
  const hrRuns = running.filter(r => Number(r.hr) > 0);
  return {
    km,
    runs: running.length,
    crossRuns: inRange.length - running.length,
    timeSec: inRange.reduce((s, r) => s + (Number(r.durationSec) || 0), 0),
    longestKm: km > 0 ? Math.max(...running.map(r => Number(r.km) || 0)) : null,
    paceSecPerKm: pacedKm > 0 ? pacedSec / pacedKm : null,
    avgHr: hrRuns.length >= MIN_HR_RUNS ? hrRuns.reduce((s, r) => s + Number(r.hr), 0) / hrRuns.length : null,
  };
}

function change(cur: number | null, prev: number | null, previousEmpty: boolean): Change | null {
  if (previousEmpty || cur == null || prev == null) return null;
  return { abs: cur - prev, pct: prev > 0 ? ((cur - prev) / prev) * 100 : null };
}

export function comparePeriods(runs: Run[], current: DateRange, previous: DateRange): PeriodComparison {
  const cur = periodStats(runs, current);
  const prev = periodStats(runs, previous);
  const previousEmpty = prev.runs + prev.crossRuns === 0;
  const changes = Object.fromEntries(METRICS.map(k => [k, change(cur[k], prev[k], previousEmpty)])) as PeriodComparison["changes"];
  return { current: cur, previous: prev, changes, previousEmpty };
}

// Noon keeps the date arithmetic clear of DST edges.
const at = (s: string) => new Date(s + "T12:00:00");
const shift = (s: string, days: number) => { const d = at(s); d.setDate(d.getDate() + days); return ymd(d); };

export function presetRanges(preset: PresetId, now: Date): { current: DateRange; previous: DateRange } {
  const today = ymd(now);
  if (preset === "yoy") {
    const y = now.getFullYear();
    const lastYearToday = ymd(new Date(y - 1, now.getMonth(), Math.min(now.getDate(), daysIn(y - 1, now.getMonth())), 12));
    return { current: { from: `${y}-01-01`, to: today }, previous: { from: `${y - 1}-01-01`, to: lastYearToday } };
  }
  const days = preset === "4w" ? 28 : 84;
  const curFrom = shift(today, -(days - 1));
  return { current: { from: curFrom, to: today }, previous: { from: shift(curFrom, -days), to: shift(curFrom, -1) } };
}

const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

export function compareForPreset(runs: Run[], preset: PresetId, now: Date) {
  const ranges = presetRanges(preset, now);
  return { ranges, ...comparePeriods(runs, ranges.current, ranges.previous) };
}
