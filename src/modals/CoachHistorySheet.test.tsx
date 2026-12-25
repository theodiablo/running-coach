import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Plan } from "../types";

const h = vi.hoisted(() => ({ list: vi.fn(), transcript: vi.fn() }));
vi.mock("../coachHistory", () => ({ listCoachTrajectories: h.list, fetchCoachTranscript: h.transcript }));

import { CoachHistorySheet } from "./CoachHistorySheet";
import { dismissTop } from "../utils/backDismiss";

const row = { id: "t1", createdAt: "2026-10-01T08:00:00Z", status: "open", preview: "My knee hurts", review: false };
const plan = { weeks: [] } as unknown as Plan;
const mount = () => {
  const p = { onClose: vi.fn(), onOpen: vi.fn(), showToast: vi.fn() };
  render(<CoachHistorySheet currentPlan={plan} {...p}/>);
  return p;
};

describe("CoachHistorySheet", () => {
  beforeEach(() => { h.list.mockReset().mockResolvedValue([row]); h.transcript.mockReset().mockResolvedValue({ messages: [] }); });
  afterEach(cleanup);

  it("opens a conversation, as resumable when it is still open", async () => {
    const p = mount();
    fireEvent.click(await screen.findByRole("button", { name: /my knee hurts/i }));
    await waitFor(() => expect(p.onOpen).toHaveBeenCalledWith(row, { messages: [] }));
    expect(h.transcript).toHaveBeenCalledWith("t1", { isOpen: true, currentPlan: plan });
  });

  it("offers a retry when the list fails to load", async () => {
    h.list.mockRejectedValueOnce(new Error("offline"));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /retry|try again/i }));
    expect(await screen.findByText("My knee hurts")).toBeInTheDocument();
  });

  it("says so and stays open when a conversation fails to load", async () => {
    h.transcript.mockRejectedValueOnce(new Error("offline"));
    const p = mount();
    fireEvent.click(await screen.findByText("My knee hurts"));
    await waitFor(() => expect(p.showToast).toHaveBeenCalled());
    expect(p.onOpen).not.toHaveBeenCalled();
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("closes on Android back", async () => {
    const p = mount();
    await screen.findByText("My knee hurts");
    dismissTop();
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });
});
