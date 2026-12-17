import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ save: vi.fn(), fetch: vi.fn(), groups: vi.fn(), leave: vi.fn(), races: vi.fn() }));
vi.mock("../../db", () => ({ currentUserId: () => "u1" }));
vi.mock("../../publicName", async (orig) => ({
  ...(await orig<typeof import("../../publicName")>()),
  savePublicName: h.save,
  fetchPublicName: h.fetch,
}));

vi.mock("../../raceGroup", () => ({ fetchMyGroups: h.groups, leaveGroup: h.leave }));
vi.mock("../../races", () => ({ listKnownRaces: h.races }));

const { PublicNamePage } = await import("./PublicNamePage");

const page = (publicName: string | null | undefined) => {
  const props = { publicName, onSaved: vi.fn(), showToast: vi.fn() };
  render(<PublicNamePage {...props}/>);
  return props;
};

beforeEach(() => {
  h.save.mockReset().mockResolvedValue(true); h.fetch.mockReset();
  h.groups.mockReset().mockResolvedValue([]); h.leave.mockReset().mockResolvedValue(true); h.races.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

describe("PublicNamePage", () => {
  it("saves a trimmed name and previews it", async () => {
    const props = page(null);
    fireEvent.change(screen.getByLabelText("Name other runners see"), { target: { value: "  Alex   M. " } });
    expect(screen.getByText("Alex M.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.save).toHaveBeenCalledWith("u1", "Alex M."));
    expect(props.onSaved).toHaveBeenCalledWith("Alex M.");
  });

  it("says what's wrong inline and won't save it", () => {
    page(null);
    fireEvent.change(screen.getByLabelText("Name other runners see"), { target: { value: "alex.com" } });
    expect(screen.getByText("No links or email addresses.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("removes the name", async () => {
    const props = page("Alex M.");
    fireEvent.click(screen.getByRole("button", { name: "Remove my public name" }));
    await waitFor(() => expect(h.save).toHaveBeenCalledWith("u1", null));
    expect(props.onSaved).toHaveBeenCalledWith(null);
  });

  it("keeps the old name when a save fails", async () => {
    h.save.mockResolvedValue(false);
    const props = page("Alex M.");
    fireEvent.change(screen.getByLabelText("Name other runners see"), { target: { value: "Alex" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith(expect.stringMatching(/Couldn't save/), "error"));
    expect(props.onSaved).not.toHaveBeenCalled();
  });

  it("offers a retry, not an empty field, when the name couldn't be read", async () => {
    h.fetch.mockResolvedValue("Alex M.");
    const props = page(undefined);
    expect(screen.queryByLabelText("Name other runners see")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(props.onSaved).toHaveBeenCalledWith("Alex M."));
  });

  describe("your groups", () => {
    const withGroups = () => {
      h.groups.mockResolvedValue([{ editionId: "e1", seenAt: "" }, { editionId: "gone", seenAt: "" }]);
      h.races.mockResolvedValue([{ name: "Bilbao Half", editions: [{ id: "e1", date: "2027-04-11" }] }]);
    };

    it("lists each group with a race label, and a plain label for a race it can't find", async () => {
      withGroups();
      page("Alex M.");
      expect(await screen.findByText("Bilbao Half · 11 Apr 2027")).toBeInTheDocument();
      expect(screen.getByText("A race")).toBeInTheDocument();
    });

    it("lists nothing when there are no groups", async () => {
      page("Alex M.");
      await waitFor(() => expect(h.groups).toHaveBeenCalled());
      expect(screen.queryByText("Your groups")).toBeNull();
    });

    it("leaves a group after a confirm, by the plain delete", async () => {
      withGroups();
      const props = page("Alex M.");
      fireEvent.click(await screen.findByRole("button", { name: "Leave the group for Bilbao Half · 11 Apr 2027" }));
      expect(h.leave).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Leave" }));
      await waitFor(() => expect(h.leave).toHaveBeenCalledWith("u1", "e1"));
      await waitFor(() => expect(screen.queryByText("Bilbao Half · 11 Apr 2027")).toBeNull());
      expect(props.showToast).toHaveBeenCalledWith("You left the group.");
    });

    it("warns with the group count before removing the name, and removes only on the confirm", async () => {
      withGroups();
      const props = page("Alex M.");
      await screen.findByText("Bilbao Half · 11 Apr 2027");
      fireEvent.click(screen.getByRole("button", { name: "Remove my public name" }));
      expect(screen.getByText("Removing your name also takes you out of your groups (2).")).toBeInTheDocument();
      expect(h.save).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(h.save).toHaveBeenCalledWith("u1", null));
      expect(props.onSaved).toHaveBeenCalledWith(null);
    });
  });
});
