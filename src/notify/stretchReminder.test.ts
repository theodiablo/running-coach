// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { SESSION_NOTIF_AUTH_KEY } from "../constants";

vi.mock("../native", () => ({ isNative: true, isAndroid: true, isIos: false, platform: "android" }));
vi.mock("../geo/notifications", () => ({ requestRunNotifications: vi.fn(async () => true) }));

const schedule = vi.fn<(o: unknown) => Promise<void>>();
const cancel = vi.fn<(o: unknown) => Promise<void>>();
const getPending = vi.fn(async () => ({ notifications: [] as Array<Record<string, unknown>> }));
const createChannel = vi.fn<(o: unknown) => Promise<void>>();
const checkPermissions = vi.fn(async () => ({ display: "granted" }));
vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: { schedule, cancel, getPending, createChannel, checkPermissions },
}));

const { syncStretchReminder } = await import("./stretchReminder");

const due = { id: 42, at: new Date(2026, 2, 11, 8, 30), min: 8, race: false };
const pendingMix = [
  { id: 1, extra: { kind: "session-reminder" } },
  { id: 5, extra: { kind: "stretch-reminder" } },
];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem(SESSION_NOTIF_AUTH_KEY, "1");
  getPending.mockResolvedValue({ notifications: [] });
  checkPermissions.mockResolvedValue({ display: "granted" });
});

describe("syncStretchReminder", () => {
  it("schedules on its own silent channel, tagged as its own kind", async () => {
    await syncStretchReminder(due);
    expect(createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: "stretching", importance: 2 }));
    const sent = (schedule.mock.calls[0]![0] as { notifications: Array<Record<string, unknown>> }).notifications;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ id: 42, channelId: "stretching", extra: { kind: "stretch-reminder", target: "stretch" } });
    expect(sent[0]!.title).toBe("Recovery mobility · 8 min");
  });

  it("replaces its own pending one and leaves the training reminders alone", async () => {
    getPending.mockResolvedValue({ notifications: pendingMix });
    await syncStretchReminder(due);
    expect(cancel).toHaveBeenCalledWith({ notifications: [{ id: 5 }] });
  });

  it("only cancels when none is wanted", async () => {
    getPending.mockResolvedValue({ notifications: pendingMix });
    await syncStretchReminder(null);
    expect(cancel).toHaveBeenCalledWith({ notifications: [{ id: 5 }] });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("schedules nothing without the OS grant on this device", async () => {
    checkPermissions.mockResolvedValue({ display: "denied" });
    await syncStretchReminder(due);
    expect(schedule).not.toHaveBeenCalled();
  });

  it("makes no health claim in its copy", async () => {
    await syncStretchReminder(due);
    const sent = (schedule.mock.calls[0]![0] as { notifications: Array<{ title: string; body: string }> }).notifications[0]!;
    expect(sent.title + " " + sent.body).not.toMatch(/recover faster|sore|injur|prevent/i);
  });
});

describe("the grant arriving on this device", () => {
  it("announces itself once, so a preference that was already on gets scheduled", async () => {
    vi.resetModules();
    const { refreshReminderGrant, REMINDER_GRANT_EVENT } = await import("./sessionReminders");
    localStorage.removeItem(SESSION_NOTIF_AUTH_KEY);
    const heard = vi.fn();
    window.addEventListener(REMINDER_GRANT_EVENT, heard);
    await refreshReminderGrant();
    await refreshReminderGrant();
    window.removeEventListener(REMINDER_GRANT_EVENT, heard);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("does not announce itself again when the marker cannot be written", async () => {
    vi.resetModules();
    const { refreshReminderGrant, REMINDER_GRANT_EVENT } = await import("./sessionReminders");
    localStorage.removeItem(SESSION_NOTIF_AUTH_KEY);
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    const heard = vi.fn();
    window.addEventListener(REMINDER_GRANT_EVENT, heard);
    for (let i = 0; i < 4; i++) await refreshReminderGrant();
    window.removeEventListener(REMINDER_GRANT_EVENT, heard);
    full.mockRestore();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
