import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { RaceGroupState } from "../../raceGroup";

const h = vi.hoisted(() => ({ group: null as RaceGroupState | null, markGroupSeen: vi.fn(), fetchInvitePreview: vi.fn() }));
vi.mock("../../db", () => ({ currentUserId: () => "u1" }));
vi.mock("../../raceGroup", () => ({
  fetchRaceGroup: vi.fn(async () => h.group), markGroupSeen: h.markGroupSeen,
  getGroupLink: vi.fn(), setGroupGoal: vi.fn(), leaveGroup: vi.fn(), joinGroup: vi.fn(),
}));
vi.mock("../../raceGroupInvite", async (orig) => ({ ...(await orig<typeof import("../../raceGroupInvite")>()), fetchInvitePreview: h.fetchInvitePreview }));
vi.mock("../../raceField", () => ({ fetchMyMembership: vi.fn(async () => null), setFieldChoice: vi.fn() }));
vi.mock("../../races", () => ({ reportRace: vi.fn() }));

const { RaceGroupCard } = await import("./RaceGroupCard");
const { fetchRaceGroup, leaveGroup } = await import("../../raceGroup");

const inGroup = (over: Partial<Extract<RaceGroupState, { in: true }>> = {}): RaceGroupState => ({
  in: true, canInvite: true, link: "a".repeat(32), goalShown: true, members: [
    { name: "Marta G.", goalSec: 5400, me: false, viaMe: false, isNew: false },
    { name: "Alex M.", goalSec: 6300, me: true, viaMe: false, isNew: false },
    { name: "Iñaki", goalSec: null, me: false, viaMe: true, isNew: true },
  ], ...over });

const card = (p: Partial<React.ComponentProps<typeof RaceGroupCard>> = {}) => {
  const props = { editionId: "e1", race: { name: "Bilbao Half", date: "2027-04-11" }, canStart: true, publicName: "Alex M." as string | null | undefined,
    goalSec: 6300, onJoined: vi.fn(), onNameSaved: vi.fn(), showToast: vi.fn(), ...p };
  render(<RaceGroupCard {...props}/>);
  return props;
};

beforeEach(() => { h.group = { in: false }; h.markGroupSeen.mockReset().mockResolvedValue(true); h.fetchInvitePreview.mockReset(); });
afterEach(cleanup);

describe("RaceGroupCard", () => {
  it("holds the entry row's place while loading, so nothing moves when the read lands", async () => {
    let resolve: (g: RaceGroupState) => void = () => {};
    vi.mocked(fetchRaceGroup).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    card();
    const holder = document.querySelector(".invisible");
    expect(holder).not.toBeNull();
    expect(holder?.getAttribute("aria-hidden")).toBe("true");
    resolve({ in: false });
    expect(await screen.findByRole("button", { name: "Invite someone" })).toBeInTheDocument();
    expect(document.querySelector(".invisible")).toBeNull();
  });

  it("holds nothing while loading where no entry row will show", () => {
    vi.mocked(fetchRaceGroup).mockImplementationOnce(() => new Promise(() => {}));
    card({ canStart: false });
    expect(document.body.textContent).toBe("");
  });

  it("tells the hub the news is spent once the group is marked seen", async () => {
    h.group = inGroup();
    const clearGroupNews = vi.fn();
    card({ clearGroupNews });
    await waitFor(() => expect(clearGroupNews).toHaveBeenCalledWith("e1"));
  });

  it("tells the hub the news is void when the runner leaves", async () => {
    h.group = inGroup();
    vi.mocked(leaveGroup).mockResolvedValue(true);
    const clearGroupNews = vi.fn();
    card({ clearGroupNews });
    await screen.findByText("Running it together · 3 of you");
    clearGroupNews.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(await screen.findByRole("button", { name: "Leave the group" }));
    fireEvent.click(await screen.findByRole("button", { name: "Leave" }));
    await waitFor(() => expect(clearGroupNews).toHaveBeenCalledWith("e1"));
  });

  it("offers one row to start when the runner is in no group", async () => {
    card();
    expect(await screen.findByText("Running it with someone?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Invite someone" }));
    expect(await screen.findByRole("dialog", { name: "Invite someone" })).toBeInTheDocument();
  });

  it("shows outsiders nothing, and no offer where a group can't start", async () => {
    card({ canStart: false });
    await waitFor(() => expect(fetchRaceGroup).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 0));
    expect(document.body.textContent).toBe("");
  });

  it("hides the card when the read failed, rather than offer a second group", async () => {
    h.group = null;
    card();
    await waitFor(() => expect(fetchRaceGroup).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 0));
    expect(document.body.textContent).toBe("");
  });

  it("lists the members with their goals, marks the runner, and marks the group seen", async () => {
    h.group = inGroup();
    card();
    expect(await screen.findByText("Running it together · 3 of you")).toBeInTheDocument();
    expect(screen.getByText("Marta G.")).toBeInTheDocument();
    expect(screen.getByText("(you)")).toBeInTheDocument();
    expect(screen.getByText("Goal 1:30:00")).toBeInTheDocument();
    expect(screen.getByText("No goal shown")).toBeInTheDocument();
    await waitFor(() => expect(h.markGroupSeen).toHaveBeenCalledWith("u1", ["e1"]));
  });

  it("renders for a membership on a race that isn't on the list, with Manage and Leave", async () => {
    h.group = inGroup();
    card({ canStart: false });
    expect(await screen.findByText("Running it together · 3 of you")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    expect(await screen.findByRole("button", { name: "Leave the group" })).toBeInTheDocument();
  });

  it("drops Invite once the race is over, keeping Manage", async () => {
    h.group = inGroup({ canInvite: false, link: null });
    card({ canStart: false });
    await screen.findByText("Running it together · 3 of you");
    expect(screen.queryByRole("button", { name: "Invite someone else" })).toBeNull();
    expect(screen.getByRole("button", { name: "Manage" })).toBeInTheDocument();
  });

  it("opens the join sheet for an invite handed to it, and joins nothing by itself", async () => {
    h.fetchInvitePreview.mockResolvedValue({ kind: "preview", preview: { state: "ok", editionId: "e1", inviter: "Marta G.", count: 2,
      race: { name: "Bilbao Half", date: "2027-04-11", distanceKm: 21.1, city: "Bilbao" } } });
    card({ joinToken: "c".repeat(32), canStart: false });
    expect(await screen.findByText("Joining as Alex M.")).toBeInTheDocument();
    expect(screen.getByText("Run it with Marta G. and 1 other?")).toBeInTheDocument();
  });
});
