// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WIDGET_SEED_KEY, WIDGET_SINCE_KEY } from "../constants";
import type { SettingsState } from "../types";

const native = vi.hoisted(() => ({ isAndroid: true, isIos: false, ladder: "", calls: [] as string[], payloads: [] as string[], listeners: [] as ((e: unknown) => void)[] }));
vi.mock("../native", () => ({ get isAndroid() { return native.isAndroid; }, get isIos() { return native.isIos; } }));
vi.mock("../notify/sessionReminders", () => ({ ladderSince: () => native.ladder, resetLadderSince: () => { native.ladder = "reset"; } }));
// A proxy like registerPlugin's: every property is a method, `then` included.
vi.mock("@capacitor/core", () => ({
  registerPlugin: () => new Proxy({}, {
    get: (_t, name: string) => async (a: unknown, b?: (e: unknown) => void) => {
      native.calls.push(name);
      if (name === "then") throw new Error("Plugin.then() is not implemented");
      if (name === "setPayload") native.payloads.push((a as { json: string }).json);
      if (name === "addListener") { native.listeners.push(b!); return { remove: () => {} }; }
      if (name === "status") return { pinSupported: true, count: 2 };
      if (name === "requestPin") return { requested: true };
      return {};
    },
  }),
}));

const input = { plan: null, runs: [], settings: { distanceKm: 10, raceDate: "", maxHR: 0, restHR: 60 } as unknown as SettingsState, today: "2026-03-09" };
const load = () => import("./homeWidget");

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  Object.assign(native, { isAndroid: true, isIos: false, ladder: "", calls: [], payloads: [], listeners: [] });
});

describe("home widget seam", () => {
  it("syncs and listens on iPhone, where nothing can place a widget", async () => {
    Object.assign(native, { isAndroid: false, isIos: true });
    const w = await load();
    await w.syncHomeWidget(input);
    expect(native.payloads).toHaveLength(1);
    expect((await w.homeWidgetStatus()).supported).toBe(true);
    expect(await w.requestWidgetPin("small")).toBe(false);
    expect(native.calls).not.toContain("requestPin");
    w.listenWidgetTaps(() => {});
    expect(native.calls).toContain("addListener");
  });

  it("does nothing off Android and iPhone", async () => {
    native.isAndroid = false;
    const w = await load();
    await w.syncHomeWidget(input);
    await w.clearHomeWidget();
    expect(await w.homeWidgetStatus()).toEqual({ supported: false, pinSupported: false, count: 0 });
    expect(await w.requestWidgetPin("small")).toBe(false);
    w.listenWidgetTaps(() => {});
    expect(native.calls).toEqual([]);
  });

  it("does not re-send an identical payload, and sends it again after a clear", async () => {
    const w = await load();
    await w.syncHomeWidget(input);
    await w.syncHomeWidget(input);
    expect(native.payloads).toHaveLength(1);
    await w.clearHomeWidget();
    await w.syncHomeWidget(input);
    expect(native.calls).toEqual(["setPayload", "clear", "setPayload"]);
  });

  it("keeps a clear behind a sync still waiting on the reminders", async () => {
    const w = await load();
    let done = () => {};
    const sync = w.syncHomeWidget(input, new Promise<void>(r => { done = r; }));
    const clear = w.clearHomeWidget();
    done();
    await Promise.all([sync, clear]);
    expect(native.calls).toEqual(["setPayload", "clear"]);
  });

  it("answers status and pin without resolving the proxy", async () => {
    const w = await load();
    expect(await w.homeWidgetStatus()).toEqual({ supported: true, pinSupported: true, count: 2 });
    expect(await w.requestWidgetPin("large")).toBe(true);
    expect(native.calls).not.toContain("then");
  });

  it("reads without writing, so a render never creates the marks", async () => {
    const w = await load();
    expect(w.widgetLadderSince("2026-03-09")).toBe("2026-03-09");
    w.buildHomeWidgetPayload(input);
    expect(localStorage.length).toBe(0);
  });

  it("restarts both ladders when a check-in is answered", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-20T09:00:00"));
    localStorage.setItem(WIDGET_SINCE_KEY, "2026-03-01");
    const w = await load();
    w.answerWidgetCheckin();
    expect(native.ladder).toBe("reset");
    expect(localStorage.getItem(WIDGET_SINCE_KEY)).toBe("2026-03-20");
    vi.useRealTimers();
  });

  it("drops a tap received over a minute ago, on delivery", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-09T09:00:00"));
    const w = await load();
    const seen = vi.fn(), late = vi.fn();
    const stop = w.listenWidgetTaps(seen);
    native.listeners[0]!({ state: "run", target: "home", at: Date.now() - 61_000 });
    expect(seen).not.toHaveBeenCalled();
    native.listeners[0]!({ state: "run", target: "home", at: Date.now() - 59_000 });
    expect(seen).toHaveBeenCalledOnce();
    stop();
    native.listeners[0]!({ state: "run", target: "home", at: Date.now() });
    vi.advanceTimersByTime(61_000);
    w.listenWidgetTaps(late);
    expect(late).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("forgets a held tap on sign-out", async () => {
    const w = await load();
    w.listenWidgetTaps(() => {})();
    native.listeners[0]!({ state: "run", target: "home" });
    await w.clearHomeWidget();
    const next = vi.fn();
    w.listenWidgetTaps(next);
    expect(next).not.toHaveBeenCalled();
  });

  it("starts its own ladder day once, prefers the reminders', and keeps one seed", async () => {
    const w = await load();
    await w.syncHomeWidget(input);
    expect(w.widgetLadderSince("2026-03-20")).toBe("2026-03-09");
    native.ladder = "2026-03-15";
    expect(w.widgetLadderSince("2026-03-20")).toBe("2026-03-15");
    const seed = localStorage.getItem(WIDGET_SEED_KEY);
    expect(Number(seed)).toBeGreaterThan(0);
    await w.clearHomeWidget();
    expect(localStorage.getItem(WIDGET_SINCE_KEY)).toBeNull();
    expect(localStorage.getItem(WIDGET_SEED_KEY)).toBe(seed);
  });

  it("validates a tap against the enums", async () => {
    const { widgetTap } = await load();
    expect(widgetTap({ state: "comeback", line: "got15", target: "start" })).toEqual({ state: "comeback", line: "got15", target: "start" });
    expect(widgetTap({ state: "rest", line: "nope", target: "home" })).toEqual({ state: "rest", target: "home" });
    expect(widgetTap({ state: "nope", target: "home" })).toBeNull();
    expect(widgetTap({ state: "rest", target: "settings" })).toBeNull();
    expect(widgetTap(undefined)).toBeNull();
  });

  it("delivers a cold-start tap once, even if its first listener left", async () => {
    const w = await load();
    const first = vi.fn(), second = vi.fn(), third = vi.fn();
    w.listenWidgetTaps(first)();
    native.listeners[0]!({ state: "run", target: "home" });
    w.listenWidgetTaps(second)();
    w.listenWidgetTaps(third);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledExactlyOnceWith({ state: "run", target: "home" });
    expect(third).not.toHaveBeenCalled();
    expect(native.listeners).toHaveLength(1);
  });
});
