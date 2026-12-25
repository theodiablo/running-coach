import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ getGroupLink: vi.fn(), setGroupGoal: vi.fn(), shareText: vi.fn(), savePublicName: vi.fn() }));
vi.mock("../db", () => ({ currentUserId: () => "u1" }));
vi.mock("../raceGroup", () => ({ getGroupLink: h.getGroupLink, setGroupGoal: h.setGroupGoal }));
vi.mock("../share/shareLinkText", () => ({ shareText: h.shareText }));
vi.mock("../publicName", async (orig) => ({ ...(await orig<typeof import("../publicName")>()), savePublicName: h.savePublicName }));

const { GroupInviteSheet } = await import("./GroupInviteSheet");
const TOKEN = "a".repeat(32);

const sheet = (p: Partial<React.ComponentProps<typeof GroupInviteSheet>> = {}) => {
  const props = { editionId: "e1", race: { name: "Bilbao Half", date: "2027-04-11" }, publicName: "Marta G." as string | null | undefined,
    goalSec: 6300, existing: null, onNameSaved: vi.fn(), onLinked: vi.fn(), onClose: vi.fn(), showToast: vi.fn(), ...p };
  render(<GroupInviteSheet {...props}/>);
  return props;
};

beforeEach(() => {
  h.getGroupLink.mockReset().mockResolvedValue({ status: "ok", token: TOKEN });
  h.setGroupGoal.mockReset().mockResolvedValue(true);
  h.shareText.mockReset().mockResolvedValue("shared");
  h.savePublicName.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

describe("GroupInviteSheet", () => {
  it("creates the link, shares the message with it and closes", async () => {
    const props = sheet();
    expect(screen.getByText("Your name: Marta G.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(h.getGroupLink).toHaveBeenCalledWith("e1", null);
    const text = h.shareText.mock.calls[0]![0]!.text as string;
    expect(text).toContain("Bilbao Half");
    expect(text).toContain("/join/" + TOKEN);
    expect(props.onLinked).toHaveBeenCalled();
  });

  it("sends a shown goal with the first link only when the switch is on", async () => {
    sheet();
    fireEvent.click(screen.getByRole("switch", { name: "Show my goal time" }));
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    await waitFor(() => expect(h.getGroupLink).toHaveBeenCalledWith("e1", 6300));
    expect(h.setGroupGoal).not.toHaveBeenCalled();
  });

  it("writes the goal switch straight through once the group exists", async () => {
    sheet({ existing: { goalShown: false } });
    fireEvent.click(screen.getByRole("switch", { name: "Show my goal time" }));
    await waitFor(() => expect(h.setGroupGoal).toHaveBeenCalledWith("u1", "e1", 6300));
  });

  it("starts the goal switch off and says which goal it would show", () => {
    sheet();
    expect(screen.getByRole("switch", { name: "Show my goal time" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("1:45:00")).toBeInTheDocument();
  });

  it("has no switch without a goal, only a line saying where to add one", () => {
    sheet({ goalSec: null });
    expect(screen.queryByRole("switch", { name: "Show my goal time" })).toBeNull();
    expect(screen.getByText("Add a goal time on the race page to show it.")).toBeInTheDocument();
  });

  it("previews the link as the recipient sees it, and shares exactly the built message", async () => {
    sheet();
    expect(screen.getByText(/\/join\/…$/)).toHaveClass("truncate");
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    await screen.findByText(new RegExp("/join/" + TOKEN + "$"));
    expect(h.shareText.mock.calls[0]![0]!.text).toMatch(/^I'm running Bilbao Half on 11 Apr 2027\. Join me on Running Coach: https?:\/\/\S+\/join\/a{32}$/);
  });

  it("keeps the link for a second tap when the browser refuses the share after the wait", async () => {
    const props = sheet();
    h.shareText.mockResolvedValueOnce("blocked");
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    const again = await screen.findByRole("button", { name: "Share the link" });
    expect(props.showToast).toHaveBeenCalledWith("Your link is ready. Tap Share the link.");
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(again);
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(h.getGroupLink).toHaveBeenCalledTimes(1);
  });

  it("stays open when the runner dismisses the share sheet", async () => {
    const props = sheet();
    h.shareText.mockResolvedValue("dismissed");
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    await screen.findByRole("button", { name: "Share the link" });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(props.showToast).not.toHaveBeenCalled();
  });

  it("needs a public name before it will send, and sets one right there", async () => {
    const props = sheet({ publicName: null });
    expect(screen.getByRole("button", { name: "Send the link" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Your public name"), { target: { value: "Marta G." } });
    fireEvent.click(screen.getByRole("button", { name: "Save and show it" }));
    await waitFor(() => expect(props.onNameSaved).toHaveBeenCalledWith("Marta G."));
    expect(h.savePublicName).toHaveBeenCalledWith("u1", "Marta G.");
  });

  it("offers a retry rather than an empty field when the name could not be read", () => {
    sheet({ publicName: undefined });
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Your public name")).toBeNull();
    expect(screen.getByRole("button", { name: "Send the link" })).toBeDisabled();
  });

  it("says why when the link can't be made", async () => {
    h.getGroupLink.mockResolvedValue({ status: "limit" });
    const props = sheet();
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith(expect.stringContaining("20 upcoming groups"), "error"));
    expect(h.shareText).not.toHaveBeenCalled();
  });
});
