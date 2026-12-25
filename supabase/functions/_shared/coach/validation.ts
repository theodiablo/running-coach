// Shared training-plan validator: the ONE validator for buildPlan and the coach
// agent. Dependency-free TS, imported by Deno and re-exported for Vite/Vitest.
// `errors` block a proposal, `warnings` surface; validatePlan(plan, { baseline })
// waives errors identical in the baseline. Rules: docs/coach-agent.md.

import { isElapsedWeek, todayYmd } from "./weeks.ts";
import { canHoldTraining, goalKind, inRecovery } from "./recovery.ts";
import type { CoachPlan, CoachWeek } from "./recovery.ts";

export type IssueSeverity = "error" | "warn";
export type PlanIssue = {
  code: string; severity: IssueSeverity; message: string; weekNumber?: number | undefined; sessionId?: string | undefined;
  previousSessionId?: string; previousSessionType?: string; previousSessionDate?: string;
  sessionType?: string; sessionDate?: string; preexisting?: boolean;
};
export type ValidationResult = { ok: boolean; errors: PlanIssue[]; warnings: PlanIssue[] };
type IssueExtra = Pick<PlanIssue, "weekNumber" | "sessionId">;

export const SESSION_TYPES: string[] = ["EASY", "TEMPO", "INTERVALS", "LONG", "RACE", "WALK", "OTHER"];
export const PHASES: string[] = ["BASE", "BUILD", "PEAK", "TAPER", "RACE", "RECOVERY"];
// Sessions that count as "hard" for spacing/taper rules.
export const HARD_TYPES: string[] = ["TEMPO", "INTERVALS", "LONG", "RACE"];

// Week-over-week volume ramp: next ≤ ref × RAMP_FACTOR + RAMP_SLACK_KM, where
// ref looks back two weeks so a recovery week doesn't forbid resuming volume.
export const RAMP_FACTOR = 1.3;
export const RAMP_SLACK_KM = 3;

// Week 1 has no earlier week to ramp from, so its long run is held to the same factor against
// plan.startLongKm: the long run buildPlan would start this runner on. Quiet once that run is done or the week lived.
export function steepStart(plan: CoachPlan | null | undefined, today: string = todayYmd()): boolean {
  const start = Number(plan && plan.startLongKm);
  if (!(start > 0) || !plan || !Array.isArray(plan.weeks)) return false;
  const first = plan.weeks.find(w => w && w.phase !== "RECOVERY" && !w.leadIn && Array.isArray(w.sessions)
    && (w.sessions.length > 0 || String(w.startDate) > today) && !w.sessions.some(s => String(s && s.id).startsWith("past-")));
  if (!first || first.phase === "RACE" || isElapsedWeek(first, today)) return false;
  // A part-week before it (leadIn) is held to the same line, or an edit there escapes every ramp rule.
  const opening = [...plan.weeks.filter(w => w && w.leadIn && Array.isArray(w.sessions) && !isElapsedWeek(w, today)
    && !w.sessions.some(s => String(s && s.id).startsWith("past-"))), first];
  const long = Math.max(0, ...opening.flatMap(w => w.sessions).filter(s => s.type === "LONG" && !s.skipped && !s.done).map(s => Number(s.km) || 0));
  return long > start * RAMP_FACTOR + RAMP_SLACK_KM;
}
// A single *training* session longer than this is never OK (ultra long-run
// ceiling in buildPlan is 36 km). RACE sessions are exempt (UTMB is 171 km).
const MAX_TRAINING_KM = 40;
// Taper integrity windows (days before race day).
const NO_INTERVALS_DAYS = 14;
const NO_TEMPO_DAYS = 7;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = 86400000;
const toDate = (s: string): Date => new Date(s + "T00:00:00");
const daysBetween = (a: string, b: string): number => Math.round((toDate(b).getTime() - toDate(a).getTime()) / dayMs);

// Collect raw issues (no baseline waiver). Each issue:
// { code, severity: "error"|"warn", message, weekNumber?, sessionId? }
function collectIssues(plan: CoachPlan, today: string): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const err = (code: string, message: string, extra?: IssueExtra) => issues.push({ code, severity: "error", message, ...extra });
  const warn = (code: string, message: string, extra?: IssueExtra) => issues.push({ code, severity: "warn", message, ...extra });

  // ── structure (a malformed plan is unsafe by definition) ──────────────────
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.weeks) || !plan.weeks.length) {
    err("MALFORMED", "Plan must be an object with a non-empty weeks array.");
    return issues;
  }
  const raceKind = goalKind(plan) === "race";
  if (raceKind && !YMD.test(plan.raceDate || "")) {
    err("MALFORMED", "Plan raceDate must be a YYYY-MM-DD string.");
    return issues;
  }
  const raceDate = YMD.test(plan.raceDate || "") ? plan.raceDate : null;

  const seenIds = new Set<string>();
  for (const w of plan.weeks) {
    const wk = { weekNumber: w && w.weekNumber };
    if (!w || typeof w.weekNumber !== "number" || !YMD.test(w.startDate || "") ||
        !PHASES.includes(w.phase) || !Array.isArray(w.sessions)) {
      err("MALFORMED", `Week ${w && w.weekNumber} is malformed.`, wk);
      continue;
    }
    for (const s of w.sessions) {
      const ctx = { ...wk, sessionId: s && s.id };
      if (!s || typeof s.id !== "string" || !YMD.test(s.date || "") ||
          !SESSION_TYPES.includes(s.type) || typeof s.km !== "number" || !(s.km > 0)) {
        err("MALFORMED", `Session ${s && s.id} in week ${w.weekNumber} is malformed.`, ctx);
        continue;
      }
      if (seenIds.has(s.id)) err("DUPLICATE_ID", `Duplicate session id ${s.id}.`, ctx);
      seenIds.add(s.id);
      // RACE sessions are exempt from the week window: buildPlan caps plans at
      // 24 weeks, so a distant race day legitimately sits outside its "race
      // week" row (and a very close race can sit before it).
      const off = daysBetween(w.startDate, s.date);
      if (s.type !== "RACE" && (off < 0 || off >= 7))
        err("OUT_OF_WEEK", `Session ${s.id} (${s.date}) is outside week ${w.weekNumber} (${w.startDate}).`, ctx);
      if (s.type !== "RACE" && !canHoldTraining(plan, s.date, !!s.done))
        err("AFTER_RACE", `Training session ${s.id} falls on/after race day, outside the recovery the plan was written with.`, ctx);
      if (raceDate && s.type === "RACE" && s.date > raceDate)
        err("AFTER_RACE", `Race session ${s.id} falls after the main race day.`, ctx);
      if (s.type !== "RACE" && s.km > MAX_TRAINING_KM)
        err("SESSION_TOO_LONG", `Session ${s.id} is ${s.km} km — over the ${MAX_TRAINING_KM} km training ceiling.`, ctx);
    }
  }
  // Structure must be sound before load rules make sense.
  if (issues.some(i => i.severity === "error")) return issues;

    // Skipped sessions carry no load, so the volume/spacing/taper rules ignore them.
    // Elapsed weeks split the load rules: the SUBJECT of an error must be a week still
    // ahead (the coach can't touch the past), but the REFERENCE a rule measures against
    // spans the whole plan, or the ramp forgets past volume and the taper peak collapses.
  const weeks = plan.weeks;
  const isLive = (w: CoachWeek) => !isElapsedWeek(w, today);
  const isRaceWeek = (w: CoachWeek) => w.sessions.some(s => s.type === "RACE");
  const total = (w: CoachWeek) => w.sessions.reduce((t, s) => t + (s.type === "RACE" || s.skipped ? 0 : s.km), 0);
  const totals = weeks.map(total);

    // ── safety: weekly volume ramp ──
    // The reference looks back two full weeks so a recovery week doesn't lower the
    // ceiling; an empty (all-skipped) window walks back to the last week with real load
    // instead of disabling the check. Recovery and race weeks are skipped in that walk.
  const refKm = (i: number) => {
    const prior: number[] = [];
    // A part-week (leadIn) is not a week's volume to ramp from.
    for (let k = i - 1; k >= 0; k--) if (weeks[k]!.phase !== "RECOVERY" && weeks[k]!.phase !== "RACE" && !weeks[k]!.leadIn) prior.push(totals[k]!);
    let ref = Math.max(prior[0] ?? 0, prior[1] ?? 0);
    for (let k = 2; ref === 0 && k < prior.length; k++) ref = prior[k]!;
    return ref;
  };
  for (let i = 1; i < weeks.length; i++) {
    const w = weeks[i]!;
    if (!isLive(w)) continue;
    if (w.phase === "TAPER" || w.phase === "RACE" || w.phase === "RECOVERY" || isRaceWeek(weeks[i - 1]!)) continue;
    const ref = refKm(i);
    const weekKm = totals[i]!;
    if (ref > 0 && weekKm > ref * RAMP_FACTOR + RAMP_SLACK_KM) {
      issues.push({ code: "RAMP_EXCEEDED", severity: "error", weekNumber: w.weekNumber,
        message: `Week ${w.weekNumber} volume (${weekKm.toFixed(1)} km) jumps too far above the previous weeks (~${ref.toFixed(1)} km). Never "make up" missed volume.` });
    }
  }

  // ── safety: hard sessions on consecutive days ──────────────────────────────
  // `live` rides along so a rule can read a past session as context (the
  // session before a live one) without ever reporting against it.
  const all = weeks.flatMap(w => w.sessions.map(s => ({ ...s, weekNumber: w.weekNumber, live: isLive(w) })))
    .filter(s => !s.skipped)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1]!, b = all[i]!;
    if (!b.live) continue;
    if (!HARD_TYPES.includes(a.type) || !HARD_TYPES.includes(b.type)) continue;
    if (daysBetween(a.date, b.date) !== 1) continue;
    if (a.type === "RACE" || b.type === "RACE") {
      warn("RACE_ADJACENT", `Hard session ${b.id} sits next to race ${a.type === "RACE" ? a.id : b.id} — consider easing it.`,
        { weekNumber: b.weekNumber, sessionId: b.id });
    } else {
      issues.push({ code: "HARD_BACK_TO_BACK", severity: "error", weekNumber: b.weekNumber, sessionId: b.id,
        previousSessionId: a.id, previousSessionType: a.type, previousSessionDate: a.date,
        sessionType: b.type, sessionDate: b.date,
        message: `Hard sessions ${a.id} (${a.type}) and ${b.id} (${b.type}) are on consecutive days — at least one easy/rest day is required between hard efforts.` });
    }
  }
  for (let i = 1; i < all.length; i++) {
    const cur = all[i]!, prev = all[i - 1]!;
    if (cur.live && cur.date === prev.date && cur.type !== "RACE" && prev.type !== "RACE")
      warn("SAME_DAY", `Two training sessions share ${cur.date}.`, { sessionId: cur.id });
  }

  // ── safety: recovery is easy-only ──────────────────────────────────────────
  for (const s of all) {
    if (!s.live || s.type === "RACE" || !["TEMPO", "INTERVALS", "LONG"].includes(s.type) || !inRecovery(plan, s.date)) continue;
    issues.push({ code: "RECOVERY_HARD", severity: "error", sessionId: s.id, weekNumber: s.weekNumber,
      message: `${s.type} ${s.id} on ${s.date} falls inside the recovery after a race — keep those days easy.` });
  }

  // ── safety: taper integrity ────────────────────────────────────────────────
  for (const s of all) {
    if (!raceDate || !s.live || s.type === "RACE" || s.date >= raceDate) continue;
    const gap = daysBetween(s.date, raceDate);
    if (s.type === "INTERVALS" && gap <= NO_INTERVALS_DAYS)
      issues.push({ code: "TAPER_INTERVALS", severity: "error", sessionId: s.id, weekNumber: s.weekNumber,
        message: `Intervals ${s.id} only ${gap} days before the race — no intervals inside the final ${NO_INTERVALS_DAYS} days.` });
    if (s.type === "TEMPO" && gap <= NO_TEMPO_DAYS)
      issues.push({ code: "TAPER_TEMPO", severity: "error", sessionId: s.id, weekNumber: s.weekNumber,
        message: `Tempo ${s.id} only ${gap} days before the race — no tempo inside the final ${NO_TEMPO_DAYS} days.` });
  }
  // The final two full weeks before the race must actually shed volume.
  if (raceDate && weeks.filter(w => w.phase !== "RECOVERY").length >= 6) {
    const pre = weeks.filter(w => w.phase !== "TAPER" && w.phase !== "RACE" && w.phase !== "RECOVERY");
    const peak = Math.max(...pre.map(total), 0);
    const lastTwo = weeks.filter(w => isLive(w) && w.phase !== "RECOVERY" && w.startDate < raceDate &&
      w.phase !== "RACE" && daysBetween(w.startDate, raceDate) <= 14 && !isRaceWeek(w));
    for (const w of lastTwo) {
      if (peak > 0 && total(w) > peak * 0.85)
        issues.push({ code: "TAPER_VOLUME", severity: "error", weekNumber: w.weekNumber,
          message: `Week ${w.weekNumber} (${total(w).toFixed(1)} km) is not tapering — the final two weeks must stay well below the peak (${peak.toFixed(1)} km).` });
    }
  }

  return issues;
}

const issueKey = (i: PlanIssue): string => {
  const base = `${i.code}|${i.weekNumber ?? ""}|${i.sessionId ?? ""}`;
  if (i.code === "HARD_BACK_TO_BACK") {
    return `${base}|${i.previousSessionId ?? ""}|${i.previousSessionType ?? ""}|${i.previousSessionDate ?? ""}|${i.sessionType ?? ""}|${i.sessionDate ?? ""}`;
  }
  return base;
};

// Validate a plan. Returns { ok, errors, warnings } (entries { code, message, severity,
// weekNumber?, sessionId? }). opts.baseline: errors identical in the baseline are waived
// (warnings tagged preexisting). opts.today (YYYY-MM-DD): which weeks count as lived;
// defaults to the real date.
export function validatePlan(plan: CoachPlan, opts: { baseline?: CoachPlan | null | undefined; today?: string } = {}): ValidationResult {
  const today = opts.today || todayYmd();
  let issues = collectIssues(plan, today);
  const baseline = opts.baseline;
  if (baseline) {
    const baselineKeys = new Set(collectIssues(baseline, today).map(issueKey));
    // Weekly totals per weekNumber, for the RAMP not-worse waiver below.
    const weekTotal = (p: CoachPlan, n: number | undefined) => p.weeks?.find(w => w.weekNumber === n)
      ?.sessions.reduce((t, s) => t + (s.type === "RACE" || s.skipped ? 0 : s.km), 0);
    issues = issues.map(i => {
      if (i.severity !== "error") return i;
      if (baselineKeys.has(issueKey(i))) return { ...i, severity: "warn", preexisting: true };
      // A ramp flag on a week whose volume did NOT grow vs the baseline is a
      // false positive (e.g. the preceding week was just cut to a recovery
      // week) — "making up volume" requires the week to actually get bigger.
      if (i.code === "RAMP_EXCEEDED") {
        const before = weekTotal(baseline, i.weekNumber);
        const after = weekTotal(plan, i.weekNumber);
        if (before != null && after != null && after <= before + 0.01)
          return { ...i, severity: "warn", preexisting: true };
      }
      return i;
    });
  }
  const errors = issues.filter(i => i.severity === "error");
  const warnings = issues.filter(i => i.severity === "warn");
  return { ok: errors.length === 0, errors, warnings };
}

// Compact human/model-readable rendering of a validation result.
export function formatValidation(result: { errors: PlanIssue[]; warnings: PlanIssue[] }): string {
  const line = (i: PlanIssue) => `- [${i.code}] ${i.message}`;
  const parts: string[] = [];
  if (result.errors.length) parts.push("ERRORS:\n" + result.errors.map(line).join("\n"));
  if (result.warnings.length) parts.push("Warnings:\n" + result.warnings.map(line).join("\n"));
  return parts.join("\n") || "Plan is valid.";
}
