import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import { CoachChat } from "./CoachChat";
import type { CoachUsage } from "../utils/coachUsage";
import type { Plan } from "../types";

const usageMock = vi.hoisted(() => vi.fn());
vi.mock("../coach", () => ({
  coachPing: () => Promise.resolve(),
  coachUsage: usageMock,
  coachPropose: () => Promise.resolve({}),
  coachCritique: () => Promise.resolve({}),
  coachConfirm: () => Promise.resolve({ plan: null }),
  coachReview: () => Promise.resolve({}),
  CoachServerError: class extends Error {},
}));

Element.prototype.scrollIntoView = () => {};
afterEach(cleanup);

const plan = { weeks: [{ weekNumber: 1, sessions: [{ id: "s1", type: "EASY", date: "2026-01-05", km: 5 }] }] } as unknown as Plan;
const resetsAt = "2026-12-21T12:00:00.000Z";

const open = async (usage: CoachUsage | null, onOpenPremium?: () => void) => {
  usageMock.mockResolvedValue(usage);
  await act(async () => {
    render(<CoachChat plan={plan} onApplyPlan={() => {}} appendUserContext={() => true} showToast={() => {}}
      onFeedback={() => {}} onClose={() => {}} onNavigate={() => {}} onSuspend={() => {}} onOpenPremium={onOpenPremium}/>);
  });
};

describe("CoachChat weekly allowance", () => {
  it("shows today's ring and no allowance line when the server sends no allowance", async () => {
    await open({ used: 1, limit: 5 });
    expect(screen.queryByText(/conversations? left this week/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /1 of 5/i })).toBeInTheDocument();
  });

  it("shows one quiet remaining line instead of the ring", async () => {
    await open({ used: 0, limit: 15, allowance: { used: 1, limit: 2, resetsAt } });
    expect(screen.getByText(/1 new conversation left this week/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /of 15/i })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Message to coach")).not.toBeDisabled();
  });

  it("exhausted: a calm message and a disabled composer, with no Premium link while the tier is hidden", async () => {
    await open({ used: 2, limit: 15, allowance: { used: 2, limit: 2, resetsAt } });
    expect(screen.getByText(/used this week's coach conversations/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Message to coach")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /premium/i })).not.toBeInTheDocument();
  });

  it("exhausted: one Premium link when premium affordances are allowed", async () => {
    const onOpenPremium = vi.fn();
    await open({ used: 2, limit: 15, allowance: { used: 2, limit: 2, resetsAt } }, onOpenPremium);
    screen.getByRole("button", { name: /see premium/i }).click();
    expect(onOpenPremium).toHaveBeenCalledTimes(1);
  });
});
