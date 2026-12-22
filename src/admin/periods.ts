// Analytics windows. Days are UTC, both ends included, to match admin_metrics_range().

export type Range = { from: string; to: string };
export type PresetId = "last7" | "last30" | "last90" | "lastWeek" | "thisMonth" | "lastMonth" | "thisYear" | "lastYear";
export type Period = { id: PresetId | "custom"; range: Range };

export const PRESETS: readonly { id: PresetId; label: string }[] = [
  { id: "last7", label: "Last 7 days" },
  { id: "last30", label: "Last 30 days" },
  { id: "last90", label: "Last 90 days" },
  { id: "lastWeek", label: "Last week" },
  { id: "thisMonth", label: "This month" },
  { id: "lastMonth", label: "Last month" },
  { id: "thisYear", label: "This year" },
  { id: "lastYear", label: "Last year" },
];

const DAY_MS = 86400000;
const utc = (y: number, m: number, d: number) => Date.UTC(y, m, d);
const fmt = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
};
const parse = (s: string) => Date.parse(`${s}T00:00:00Z`);
const parts = (ms: number) => { const d = new Date(ms); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() }; };
const monthEnd = (y: number, m: number) => utc(y, m + 1, 0);

export const utcDay = (now: Date): string => fmt(utc(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
export const rangeDays = (r: Range): number => Math.round((parse(r.to) - parse(r.from)) / DAY_MS) + 1;
export const isValidRange = (r: Range): boolean => {
  const a = parse(r.from), b = parse(r.to);
  return !Number.isNaN(a) && !Number.isNaN(b) && a <= b && rangeDays(r) <= 800;
};

export function presetRange(id: PresetId, today: string): Range {
  const t = parse(today), { y, m } = parts(t);
  switch (id) {
    case "last7": return { from: fmt(t - 6 * DAY_MS), to: today };
    case "last30": return { from: fmt(t - 29 * DAY_MS), to: today };
    case "last90": return { from: fmt(t - 89 * DAY_MS), to: today };
    case "lastWeek": {
      // ISO weeks: Monday to Sunday.
      const monday = t - ((new Date(t).getUTCDay() + 6) % 7) * DAY_MS;
      return { from: fmt(monday - 7 * DAY_MS), to: fmt(monday - DAY_MS) };
    }
    case "thisMonth": return { from: fmt(utc(y, m, 1)), to: today };
    case "lastMonth": return { from: fmt(utc(y, m - 1, 1)), to: fmt(monthEnd(y, m - 1)) };
    case "thisYear": return { from: fmt(utc(y, 0, 1)), to: today };
    case "lastYear": return { from: fmt(utc(y - 1, 0, 1)), to: fmt(utc(y - 1, 11, 31)) };
  }
}

// What a period is compared with: the calendar unit before for month and year presets (to the same
// day for one in progress), otherwise the same number of days ending the day before it starts.
export function previousRange(p: Period): Range {
  const a = parse(p.range.from), b = parse(p.range.to), from = parts(a), to = parts(b);
  if (p.id === "thisMonth") {
    const end = Math.min(utc(from.y, from.m - 1, to.d), monthEnd(from.y, from.m - 1));
    return { from: fmt(utc(from.y, from.m - 1, 1)), to: fmt(end) };
  }
  if (p.id === "lastMonth") return { from: fmt(utc(from.y, from.m - 1, 1)), to: fmt(monthEnd(from.y, from.m - 1)) };
  if (p.id === "thisYear") {
    const end = Math.min(utc(to.y - 1, to.m, to.d), monthEnd(to.y - 1, to.m));
    return { from: fmt(utc(from.y - 1, 0, 1)), to: fmt(end) };
  }
  if (p.id === "lastYear") return { from: fmt(utc(from.y - 1, 0, 1)), to: fmt(utc(from.y - 1, 11, 31)) };
  return { from: fmt(a - (b - a) - DAY_MS), to: fmt(a - DAY_MS) };
}

export type Bucket = { label: string; signups: number; runs: number };

// Daily bars up to two months, weekly up to a year, monthly beyond.
export function bucketSeries(series: readonly { d: string; signups: number; runs: number }[]): Bucket[] {
  const by = series.length <= 62 ? "day" : series.length <= 370 ? "week" : "month";
  const out = new Map<string, Bucket>();
  for (const s of series) {
    const t = parse(s.d);
    const key = by === "day" ? s.d
      : by === "week" ? fmt(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY_MS)
      : s.d.slice(0, 7);
    const b = out.get(key) ?? { label: key, signups: 0, runs: 0 };
    b.signups += s.signups;
    b.runs += s.runs;
    out.set(key, b);
  }
  return [...out.values()];
}

// null when there is nothing to compare against.
export function delta(now: number, before: number | null | undefined): { pct: number | null; dir: "up" | "down" | "flat" } | null {
  if (before === null || before === undefined) return null;
  if (before === 0) return { pct: null, dir: now > 0 ? "up" : "flat" };
  const pct = Math.round(((now - before) / before) * 100);
  return { pct, dir: pct > 0 ? "up" : pct < 0 ? "down" : "flat" };
}
