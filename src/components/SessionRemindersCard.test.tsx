import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import { SESSION_NOTIF_AUTH_KEY, SESSION_NOTIF_DISCLOSED_KEY } from "../constants";
import type { Plan, SettingsState } from "../types";

vi.mock("../native", () => ({ isNative: true, isAndroid: true, isIos: false, platform: "android" }));

const requestReminderPermission = vi.fn(async () => true);
vi.mock("../notify/sessionReminders", () => ({
  hasReminderGrant: () => localStorage.getItem(SESSION_NOTIF_AUTH_KEY) === "1",
  refreshReminderGrant: async () => localStorage.getItem(SESSION_NOTIF_AUTH_KEY) === "1",
  requestReminderPermission: (...a: unknown[]) => requestReminderPermission(...a as []),
  ladderSince: () => "",
  resetLadderSince: () => {},
  REMINDER_GRANT_EVENT: "rc-reminder-grant",
}));

const channelMuted = vi.fn(async () => false);
vi.mock("../notify/kinds", () => ({ channelMuted: () => channelMuted() }));

const { SessionRemindersCard } = await import("./SessionRemindersCard");

afterEach(cleanup);
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });

const plan = {weeks: [{weekNumber: 1, startDate: "2026-03-09", phase: "base", sessions: [
  {id: "a", date: "2026-03-12", type: "EASY", desc: "Easy run 5km", km: 5, pace: 360},
]}]} as unknown as Plan;

const renderCard = (settings: Partial<SettingsState>) => {
  const saveSettings = vi.fn();
  render(<SessionRemindersCard settings={settings as SettingsState} saveSettings={saveSettings} plan={plan}/>);
  return saveSettings;
};

describe("turning reminders off", () => {
  it("is one tap, and writes the preference off", () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    const saveSettings = renderCard({sessionReminders: true});

    const toggle = screen.getByRole("checkbox", {name: /Training reminders/i});
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);

    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({sessionReminders: false}));
  });

  it("does not re-prompt for permission on the way out", () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    renderCard({sessionReminders: true});
    fireEvent.click(screen.getByRole("checkbox", {name: /Training reminders/i}));
    expect(requestReminderPermission).not.toHaveBeenCalled();
  });

  it("hides the timing controls once off", () => {
    renderCard({sessionReminders: false});
    expect(screen.queryByLabelText("Remind me at")).toBeNull();
  });
});

describe("turning reminders on", () => {
  it("shows the disclosure before any OS prompt, the first time", () => {
    const saveSettings = renderCard({sessionReminders: false});
    fireEvent.click(screen.getByRole("checkbox", {name: /Training reminders/i}));

    expect(screen.getByText("Running Coach can send you a", {exact: false})).toBeInTheDocument();
    // Nothing enabled and nothing prompted until the runner accepts.
    expect(requestReminderPermission).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("declining the disclosure leaves reminders off", () => {
    const saveSettings = renderCard({sessionReminders: false});
    fireEvent.click(screen.getByRole("checkbox", {name: /Training reminders/i}));
    fireEvent.click(screen.getByRole("button", {name: "Not now"}));

    expect(saveSettings).not.toHaveBeenCalled();
    expect(localStorage.getItem(SESSION_NOTIF_DISCLOSED_KEY)).toBeNull();
  });

  it("enables only after the grant comes back", async () => {
    const saveSettings = renderCard({sessionReminders: false});
    fireEvent.click(screen.getByRole("checkbox", {name: /Training reminders/i}));
    fireEvent.click(screen.getByRole("button", {name: "Turn on reminders"}));

    await vi.waitFor(() => expect(requestReminderPermission).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({sessionReminders: true})));
  });

  it("stays off and explains itself when the OS grant is refused", async () => {
    requestReminderPermission.mockResolvedValueOnce(false);
    const saveSettings = renderCard({sessionReminders: false});
    fireEvent.click(screen.getByRole("checkbox", {name: /Training reminders/i}));
    fireEvent.click(screen.getByRole("button", {name: "Turn on reminders"}));

    await vi.waitFor(() => expect(screen.getByText(/Notifications are turned off/)).toBeInTheDocument());
    expect(saveSettings).not.toHaveBeenCalled();
  });
});

// The synced preference arrives true on a freshly installed second phone where
// no OS grant exists. Before the fix the toggle read "on" and offered only
// "turn off", so the permission prompt was unreachable and the card promised a
// next reminder that could never fire.
describe("a second device with the preference already synced on", () => {
  it("shows the toggle as off, because nothing is actually scheduled here", () => {
    renderCard({sessionReminders: true});
    expect(screen.getByRole("checkbox", {name: /Training reminders/i})).not.toBeChecked();
  });

  it("does not claim a next reminder", () => {
    renderCard({sessionReminders: true});
    expect(screen.queryByText(/Next reminder/)).toBeNull();
  });

  it("can still reach the permission prompt", async () => {
    localStorage.setItem(SESSION_NOTIF_DISCLOSED_KEY, "1");
    renderCard({sessionReminders: true});
    fireEvent.click(screen.getByRole("checkbox", {name: /Training reminders/i}));
    await vi.waitFor(() => expect(requestReminderPermission).toHaveBeenCalled());
  });

  it("shows as on once this device is granted too", async () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    renderCard({sessionReminders: true});
    await vi.waitFor(() =>
      expect(screen.getByRole("checkbox", {name: /Training reminders/i})).toBeChecked());
  });
});

describe("timing controls", () => {
  beforeEach(() => localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1"));

  it("defaults to the evening before at 18:00", () => {
    renderCard({sessionReminders: true});
    expect(screen.getByLabelText("Remind me at")).toHaveValue("18:00");
    expect(screen.getByLabelText("When")).toHaveValue("1");
  });

  it("saves a changed time", () => {
    const saveSettings = renderCard({sessionReminders: true});
    fireEvent.change(screen.getByLabelText("Remind me at"), {target: {value: "07:30"}});
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({reminderTime: "07:30"}));
  });

  it("saves a switch to the morning of the session", () => {
    const saveSettings = renderCard({sessionReminders: true});
    fireEvent.change(screen.getByLabelText("When"), {target: {value: "0"}});
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({reminderLeadDays: 0}));
  });
});

describe("reminders that went quiet", () => {
  it("says they are paused, not that there is no plan", () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    const far = new Date(); far.setDate(far.getDate() + 3);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const back = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
    const gone = Array.from({length: 8}, (_, i) => ({id: "p" + i, date: back(20 - i), type: "EASY", desc: "Easy", km: 5, pace: 360}));
    const quiet = {weeks: [{weekNumber: 1, startDate: back(20), phase: "base", sessions: [...gone, {id: "a", date: iso(far), type: "EASY", desc: "Easy", km: 5, pace: 360}]}]} as unknown as Plan;
    render(<SessionRemindersCard settings={{sessionReminders: true} as SettingsState} saveSettings={vi.fn()} plan={quiet}/>);
    expect(screen.getByText(/Paused until your next run\./i)).toBeInTheDocument();
  });
});

describe("the channel muted in Android's settings", () => {
  it("keeps the switch on and says where the mute is", async () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    channelMuted.mockResolvedValueOnce(true);
    renderCard({sessionReminders: true});

    expect(await screen.findByText(/muted in your phone's notification settings/i)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", {name: /Training reminders/i})).toBeChecked();
  });

  it("says nothing while the preference itself is off", async () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    channelMuted.mockResolvedValueOnce(true);
    renderCard({sessionReminders: false});
    await act(async () => {});
    expect(channelMuted).toHaveBeenCalled();
    expect(screen.queryByText(/muted in your phone's notification settings/i)).toBeNull();
    expect(screen.getByRole("checkbox", {name: /Training reminders/i})).toBeEnabled();
  });

  it("still lets the runner turn the preference off, which the check-ins ride too", async () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    channelMuted.mockResolvedValueOnce(true);
    const saveSettings = renderCard({sessionReminders: true});
    await screen.findByText(/muted in your phone's notification settings/i);
    const toggle = screen.getByRole("checkbox", {name: /Training reminders/i});
    fireEvent.click(toggle);
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({sessionReminders: false}));
  });
});

describe("the stretching row", () => {
  it("is off until asked for, and turns suggestions back on with it", async () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    localStorage.setItem(SESSION_NOTIF_DISCLOSED_KEY, "1");
    const saveSettings = renderCard({sessionReminders: true, stretchSuggest: false});
    const toggle = screen.getByRole("checkbox", {name: /Stretching/i});
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);
    await act(async () => {});
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({stretchReminders: true, stretchSuggest: true}));
  });

  it("turns off alone, leaving the training reminders on", () => {
    localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
    const saveSettings = renderCard({sessionReminders: true, stretchReminders: true});
    fireEvent.click(screen.getByRole("checkbox", {name: /Stretching/i}));
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({stretchReminders: false, sessionReminders: true}));
  });

  it("shows its own disclosure the first time on this device", () => {
    renderCard({});
    fireEvent.click(screen.getByRole("checkbox", {name: /Stretching/i}));
    expect(screen.getByText(/the morning after a long run/i, {selector: "strong"})).toBeInTheDocument();
    expect(screen.getByRole("dialog", {name: "Stretching reminders"})).toBeInTheDocument();
  });
});
