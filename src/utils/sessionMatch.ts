import { isCrossTraining } from "../types";
import type { Plan, PlanSession, PlanWeek, Run } from "../types";
import type { SessionWithWeek } from "./overdue";

// Matching a run the runner already recorded to the plan session it fulfils.
// `findOpenPlanSession` (plan.ts) matches the calendar day alone; these helpers widen that
// to a window and rank candidates, but only PROPOSE: a link is applied by a confirmed tap,
// never silently. All pure. See docs/training-plan.md.

// How far either side of a session a run may sit and still plausibly be it.
// Wide enough for "I moved it a couple of days", short of backfilling a month.
export const MATCH_WINDOW_DAYS = 3;

// A run as stored: `Run.id` is optional only because addRuns mints it on save.
export type SavedRun = Run & { id: string };

// How far a run's distance may fall from the prescription before a CROSS-DAY match stops
// being proposed by default. Same-day needs no corroboration, but across days it is a
// guess, and the GPS tracker saves every run as EASY, so distance is the only signal: a
// 5 km jog must not offer to tick off Thursday's 12 km intervals.
const CROSS_DAY_KM_TOLERANCE = 0.35;


const dayOf = (d: string) => Date.parse(d + "T00:00:00");
// Whole days between two YYYY-MM-DD strings. Rounded, so a DST hour can't
// turn a same-day pair into a fraction of a day apart.
export const dayGap = (a: string, b: string) => Math.round((dayOf(a) - dayOf(b)) / 86_400_000);

// A session that could still be settled by a run: nobody has touched it, and a
// race is never "the run you did on Wednesday".
const isOpen = (s: PlanSession) => !s.done && !s.skipped && s.type !== "RACE";

// Runs already claimed by some session. One run settles one session — without
// this, the same Wednesday run could tick off every easy day in the week.
export function claimedRunIds(plan: Plan | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const w of plan?.weeks || [])
    for (const s of w.sessions || []) if (s.runId) out.add(s.runId);
  return out;
}

// Whether `runId` is already settling some session OTHER than {wNum, sId} — the
// writer's guard that one run never ticks two sessions.
export function claimedElsewhere(plan: Plan | null | undefined, runId: string, wNum: number, sId: string): boolean {
  return (plan?.weeks || []).some(w => (w.sessions || [])
    .some(s => s.runId === runId && !(w.weekNumber === wNum && s.id === sId)));
}

// Runs that could be the race the runner just said they ran: the race day or a
// day either side, a running (not cross-training) run, not claimed by another
// session. Closest day first, then closest to the race distance. The debrief
// only proposes these, like candidateRuns.
export function raceRunCandidates(
  plan: Plan | null | undefined,
  runs: Run[] | null | undefined,
  race: { date: string; km: number },
  limit = 5,
): SavedRun[] {
  const claimed = claimedRunIds(plan);
  const err = (r: Run) => race.km && r.km ? Math.abs(r.km - race.km) / race.km : 0;
  return (runs || [])
    .filter((r): r is SavedRun => !!r.id && !!r.date && !isCrossTraining(r) && !claimed.has(r.id)
      && Math.abs(dayGap(r.date, race.date)) <= 1)
    .sort((a, b) =>
      Math.abs(dayGap(a.date, race.date)) - Math.abs(dayGap(b.date, race.date))
      || err(a) - err(b)
      || b.date.localeCompare(a.date))
    .slice(0, limit);
}

// Whether a run could be the session at all, ignoring how good a match it is.
// Exported because the log form re-checks it against what the runner actually
// typed: a prefilled offer that gets edited into a bike ride, or dated three
// weeks back, must stop claiming the session it arrived with.
export function runFitsSession(session: PlanSession, run: Partial<Run>): boolean {
  return !!run.date
    && !!session?.date
    // The running / cross-training line: a bike ride must not tick off a tempo,
    // and a run must not tick off the bike day (src/types.ts, docs/indoor-sessions.md).
    && isCrossTraining(run) === isCrossTraining(session)
    && Math.abs(dayGap(run.date, session.date)) <= MATCH_WINDOW_DAYS;
}

const eligible = (session: PlanSession, run: Run) => !!run.id && runFitsSession(session, run);

// How far a run's distance falls from what the session prescribed, as a
// fraction. Cross-training carries km:0 by design, so it ranks on date alone.
const kmError = (session: PlanSession, run: Run) => {
  const target = Number(session.km) || 0;
  if (!target || !run.km) return 0;
  return Math.abs(run.km - target) / target;
};

// Candidate runs for one session, best first: nearest day, then closest to the
// prescribed distance, then most recent. Never includes a run another session
// already claims. A saved run always carries an id (addRuns mints one), and the
// caller needs that to link — so it is part of the returned type.
export function candidateRuns(
  plan: Plan | null | undefined,
  session: PlanSession,
  runs: Run[] | null | undefined,
  limit = 5,
): SavedRun[] {
  if (!session?.date || !isOpen(session)) return [];
  const claimed = claimedRunIds(plan);
  return (runs || [])
    .filter((r): r is SavedRun => !!r.id && eligible(session, r) && !claimed.has(r.id))
    .sort((a, b) =>
      Math.abs(dayGap(a.date, session.date)) - Math.abs(dayGap(b.date, session.date))
      || kmError(session, a) - kmError(session, b)
      || b.date.localeCompare(a.date))
    .slice(0, limit);
}

// The session a freshly recorded run most likely belongs to, for the save-time offer:
// nearest day first, then closest prescription. Returns it with its week number, or null.
// Stricter than `candidateRuns` because it is shown ACCEPTED, so a cross-day guess must
// pass the distance check above; the sheet's list is human-picked.
export function bestSessionForRun(
  plan: Plan | null | undefined,
  run: Run | Partial<Run>,
): SessionWithWeek | null {
  if (!run?.date) return null;
  const claimed = claimedRunIds(plan);
  if (run.id && claimed.has(run.id)) return null;
  const plausible = (s: PlanSession) =>
    s.date === run.date || !Number(s.km) || kmError(s, run as Run) <= CROSS_DAY_KM_TOLERANCE;
  const open: SessionWithWeek[] = [];
  for (const w of plan?.weeks || [])
    for (const s of w.sessions || [])
      if (isOpen(s) && eligible(s, run as Run) && plausible(s)) open.push({ ...s, wNum: w.weekNumber });
  return open.sort((a, b) =>
    Math.abs(dayGap(run.date!, a.date)) - Math.abs(dayGap(run.date!, b.date))
    || kmError(a, run as Run) - kmError(b, run as Run)
    || a.date.localeCompare(b.date))[0] || null;
}

// A plan week owns [startDate, startDate + 7). Re-dating a session outside that
// span would leave it filed under a week it no longer falls in, so the "move the
// session to the day I ran it" offer is only made for a run inside the window.
export function canMoveSessionTo(
  plan: Plan | null | undefined,
  wNum: number,
  date: string,
): boolean {
  const week: PlanWeek | undefined = plan?.weeks?.find(w => w.weekNumber === wNum);
  if (!week?.startDate || !date) return false;
  const off = dayGap(date, week.startDate);
  return off >= 0 && off < 7;
}

// Release every claim on a run; the plan must never point at a deleted run (`deleteRun`
// calls this). A dangling `runId` asserts evidence that is gone and hides that id from
// every other candidate list. Returns the same plan when nothing claimed it.
export function releaseRun(plan: Plan | null, runId: string): Plan | null {
  if (!plan?.weeks?.length || !runId || !claimedRunIds(plan).has(runId)) return plan;
  return {
    ...plan,
    weeks: plan.weeks.map(w => ({
      ...w,
      sessions: (w.sessions || []).map(s =>
        s.runId === runId ? { ...s, done: false, runId: null } : s),
    })),
  };
}

// ── Session progress writers ─────────────────────────────────────────────────
// The one place done/skipped/runId/date change together, so a `runId` never
// outlives its `done`. Pure; `RunningCoach` commits the result.

export function patchSession(plan: Plan, wNum: number, sId: string, patch: (s: PlanSession) => PlanSession): Plan {
  return {
    ...plan,
    weeks: plan.weeks.map(w => w.weekNumber !== wNum ? w
      : { ...w, sessions: w.sessions.map(s => s.id !== sId ? s : patch(s)) }),
  };
}

// Unticking releases the run it claimed, or that run stays hidden from every other session.
export const toggleSession = (plan: Plan, wNum: number, sId: string): Plan =>
  patchSession(plan, wNum, sId, s => ({ ...s, done: !s.done, skipped: false, runId: s.done ? null : s.runId ?? null }));

// Tick a session off with the run that did it, re-dated to `date` only inside its own week.
// A run another session already claims is refused (the same plan comes back).
export function linkSession(plan: Plan, wNum: number, sId: string, runId: string | null, date?: string): Plan {
  if (runId && claimedElsewhere(plan, runId, wNum, sId)) return plan;
  const moveTo = date && canMoveSessionTo(plan, wNum, date) ? date : null;
  return patchSession(plan, wNum, sId, s => ({ ...s, done: true, skipped: false, runId: runId || null, ...(moveTo ? { date: moveTo } : {}) }));
}

// The inverse of linkSession: `date` puts back the date the link moved it from.
export const unlinkSession = (plan: Plan, wNum: number, sId: string, date?: string): Plan =>
  patchSession(plan, wNum, sId, s => ({ ...s, done: false, runId: null, ...(date ? { date } : {}) }));

export const skipSession = (plan: Plan, wNum: number, sId: string): Plan =>
  patchSession(plan, wNum, sId, s => ({ ...s, skipped: !s.skipped, done: false, runId: null }));
