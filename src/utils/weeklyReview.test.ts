import { describe, expect, it } from "vitest";
import { weeklyReviewDue, isReviewReport, WEEKLY_REVIEW_MARK } from "./weeklyReview";
import { reviewWeek, mondayOf } from "../../supabase/functions/_shared/coach/weeks.ts";
import { WEEKLY_REVIEW_REPORT, WEEKLY_REVIEW_LABEL, buildMessages as buildMessagesTyped, generateProposal as generateProposalTyped } from "../../supabase/functions/_shared/coach/engine.ts";
import type { Plan } from "../types";

// Fixtures are deliberately looser than the engine's context and plan types.
const buildMessages = buildMessagesTyped as unknown as (context: unknown, history: unknown[], message: string | null) => { content: string }[];
const generateProposal = generateProposalTyped as unknown as (input: Record<string, unknown>) => Promise<{ status: string; changed?: boolean }>;

const at = (day: string) => new Date(day + "T09:00:00");
// 2026-12-14 is a Monday.
const planWith = (startDate: string, type = "EASY") =>
  ({ weeks: [{ weekNumber: 1, startDate, sessions: [{ id: "w1d1", date: startDate, type, km: 5 }] }] }) as unknown as Plan;

describe("weeklyReviewDue", () => {
  const plan = planWith("2026-12-07");

  it("is due Monday to Thursday for the week after a trained one", () => {
    expect(weeklyReviewDue(plan, undefined, at("2026-12-14"))).toBe("2026-12-14");
    expect(weeklyReviewDue(plan, undefined, at("2026-12-17"))).toBe("2026-12-14");
    expect(weeklyReviewDue(plan, undefined, at("2026-12-18"))).toBeNull();
  });

  it("is spent once this week's review was opened or declined, and due again next week", () => {
    expect(weeklyReviewDue(plan, "2026-12-14", at("2026-12-15"))).toBeNull();
    expect(weeklyReviewDue(plan, "2026-12-07", at("2026-12-15"))).toBe("2026-12-14");
  });

  it("needs training in the plan last week", () => {
    expect(weeklyReviewDue(null, undefined, at("2026-12-14"))).toBeNull();
    expect(weeklyReviewDue(planWith("2026-12-14"), undefined, at("2026-12-14"))).toBeNull();
    expect(weeklyReviewDue(planWith("2026-12-07", "RACE"), undefined, at("2026-12-14"))).toBeNull();
  });
});

describe("reviewWeek", () => {
  it("takes the runner's Monday when it is near the server's day", () => {
    expect(reviewWeek("2026-12-14", "2026-12-13")).toBe("2026-12-14");
    expect(reviewWeek("2026-12-14", "2026-12-17")).toBe("2026-12-14");
    expect(reviewWeek("2026-12-07", "2026-12-14")).toBe("2026-12-07");
  });

  it("falls back to the server's Monday for anything else", () => {
    for (const bad of [undefined, "", "2026-12-15", "2026-12-21", "2026-11-30", "nope"]) {
      expect(reviewWeek(bad, "2026-12-16")).toBe("2026-12-14");
    }
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
  });
});

describe("the review's opening report", () => {
  const plan = {
    raceDate: "2027-03-14", targetPace: 330, weeks: [
      { weekNumber: 1, startDate: "2026-12-14", phase: "BASE", sessions: [
        { id: "w1d1", date: "2026-12-15", type: "EASY", km: 5, pace: 400 },
        { id: "w1d5", date: "2026-12-19", type: "LONG", km: 10, pace: 400 },
      ] },
      { weekNumber: 2, startDate: "2026-12-21", phase: "BASE", sessions: [
        { id: "w2d1", date: "2026-12-22", type: "EASY", km: 5, pace: 400 },
        { id: "w2d5", date: "2026-12-26", type: "LONG", km: 11, pace: 400 },
      ] },
    ],
  };
  const context = {
    plan, today: "2026-12-14", report: WEEKLY_REVIEW_REPORT, reportLabel: WEEKLY_REVIEW_LABEL, recentRuns: [],
    goal: { raceDate: plan.raceDate, distanceKm: 21.1, goalSec: 6600 }, targetPace: 330,
  };

  it("is marked, and reaches the model as the app's request", () => {
    expect(isReviewReport(WEEKLY_REVIEW_REPORT)).toBe(true);
    expect(isReviewReport("how was my week?")).toBe(false);
    const first = buildMessages(context, [], null)[0]!.content;
    expect(first).toContain(`${WEEKLY_REVIEW_LABEL}: ${WEEKLY_REVIEW_MARK}`);
    expect(first).not.toContain("RUNNER SAYS");
  });

  it("does not trip the pain or missed-week guards on its own wording", async () => {
    let turn = 0;
    const callModel = async () => turn++ === 0
      ? { content: [{ type: "tool_use", id: "t1", name: "increase_session_distance", input: { session_id: "w1d1", factor: 1.1 } }],
          stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } }
      : { content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
    const result = await generateProposal({ baseline: plan, context, callModel });
    expect(result.status).toBe("proposed");
    expect(result.changed).toBe(true);
  });
});
