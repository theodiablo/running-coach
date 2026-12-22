import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../native", () => ({ isNative: true, isAndroid: true, isIos: false, platform: "android" }));

type Listener = (e: { actionId: string; notification?: { extra?: unknown } }) => void;
let listener: Listener | null = null;
const remove = vi.fn(async () => {});
const listChannels = vi.fn(async () => ({ channels: [] as Array<{ id: string; importance: number }> }));
vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: {
    addListener: vi.fn(async (_event: string, cb: Listener) => { listener = cb; return { remove }; }),
    listChannels: () => listChannels(),
  },
}));

const { notifTap, listenNotifTaps } = await import("./taps");
const { channelMuted, notifKindOf } = await import("./kinds");

beforeEach(() => { listener = null; vi.clearAllMocks(); });

describe("notifTap", () => {
  it("routes a session reminder to its session", () => {
    expect(notifTap({ kind: "session-reminder", target: "session", sessionId: "a" })).toEqual({ kind: "session", target: "session" });
  });

  it("routes the check-in to what's next", () => {
    expect(notifTap({ kind: "plan-checkin", target: "whatsNext" })).toEqual({ kind: "checkin", target: "whatsNext" });
  });

  it("falls back to the session for a reminder scheduled before targets existed", () => {
    expect(notifTap({ kind: "session-reminder", sessionId: "a" })).toEqual({ kind: "session", target: "session" });
  });

  it("ignores notifications that are not ours", () => {
    expect(notifTap({ kind: "something-else" })).toBeNull();
    expect(notifTap(undefined)).toBeNull();
    expect(notifKindOf(null)).toBeNull();
  });
});

describe("listenNotifTaps", () => {
  it("reports a tap on one of ours", async () => {
    const onTap = vi.fn();
    listenNotifTaps(onTap);
    await Promise.resolve();
    listener!({ actionId: "tap", notification: { extra: { kind: "session-reminder" } } });
    expect(onTap).toHaveBeenCalledWith({ kind: "session", target: "session" });
  });

  it("ignores a dismissal and a foreign notification", async () => {
    const onTap = vi.fn();
    listenNotifTaps(onTap);
    await Promise.resolve();
    listener!({ actionId: "dismiss", notification: { extra: { kind: "session-reminder" } } });
    listener!({ actionId: "tap", notification: { extra: { kind: "run-recording" } } });
    expect(onTap).not.toHaveBeenCalled();
  });

  it("stops reporting once removed, even for an event already in flight", async () => {
    const onTap = vi.fn();
    const stop = listenNotifTaps(onTap);
    await Promise.resolve();
    stop();
    listener!({ actionId: "tap", notification: { extra: { kind: "session-reminder" } } });
    await Promise.resolve();
    expect(onTap).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });
});

describe("channelMuted", () => {
  it("is true only when the OS reports the channel with no importance", async () => {
    listChannels.mockResolvedValueOnce({ channels: [{ id: "session-reminders", importance: 0 }, { id: "plan-checkins", importance: 3 }] });
    await expect(channelMuted("session")).resolves.toBe(true);
    listChannels.mockResolvedValueOnce({ channels: [{ id: "session-reminders", importance: 0 }, { id: "plan-checkins", importance: 3 }] });
    await expect(channelMuted("checkin")).resolves.toBe(false);
  });

  it("is false for a channel that was never created, and when the bridge fails", async () => {
    await expect(channelMuted("session")).resolves.toBe(false);
    listChannels.mockRejectedValueOnce(new Error("bridge unavailable"));
    await expect(channelMuted("session")).resolves.toBe(false);
  });
});
