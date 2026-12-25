import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ getGroupLink: vi.fn(), leaveGroup: vi.fn(), setGroupGoal: vi.fn(), reportRace: vi.fn() }));
vi.mock("../db", () => ({ currentUserId: () => "u1" }));
vi.mock("../raceGroup", () => ({ getGroupLink: h.getGroupLink, leaveGroup: h.leaveGroup, setGroupGoal: h.setGroupGoal }));
vi.mock("../races", () => ({ reportRace: h.reportRace }));

const { GroupManageSheet } = await import("./GroupManageSheet");

const sheet = (p: Partial<React.ComponentProps<typeof GroupManageSheet>> = {}) => {
  const props = { editionId: "e1", goalSec: 6300, goalShown: false, canInvite: true, others: ["Marta G.", "Iñaki"],
    onChanged: vi.fn(), onLeft: vi.fn(), onClose: vi.fn(), showToast: vi.fn(), ...p };
  render(<GroupManageSheet {...props}/>);
  return props;
};

beforeEach(() => {
  h.getGroupLink.mockReset().mockResolvedValue({ status: "ok", token: "a".repeat(32) });
  h.leaveGroup.mockReset().mockResolvedValue(true);
  h.setGroupGoal.mockReset().mockResolvedValue(true);
  h.reportRace.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("GroupManageSheet", () => {
  it("shows or hides the goal through setGroupGoal", async () => {
    const props = sheet();
    fireEvent.click(screen.getByRole("switch", { name: "Show my goal time" }));
    await waitFor(() => expect(h.setGroupGoal).toHaveBeenCalledWith("u1", "e1", 6300));
    expect(props.onChanged).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: "Show my goal time" }));
    await waitFor(() => expect(h.setGroupGoal).toHaveBeenLastCalledWith("u1", "e1", null));
  });

  it("puts the switch back when the write fails", async () => {
    h.setGroupGoal.mockResolvedValue(false);
    const props = sheet();
    fireEvent.click(screen.getByRole("switch", { name: "Show my goal time" }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith(expect.any(String), "error"));
    expect(screen.getByRole("switch", { name: "Show my goal time" })).toHaveAttribute("aria-checked", "false");
  });

  it("asks before resetting the link, then mints a new one", async () => {
    const props = sheet();
    fireEvent.click(screen.getByRole("button", { name: "Reset my link" }));
    expect(h.getGroupLink).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(h.getGroupLink).toHaveBeenCalledWith("e1", null, true));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith(expect.stringContaining("reset")));
  });

  it("asks before leaving, then leaves by the plain delete and closes", async () => {
    const props = sheet();
    fireEvent.click(screen.getByRole("button", { name: "Leave the group" }));
    expect(h.leaveGroup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(h.leaveGroup).toHaveBeenCalledWith("u1", "e1"));
    expect(props.onLeft).toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it("stays in the group when the leave fails", async () => {
    h.leaveGroup.mockResolvedValue(false);
    const props = sheet();
    fireEvent.click(screen.getByRole("button", { name: "Leave the group" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith(expect.any(String), "error"));
    expect(props.onLeft).not.toHaveBeenCalled();
  });

  it("reports one of the others by name, after a confirm", async () => {
    sheet();
    fireEvent.click(screen.getByRole("button", { name: "Report a name" }));
    fireEvent.click(screen.getByRole("button", { name: "Marta G." }));
    expect(h.reportRace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(h.reportRace).toHaveBeenCalledWith({ editionId: "e1", reason: "group_name", note: "Marta G." }));
  });

  it("has nothing to reset after the race and nothing to report when alone", () => {
    sheet({ canInvite: false, others: [] });
    expect(screen.queryByRole("button", { name: "Reset my link" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Report a name" })).toBeNull();
    expect(screen.getByRole("button", { name: "Leave the group" })).toBeInTheDocument();
  });
});
