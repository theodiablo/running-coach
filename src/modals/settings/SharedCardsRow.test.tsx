import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import { SettingsModal } from "../SettingsModal";
import { dismissTop } from "../../utils/backDismiss";
import * as pub from "../../share/shareLinkPublish";
import type { SettingsState, UserContextState } from "../../types";

vi.mock("../../share/shareLinkPublish", async (orig) => ({
  ...(await orig<typeof import("../../share/shareLinkPublish")>()), listMyCards: vi.fn(), shareLinksOn: vi.fn(),
}));
beforeEach(() => { vi.mocked(pub.shareLinksOn).mockResolvedValue(false); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const props = {
  settings: {} as SettingsState, saveSettings: () => {}, userContext: {} as UserContextState, saveUserContext: () => {},
  onBackup: () => {}, onRestore: () => {}, onFeedback: () => {}, onClose: () => {},
};
const card = { token: "AAAAAAAAAAAAAAAAAAAAAA", runId: "r1", style: "route", createdAt: "2026-12-01T10:00:00Z" };

describe("Settings › Account › Shared run cards", () => {
  it("shows the row with its count once a card exists, and opens the page; back returns to Account", async () => {
    vi.mocked(pub.listMyCards).mockResolvedValue([card]);
    render(<SettingsModal {...props} />);
    fireEvent.click(screen.getByText("Account"));
    fireEvent.click(await screen.findByRole("button", { name: /Shared run cards \(1\)/ }));
    expect(await screen.findByText(/Route · /)).toBeInTheDocument();
    act(() => { dismissTop(); });
    expect(screen.getByText("Your name")).toBeInTheDocument();
  });

  it("hides the row while nothing is shared and the feature is off, and shows it when the feature is on", async () => {
    vi.mocked(pub.listMyCards).mockResolvedValue([]);
    render(<SettingsModal {...props} />);
    fireEvent.click(screen.getByText("Account"));
    await waitFor(() => expect(pub.listMyCards).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Shared run cards/ })).toBeNull();
    cleanup();
    vi.mocked(pub.shareLinksOn).mockResolvedValue(true);
    render(<SettingsModal {...props} />);
    fireEvent.click(screen.getByText("Account"));
    expect(await screen.findByRole("button", { name: /Shared run cards \(0\)/ })).toBeInTheDocument();
  });

  it("shows the row without a count when the list read fails but the feature is on, and hides it when it is off", async () => {
    vi.mocked(pub.listMyCards).mockResolvedValue(null);
    vi.mocked(pub.shareLinksOn).mockResolvedValue(true);
    render(<SettingsModal {...props} />);
    fireEvent.click(screen.getByText("Account"));
    expect(await screen.findByRole("button", { name: "Shared run cards" })).toBeInTheDocument();
    cleanup();
    vi.mocked(pub.shareLinksOn).mockResolvedValue(false);
    render(<SettingsModal {...props} />);
    fireEvent.click(screen.getByText("Account"));
    await waitFor(() => expect(pub.shareLinksOn).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: /Shared run cards/ })).toBeNull();
  });

  it("deep-links straight to the page, and back closes settings", async () => {
    vi.mocked(pub.listMyCards).mockResolvedValue([card]);
    const onClose = vi.fn();
    render(<SettingsModal {...props} initialPage="sharedCards" onClose={onClose} />);
    expect(await screen.findByText(/Route · /)).toBeInTheDocument();
    act(() => { dismissTop(); });
    expect(onClose).toHaveBeenCalled();
  });
});
