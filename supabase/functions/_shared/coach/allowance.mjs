// The free coach allowance: pure rules, shared by coach-agent (Deno) and Vitest. Definition and
// rationale: docs/monetization.md "The coach allowance". Dormant unless COACH_WEEKLY_ALLOWANCE is on and the account has the premium feature.

import { addDays, mondayOf } from "./weeks.mjs";

// A conversation is one agent_trajectories row opened by `propose` (the server creates it, so the client
// cannot mint or hide one). Weekly reviews (review_week set) are not conversations.
export const ALLOWANCE_CONVERSATIONS_PER_WEEK = 2;
// Critiques ride the conversation they continue; this bounds how long one can run so a single
// open conversation is not a way around the count.
export const ALLOWANCE_MAX_ROUNDS = 8;
// Same grace as the daily bump for new accounts: conversations started inside it are not counted.
export const ALLOWANCE_GRACE_DAYS = 3;

const dayMs = 86400000;

export const allowanceEnabled = (raw) => /^(1|true|on|yes)$/i.test(String(raw ?? "").trim());

// Free accounts the allowance governs: env flag on, in the premium feature cohort (nothing is taken from a
// runner who cannot buy), not premium, no per-user coach_daily_limit override.
export const allowanceApplies = ({ enabled, premium, override, cohort }) =>
  Boolean(enabled) && Boolean(cohort) && !premium && !override;

// The week is Monday 00:00 UTC to the next. `since` is where counting starts: the week start, or
// the end of the new-account grace if that is later. null = still inside the grace (nothing enforced).
export function allowanceWindow(now = Date.now(), createdAt, graceDays = ALLOWANCE_GRACE_DAYS) {
  const today = new Date(now).toISOString().slice(0, 10);
  const weekStart = Date.parse(mondayOf(today) + "T00:00:00Z");
  const resetsAt = addDays(mondayOf(today), 7) + "T00:00:00.000Z";
  const created = createdAt ? Date.parse(createdAt) : NaN;
  const graceEnd = Number.isFinite(created) ? created + graceDays * dayMs : -Infinity;
  if (now < graceEnd) return null;
  return { since: new Date(Math.max(weekStart, graceEnd)).toISOString(), resetsAt };
}

// What the client is told. `used` is clamped so a racing extra conversation never reads "3 of 2".
export const allowanceView = (used, limit, resetsAt) => ({
  used: Math.min(Math.max(0, Number(used) || 0), limit), limit, resetsAt,
});

export const allowanceExhausted = (view) => view.used >= view.limit;

// The existing rate-limit shape, extended with a reason the client tells apart from the daily safety cap.
export const allowanceExhaustedBody = (view, usage) => ({
  error: "weekly coach allowance used — it resets on Monday",
  code: "RATE_LIMIT",
  reason: "weekly_allowance",
  allowance: view,
  ...(usage ? { usage } : {}),
});

// Only a governed account is told its daily cap is a safety bound; everyone else keeps today's response bytes.
export const dailyCapReason = (governed) => (governed ? { reason: "daily" } : {});

export const conversationFull = (roundIndex, max = ALLOWANCE_MAX_ROUNDS) => roundIndex >= max;
