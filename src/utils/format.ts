// Formatting / date helpers shared across views.
// Dates follow the active UI locale; the "min"/"h" tokens in mins/estMin stay
// as-is — they're the standard abbreviations in English, Spanish and French.

import { currentLocaleTag, localeTagOf } from "../i18n";
import type { LangId } from "../i18n";

export const p2 = (n: string | number) => String(n).padStart(2, "0");

export const fmt = {
  pace: (s: string | number | null | undefined) => {
    const sec = Math.round(Number(s));
    return (!sec || sec <= 0) ? "--:--" : Math.floor(sec/60) + ":" + p2(sec%60);
  },
  dur: (s: number | null | undefined) => {
    if (!s) return "--";
    // Round the total, not the seconds field: 299.6 must carry to 5:00, not print 4:60.
    s = Math.round(s);
    const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sc = s%60;
    return h ? (h + ":" + p2(m) + ":" + p2(sc)) : (m + ":" + p2(sc));
  },
  // A run/walk interval as a language-neutral label: "3 min", "1 min 30 s",
  // "45 s". The "min"/"s" tokens are the standard abbreviations in all three
  // locales, so this is composed rather than translated (like repDist).
  interval: (sec: number | null | undefined) => {
    const s = Math.round(Number(sec) || 0);
    if (s <= 0) return "";
    if (s < 60) return s + " s";
    const m = Math.floor(s / 60), r = s % 60;
    return r ? m + " min " + r + " s" : m + " min";
  },
  date: (s: string) => s ? new Date(s+"T12:00:00").toLocaleDateString(currentLocaleTag(),{day:"numeric",month:"short",year:"numeric"}) : "",
  sht:  (s: string) => s ? new Date(s+"T12:00:00").toLocaleDateString(currentLocaleTag(),{day:"numeric",month:"short"}) : "",
  // sht in a given language, not the active one (a public card reads in its runner's).
  shtIn: (s: string, lang: LangId) => s ? new Date(s+"T12:00:00").toLocaleDateString(localeTagOf(lang),{day:"numeric",month:"short"}) : "",
  // A distance for display: 21.0975 -> "21.1", 10 -> "10".
  km: (k: number | string | null | undefined) => Number.isFinite(Number(k)) && k !== null && k !== "" ? String(Math.round(Number(k) * 10) / 10) : "",
  // A whole-minute duration as a compact label: 30min, 1h, 1h15, 1h50. Avoids
  // the raw-float "1.8333333333333335h" you get from a bare `minutes / 60`.
  mins: (m: number | string | null | undefined) => {
    if (m == null || m === "") return "";
    const minutes = Number(m);
    if (minutes < 60) return minutes + "min";
    const h = Math.floor(minutes / 60), r = Math.round(minutes % 60);
    return r ? h + "h" + p2(r) : h + "h";
  },
};

// "m:ss" / "h:mm:ss" (or a "m:ss" pace) → seconds, round-tripping with fmt.dur /
// fmt.pace. null for blank or non-numeric input, so an incomplete edit isn't
// snapped to 0.
export const parseDur = (str: string | null | undefined): number | null => {
  const t = (str ?? "").trim();
  if (!t) return null;
  const parts = t.split(":");
  if (parts.some((p) => p.trim() === "" || isNaN(Number(p)))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
};

/** Whole seconds as m:ss. */
export const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

// Local YYYY-MM-DD. Using toISOString() here would convert to UTC and shift the
// calendar day for anyone east of GMT (e.g. a Monday at local midnight becomes
// the Sunday before), so we read the date parts in local time instead.
export const ymd = (d: Date) => d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());

// Calendar arithmetic on a YYYY-MM-DD string; UTC so a DST change can't move the day.
export const addDays = (date: string, n: number) => {
  const d = new Date(date + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return date; // garbage in stays garbage, never a RangeError
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10); // eslint-disable-line seams/no-iso-date-slice -- UTC in, UTC out
};

// Monday (local) of the week containing `d` — the app buckets weeks Mon-Sun.
export const weekStart = (d: Date) => {
  const mon = new Date(d);
  mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return mon;
};

// Same, keyed off a YYYY-MM-DD run date and returned as one — the bucket key
// for weekly charts and active-week counts.
export const weekKey = (dateStr: string) => ymd(weekStart(new Date(dateStr + "T00:00:00")));

// A YYYY-MM-DD date `n` weeks from `from` (default today, local). Used to
// synthesize a target date for the no-race "get fit" onboarding branch so
// buildPlan has a timeline to size the plan against.
export const addWeeks = (n: number, from = new Date()) => {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() + n * 7);
  return ymd(d);
};

// Estimated session duration (rounded minutes) for the prescribed distance/pace.
export const estMin = (km: number, pace: number) => (km && pace) ? Math.round(km * pace / 60) + " min" : "";

// Strip any stale "· N min" slot label baked into older stored descriptions —
// the real estimate is shown alongside km/pace instead.
export const cleanDesc = (d: string | null | undefined) => (d || "").replace(/\s*·\s*~?\d+\s*min\s*$/, "");
