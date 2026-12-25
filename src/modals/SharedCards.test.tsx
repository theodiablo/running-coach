import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within, act } from "@testing-library/react";
import { SharedAsLink } from "./SharedAsLink";
import { SharedCardsPage } from "./settings/SharedCardsPage";
import { dismissTop } from "../utils/backDismiss";
import * as pub from "../share/shareLinkPublish";

vi.mock("../share/shareLinkPublish", async (orig) => ({
  ...(await orig<typeof import("../share/shareLinkPublish")>()),
  listMyCards: vi.fn(), removeCard: vi.fn(), removeAllCards: vi.fn(),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const T1 = "AAAAAAAAAAAAAAAAAAAAAA", T2 = "BBBBBBBBBBBBBBBBBBBBBB";
const cards = [
  { token: T1, runId: "r1", style: "route", createdAt: "2026-12-01T10:00:00Z" },
  { token: T2, runId: "r2", style: "week", createdAt: "2026-12-02T10:00:00Z" },
];

// The read is scoped on the server: the fake honours the run id as the real query does.
const list = async (runId?: string) => (runId ? cards.filter(c => c.runId === runId) : cards);

describe("SharedAsLink (run detail)", () => {
  it("reads only this run's cards, never the whole list", async () => {
    vi.mocked(pub.listMyCards).mockImplementation(list);
    render(<SharedAsLink runId="r2" version={0} />);
    expect(await screen.findByText("Shared as a link")).toBeInTheDocument();
    expect(pub.listMyCards).toHaveBeenCalledWith("r2");
    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(1);
  });

  it("lists only this run's cards and removes one after a confirm that says previews stay", async () => {
    vi.mocked(pub.listMyCards).mockImplementation(list);
    vi.mocked(pub.removeCard).mockResolvedValue(true);
    const showToast = vi.fn();
    render(<SharedAsLink runId="r1" version={0} showToast={showToast} />);
    expect(await screen.findByText("Shared as a link")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Previews already sent stay in those chats/)).toBeInTheDocument();
    expect(pub.removeCard).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Stop sharing" }));
    await waitFor(() => expect(pub.removeCard).toHaveBeenCalledWith(T1));
    await waitFor(() => expect(screen.queryByText("Shared as a link")).toBeNull());
    expect(showToast).toHaveBeenCalledWith("Card removed");
  });

  it("renders nothing for a run with no card or an unreadable list, and Escape closes the confirm", async () => {
    vi.mocked(pub.listMyCards).mockResolvedValue(null);
    const { container } = render(<SharedAsLink runId="r1" version={0} />);
    await waitFor(() => expect(pub.listMyCards).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    cleanup();
    vi.mocked(pub.listMyCards).mockImplementation(list);
    render(<SharedAsLink runId="r2" version={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    act(() => { expect(dismissTop()).toBe(true); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("SharedCardsPage (settings)", () => {
  it("lists every card, removes one, then all, each behind a confirm", async () => {
    vi.mocked(pub.listMyCards).mockResolvedValue(cards);
    vi.mocked(pub.removeCard).mockResolvedValue(true);
    vi.mocked(pub.removeAllCards).mockResolvedValue(true);
    const onCount = vi.fn();
    render(<SharedCardsPage onCount={onCount} />);
    expect(await screen.findAllByRole("button", { name: "Remove" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]!);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Stop sharing" }));
    await waitFor(() => expect(pub.removeCard).toHaveBeenCalledWith(T1));
    await waitFor(() => expect(onCount).toHaveBeenLastCalledWith(1));
    fireEvent.click(screen.getByRole("button", { name: "Remove all" }));
    expect(pub.removeAllCards).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove all" }));
    await waitFor(() => expect(pub.removeAllCards).toHaveBeenCalled());
    expect(await screen.findByText("You haven't shared any cards as a link.")).toBeInTheDocument();
    expect(onCount).toHaveBeenLastCalledWith(0);
  });

  it("says a failed read is a failed read, with a retry, never an empty list", async () => {
    vi.mocked(pub.listMyCards).mockResolvedValueOnce(null).mockResolvedValueOnce([]);
    render(<SharedCardsPage />);
    expect(await screen.findByText(/Couldn't load your shared cards/)).toBeInTheDocument();
    expect(screen.queryByText(/haven't shared/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/haven't shared/)).toBeInTheDocument();
  });

  it("keeps a card listed and says so when the removal fails", async () => {
    vi.mocked(pub.listMyCards).mockResolvedValue(cards);
    vi.mocked(pub.removeCard).mockResolvedValue(false);
    const showToast = vi.fn();
    render(<SharedCardsPage showToast={showToast} />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Remove" }))[0]!);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Stop sharing" }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Couldn't remove the card. Try again.", "err"));
    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(2);
  });
});
