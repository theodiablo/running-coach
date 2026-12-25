import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const track = vi.fn();
vi.mock("../telemetry", () => ({ track: (...a: unknown[]) => track(...a) }));
vi.mock("../hooks/useShareLink", () => ({
  useShareLink: () => ({ token: "tok", confirmed: true, busy: false, error: null, create: async () => true }),
}));
const shareText = vi.fn();
vi.mock("../share/shareLinkText", () => ({ shareText: (...a: unknown[]) => shareText(...a) }));

const { RaceWeekLinkCard } = await import("./RaceWeekLinkCard");

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const renderCard = () => render(
  <RaceWeekLinkCard date="2026-05-10" days={2} onSeen={() => {}} onSent={() => {}} onDismiss={() => {}} showToast={() => {}}/>,
);

describe("race-week link hand-off", () => {
  it.each([["shared", "share"], ["copied", "copy"]] as const)("reports a %s hand-off as %s", async (result, method) => {
    shareText.mockResolvedValue(result);
    renderCard();
    fireEvent.click(screen.getAllByRole("button")![0]!);
    await waitFor(() => expect(track).toHaveBeenCalledWith("live_share_link_sent", { method, from: "race_week" }));
  });

  it("reports nothing when the share is dismissed", async () => {
    shareText.mockResolvedValue("dismissed");
    renderCard();
    fireEvent.click(screen.getAllByRole("button")![0]!);
    await waitFor(() => expect(shareText).toHaveBeenCalled());
    expect(track).not.toHaveBeenCalledWith("live_share_link_sent", expect.anything());
  });
});
