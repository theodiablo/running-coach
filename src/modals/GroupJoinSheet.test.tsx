import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ joinGroup: vi.fn(), fetchInvitePreview: vi.fn(), fetchMyMembership: vi.fn(), setFieldChoice: vi.fn() }));
vi.mock("../db", () => ({ currentUserId: () => "u1" }));
vi.mock("../raceGroup", () => ({ joinGroup: h.joinGroup }));
vi.mock("../raceGroupInvite", () => ({ fetchInvitePreview: h.fetchInvitePreview }));
vi.mock("../raceField", () => ({ fetchMyMembership: h.fetchMyMembership, setFieldChoice: h.setFieldChoice }));

const { GroupJoinSheet } = await import("./GroupJoinSheet");
const TOKEN = "b".repeat(32);
const preview = (over: Record<string, unknown> = {}) => ({
  kind: "preview", preview: { state: "ok", editionId: "e1", inviter: "Marta G.", count: 3,
    race: { name: "Bilbao Half", date: "2027-04-11", distanceKm: 21.1, city: "Bilbao" }, ...over } });

const sheet = (p: Partial<React.ComponentProps<typeof GroupJoinSheet>> = {}) => {
  const props = { token: TOKEN, editionId: "e1", publicName: "Alex M." as string | null | undefined, goalSec: 6300,
    onNameSaved: vi.fn(), onJoined: vi.fn(), onClose: vi.fn(), showToast: vi.fn(), ...p };
  render(<GroupJoinSheet {...props}/>);
  return props;
};

beforeEach(() => {
  h.fetchInvitePreview.mockReset().mockResolvedValue(preview());
  h.fetchMyMembership.mockReset().mockResolvedValue(null);
  h.joinGroup.mockReset().mockResolvedValue({ status: "ok", editionId: "e1" });
  h.setFieldChoice.mockReset().mockResolvedValue("ok");
});
afterEach(cleanup);

describe("GroupJoinSheet", () => {
  it("names who is inviting and as whom the runner joins, and writes nothing until the tap", async () => {
    sheet();
    expect(await screen.findByText("Run it with Marta G. and 2 others?")).toBeInTheDocument();
    expect(screen.getByText("Joining as Alex M.")).toBeInTheDocument();
    expect(h.fetchInvitePreview).toHaveBeenCalledWith(TOKEN, { open: false });
    expect(h.joinGroup).not.toHaveBeenCalled();
  });

  it("joins on the tap with the goal hidden by default, then lists the race", async () => {
    const props = sheet();
    fireEvent.click(await screen.findByRole("button", { name: "Join the group" }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(h.joinGroup).toHaveBeenCalledWith(TOKEN, null, false);
    expect(props.onJoined).toHaveBeenCalled();
    expect(h.setFieldChoice).not.toHaveBeenCalled();
  });

  it("sends the goal only when its switch is on, and counts the runner in the field only when asked", async () => {
    sheet();
    await screen.findByText("Joining as Alex M.");
    expect(screen.getByRole("switch", { name: "Show my goal time" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("switch", { name: "Count me among app runners" })).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByRole("switch", { name: "Show my goal time" }));
    fireEvent.click(screen.getByRole("switch", { name: "Count me among app runners" }));
    fireEvent.click(screen.getByRole("button", { name: "Join the group" }));
    await waitFor(() => expect(h.setFieldChoice).toHaveBeenCalledWith("u1", "e1", "count", null, null));
    expect(h.joinGroup).toHaveBeenCalledWith(TOKEN, 6300, false);
  });

  it("shows the goal it would share, and no switch when there is none", async () => {
    sheet();
    expect(await screen.findByText("1:45:00")).toBeInTheDocument();
    cleanup();
    sheet({ goalSec: null });
    expect(await screen.findByText("Add a goal time on the race page to show it.")).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Show my goal time" })).toBeNull();
  });

  it("offers no field count to a runner already in the field", async () => {
    h.fetchMyMembership.mockResolvedValue({ visibility: "named", goalSec: null });
    sheet();
    await screen.findByText("Joining as Alex M.");
    expect(screen.queryByRole("switch", { name: "Count me among app runners" })).toBeNull();
  });

  it("offers to switch when already in another group for the race", async () => {
    h.joinGroup.mockResolvedValueOnce({ status: "other_group" });
    const props = sheet();
    fireEvent.click(await screen.findByRole("button", { name: "Join the group" }));
    expect(await screen.findByText("You're already in a group for this race. Switch to Marta G.'s?")).toBeInTheDocument();
    h.joinGroup.mockResolvedValueOnce({ status: "ok", editionId: "e1" });
    fireEvent.click(screen.getByRole("button", { name: "Switch to Marta G.'s group" }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(h.joinGroup).toHaveBeenLastCalledWith(TOKEN, null, true);
  });

  it("explains a dead link and a full group without offering a join", async () => {
    h.fetchInvitePreview.mockResolvedValue({ kind: "gone" });
    sheet();
    expect(await screen.findByText(/This link no longer works/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join the group" })).toBeNull();
    cleanup();
    h.fetchInvitePreview.mockResolvedValue(preview({ state: "full", count: 12 }));
    sheet();
    expect(await screen.findByText("This group is full (12 people).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join the group" })).toBeNull();
  });

  it("reads an invite for another race as a dead link", async () => {
    h.fetchInvitePreview.mockResolvedValue(preview({ editionId: "other" }));
    sheet();
    expect(await screen.findByText(/This link no longer works/)).toBeInTheDocument();
  });

  it("offers a retry when the invite can't be read", async () => {
    h.fetchInvitePreview.mockResolvedValueOnce({ kind: "error" });
    sheet();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Join the group" })).toBeInTheDocument();
  });

  it("needs a public name before joining", async () => {
    sheet({ publicName: null });
    expect(await screen.findByRole("button", { name: "Join the group" })).toBeDisabled();
  });

  it("closes on Not now without joining", async () => {
    const props = sheet();
    fireEvent.click(await screen.findByRole("button", { name: "Not now, just the plan" }));
    expect(props.onClose).toHaveBeenCalled();
    expect(h.joinGroup).not.toHaveBeenCalled();
  });
});
