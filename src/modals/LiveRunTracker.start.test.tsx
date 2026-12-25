import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// Start and its permission wait: a run begins once granted, and never on a screen already gone.
const h = vi.hoisted(() => ({
  native: { isNative: false, isAndroid: false, isIos: false, platform: "web" },
  watch: vi.fn(() => ({})),
  request: vi.fn(async () => true),
}));
vi.mock("../native", () => h.native);
vi.mock("../geo/source", () => ({ geoSource: {
  isAvailable: () => true, checkPermissions: async () => true, requestPermissions: h.request, watchPosition: h.watch, clearWatch: vi.fn(),
} }));
vi.mock("../geo/disclosure", () => ({ isBgLocationDisclosed: () => true, markBgLocationDisclosed: vi.fn() }));
vi.mock("../geo/notifications", () => ({ requestRunNotificationsOnce: async () => {} }));
vi.mock("../hr/source", () => ({ getHrSource: () => null }));
vi.mock("../hr/device", () => ({ getPairedDevice: () => null, setPairedDevice: vi.fn() }));
vi.mock("../live/publisher", () => ({
  canPublishNow: () => false, publishLiveRun: vi.fn(), endLiveRun: vi.fn(async () => {}), resetLivePublisher: vi.fn(), sweepOwnLiveRun: vi.fn(async () => {}),
}));
vi.mock("../hooks/useShareLink", () => ({ useShareLink: () => ({ token: null, url: null, busy: false }) }));
vi.mock("../hooks/usePrefersReducedMotion", () => ({ usePrefersReducedMotion: () => true }));
vi.mock("../components/RouteMap", () => ({ RouteMap: () => null }));

import { LiveRunTracker } from "./LiveRunTracker";
import type { SettingsState } from "../types";

const settings = { maxHR: 200, restHR: 60 } as unknown as SettingsState;
const tracker = <LiveRunTracker settings={settings} hrMethod="off" onFinish={() => {}} onClose={() => {}} />;
const flush = async () => { await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
const recordingWatches = () => (h.watch.mock.calls as unknown[][]).filter(c => (c[2] as { background?: boolean } | undefined)?.background).length;

describe("LiveRunTracker · start", () => {
  beforeEach(() => { localStorage.clear(); h.native.isNative = false; h.watch.mockClear(); h.request.mockReset().mockResolvedValue(true); });
  afterEach(cleanup);

  it("starts under StrictMode's double mount", async () => {
    render(<StrictMode>{tracker}</StrictMode>);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /start run/i }));
    await flush();
    expect(screen.getByRole("button", { name: /pause/i })).toBeInTheDocument();
  });

  it("does not start when the screen closes while the permission prompt is up", async () => {
    h.native.isNative = true;
    let grant: (ok: boolean) => void = () => {};
    const { unmount } = render(tracker);
    await flush();
    h.request.mockImplementation(() => new Promise<boolean>(r => { grant = r; }));
    fireEvent.click(screen.getByRole("button", { name: /start run/i }));
    await flush();
    expect(h.request).toHaveBeenCalled();
    unmount();
    grant(true);
    await flush();
    expect(recordingWatches()).toBe(0);
  });

  it("starts once the permission is granted", async () => {
    h.native.isNative = true;
    render(tracker);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /start run/i }));
    await flush();
    expect(recordingWatches()).toBe(1);
  });
});
