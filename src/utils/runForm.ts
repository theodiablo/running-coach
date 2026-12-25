import { isCrossTraining, type Run, type RunActivity, type RunPatch } from "../types";

// The manual run form, shared by Log a Run and Edit Run so the two can't drift
// on fields, validation or the H/M/S arithmetic. Everything around it differs
// (one adds, one patches; one imports files), so only the fields live here.
export type RunFormValues = {
  date: string;
  type: string;
  // Which machine a cross-training ("OTHER") session was done on. "" = unsaid,
  // which is the only valid value for every other type.
  activity: string;
  km: string;
  // Duration as the raw digit string typed, filled right to left ("4300" is 43:00, "15207" is 1:52:07),
  // the order a watch face is written in. Format with `formatDur`, read with `durToSec`.
  dur: string;
  hr: string;
  hrMax: string;
  elev: string;
  effort: string | number;
  notes: string;
};

// Effort is 1..10, and 0 means "didn't say" — the slider's resting position.
// It used to default to 5, so a run logged without touching it was
// indistinguishable from one deliberately rated 5, including to the coach,
// which reads the field.
export const EFFORT_UNSET = 0;

export const emptyRunForm = (date: string): RunFormValues => ({
  date, type: "EASY", activity: "", km: "", dur: "",
  hr: "", hrMax: "", elev: "", effort: EFFORT_UNSET, notes: "",
});

// ── Duration: digit string ⇄ seconds ────────────────────────────────────────
// At most 6 digits (99:59:59). The parse pads left, so any prefix is valid
// while typing — which is what removes the old "seconds alone isn't a duration"
// dead end: every digit string is a duration.
const DUR_MAX_DIGITS = 6;
// What six digits can hold. Clamped, because 99:60:00 is 100 h, and 100 h would wrap to 0:00 in six digits.
export const DUR_MAX_SEC = 99 * 3600 + 59 * 60 + 59;

export const normalizeDur = (raw: string) =>
  raw.replace(/\D/g, "").slice(-DUR_MAX_DIGITS).replace(/^0+(?=\d)/, "");

export const durToSec = (digits: string): number => {
  const d = normalizeDur(digits).padStart(6, "0");
  return parseInt(d.slice(0, 2), 10) * 3600 + parseInt(d.slice(2, 4), 10) * 60 + parseInt(d.slice(4, 6), 10);
};

export const secToDur = (sec: number): string => {
  const s = Math.min(DUR_MAX_SEC, Math.max(0, Math.round(sec)));
  if (!s) return "";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), rest = s % 60;
  const digits = h
    ? String(h) + String(m).padStart(2, "0") + String(rest).padStart(2, "0")
    : m
      ? String(m) + String(rest).padStart(2, "0")
      : String(rest);
  return normalizeDur(digits);
};

// Re-express raw input as the digits of the duration it means, so the field never shows a value it won't
// save ("75" reads as 0:75 = 1:15; 7 digits re-group). Goes through seconds and back; canonical input
// ("4300") is untouched.
export const canonicalDur = (raw: string): string => secToDur(durToSec(raw));

// What the field shows: the digits grouped as the runner reads them back.
export const formatDur = (digits: string): string => {
  const d = normalizeDur(digits);
  if (!d) return "";
  if (d.length <= 2) return "0:" + d.padStart(2, "0");
  if (d.length <= 4) return d.slice(0, -2) + ":" + d.slice(-2);
  return d.slice(0, -4) + ":" + d.slice(-4, -2) + ":" + d.slice(-2);
};

export function runToForm(run: Run): RunFormValues {
  const sec = run.durationSec || 0;
  return {
    date:  run.date,
    type:  run.type || "EASY",
    activity: run.activity || "",
    km:    run.km != null ? String(run.km) : "",
    dur:   secToDur(sec),
    hr:    run.hr        ? String(run.hr)        : "",
    hrMax: run.hrMax     ? String(run.hrMax)     : "",
    elev:  run.elevation ? String(run.elevation) : "",
    effort: run.effort || EFFORT_UNSET,
    notes:  run.notes || "",
  };
}

// Does this form have anything worth expanding the details section for? Used to
// open it pre-filled rather than hiding data a watch import or an edit brought
// with it.
export const runFormHasDetail = (f: RunFormValues) =>
  !!(f.hr || f.hrMax || f.elev || f.notes || Number(f.effort) > EFFORT_UNSET);

// One field change, reconciling the fields that stop applying in the same handler (reconcile in event
// handlers, never an effect). Switching TO cross-training drops distance and elevation (hidden stale values
// would save invisibly), only on the switch, never at patch time: a run that *arrived* as cross-training
// keeps its fields. Legacy rows are handled by `isCrossTraining` filters. See docs/indoor-sessions.md.
export function setRunField(
  f: RunFormValues, key: keyof RunFormValues, value: string | number,
): RunFormValues {
  const next = { ...f, [key]: value } as RunFormValues;
  if (key === "type" && value === "OTHER" && f.type !== "OTHER") return { ...next, km: "", elev: "" };
  return next;
}


// A run needs a distance and some duration; the rest is optional. Cross-training ("OTHER") has no
// comparable distance to ask for (docs/indoor-sessions.md). Errors are per field so the message sits
// on the field it is about, not in one banner.
export type RunFormErrors = { km: boolean; duration: boolean };

export const runFormErrors = (f: RunFormValues): RunFormErrors => ({
  km: !isCrossTraining(f) && !f.km,
  // Any duration at all. The old rule demanded hours or minutes, so a run typed
  // into the seconds box failed with every box visibly filled in.
  duration: durToSec(f.dur) <= 0,
});

// Sec/km bounds outside which a running pace is almost certainly a typo, not a run: faster than
// any human over a distance, or slower than a walk. Warns on the field, never blocks the save.
export const PACE_FASTEST_SEC = 150;
export const PACE_SLOWEST_SEC = 20 * 60;

export type PaceWarning = { kind: "fast" | "slow"; pace: number };

export const paceWarning = (f: Pick<RunFormValues, "type" | "km" | "dur">): PaceWarning | null => {
  const km = parseFloat(f.km), sec = durToSec(f.dur);
  if (isCrossTraining(f) || !(km > 0) || !(sec > 0)) return null;
  const pace = sec / km;
  if (pace < PACE_FASTEST_SEC) return { kind: "fast", pace };
  // A hike or a slow walk can honestly be slower than this; only a run can't.
  if (pace > PACE_SLOWEST_SEC && f.type !== "WALK") return { kind: "slow", pace };
  return null;
};

export const runFormComplete = (f: RunFormValues) => {
  const e = runFormErrors(f);
  return !e.km && !e.duration;
};

export const runFormToPatch = (f: RunFormValues): RunPatch => ({
  date: f.date, type: f.type,
  // Whatever the form holds. A cross-training run gets no distance field, and
  // `setRunField` empties it on the switch — but a value already stored on an
  // older row is preserved rather than zeroed behind the runner's back.
  km: parseFloat(f.km) || 0,
  durationSec: durToSec(f.dur),
  // Only ever meaningful on a cross-training row; cleared if the type moves off
  // OTHER, so an edited run can't keep claiming it was done on a bike.
  activity: f.type === "OTHER" && f.activity ? f.activity as RunActivity : undefined,
  hr:        f.hr    ? parseInt(f.hr, 10)    : null,
  hrMax:     f.hrMax ? parseInt(f.hrMax, 10) : null,
  elevation: f.elev  ? parseInt(f.elev, 10)  : undefined,
  effort:    Number(f.effort) > EFFORT_UNSET ? parseInt(String(f.effort), 10) : null,
  notes: f.notes,
});
