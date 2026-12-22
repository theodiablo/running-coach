import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { SESSION_NOTIF_AUTH_KEY, SESSION_NOTIF_DISCLOSED_KEY } from "../constants";
import type { SettingsState } from "../types";

const native = vi.hoisted(() => ({ isNative: true }));
vi.mock("../native", () => ({ get isNative() { return native.isNative; }, isAndroid: true, isIos: false, platform: "android" }));
const track = vi.fn();
vi.mock("../telemetry", () => ({ track: (...a: unknown[]) => track(...a) }));
const requestReminderPermission = vi.fn(async () => true);
vi.mock("../notify/sessionReminders", () => ({
  hasReminderGrant: () => localStorage.getItem(SESSION_NOTIF_AUTH_KEY) === "1",
  refreshReminderGrant: async () => localStorage.getItem(SESSION_NOTIF_AUTH_KEY) === "1",
  requestReminderPermission: (...a: unknown[]) => requestReminderPermission(...a as []),
  ladderSince: () => "",
  resetLadderSince: () => {},
  REMINDER_GRANT_EVENT: "rc-reminder-grant",
}));

const { OnboardingReminderRow } = await import("./OnboardingReminderRow");

afterEach(cleanup);
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); native.isNative = true; });

const renderRow = () => {
  const saveSettings = vi.fn();
  render(<OnboardingReminderRow settings={{} as SettingsState} saveSettings={saveSettings}/>);
  return saveSettings;
};
const toggle = () => screen.getByRole("switch", { name: "Remind me before each session" });

describe("onboarding reminders row", () => {
  it("is absent on the web", () => {
    native.isNative = false;
    renderRow();
    expect(screen.queryByText("Remind me before each session")).toBeNull();
  });

  it("starts off, and nothing is asked until the runner turns it on", () => {
    const saveSettings = renderRow();
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(requestReminderPermission).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("goes through the primer, then the OS permission, then saves the preference", async () => {
    const saveSettings = renderRow();
    fireEvent.click(toggle());
    expect(requestReminderPermission).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Turn on reminders" }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ sessionReminders: true })));
    expect(requestReminderPermission).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(SESSION_NOTIF_DISCLOSED_KEY)).toBe("1");
    expect(track).toHaveBeenCalledWith("session_reminders_toggled", { on: true, from: "onboarding" });
  });

  it("declining the primer leaves it off with nothing asked", () => {
    const saveSettings = renderRow();
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(requestReminderPermission).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(toggle()).toHaveAttribute("aria-checked", "false");
  });

  it("leaves it off when the OS permission is declined", async () => {
    requestReminderPermission.mockResolvedValueOnce(false);
    localStorage.setItem(SESSION_NOTIF_DISCLOSED_KEY, "1");
    const saveSettings = renderRow();
    fireEvent.click(toggle());
    await screen.findByText(/Notifications are turned off/);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(toggle()).toHaveAttribute("aria-checked", "false");
  });
});
