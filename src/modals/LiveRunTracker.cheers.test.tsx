import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";

// The recorder's cheers plumbing over the real useRunTracker: the key it takes from a public publish, the reads
// while stopped, the count handed to the finish screen and to the saved run. Device seams and the ledger are fake.

const h = vi.hoisted(() => {
  type Watcher = { onPos: (p: unknown) => void; background: boolean };
  const watchers: Watcher[] = [];
  const geo = {
    isAvailable: vi.fn(() => true),
    checkPermissions: vi.fn(async () => true),
    requestPermissions: vi.fn(async () => true),
    watchPosition: vi.fn((onPos: (p: unknown) => void, _e?: unknown, opts?: { background?: boolean }) => {
      const w = { onPos, background: !!opts?.background };
      watchers.push(w);
      return w;
    }),
    clearWatch: vi.fn(),
  };
  return { watchers, geo, reads: vi.fn<(key: string) => Promise<number | null>>(async () => null), endLive: vi.fn(async () => {}), reset: vi.fn() };
});

vi.mock("../geo/source", () => ({ geoSource: h.geo }));
vi.mock("../hr/source", () => ({ getHrSource: () => null }));
vi.mock("../hr/device", () => ({ getPairedDevice: () => null, setPairedDevice: vi.fn() }));
vi.mock("../hr/healthconnect", () => ({ hasHealthConnectAuthorization: () => false }));
vi.mock("../healthkit/import", () => ({ hasHealthKitAuthorization: () => false }));
vi.mock("../native", () => ({ isNative: false, isAndroid: false, isIos: false, platform: "web" }));
vi.mock("../routes", () => ({ saveRoute: vi.fn(async () => "route-1"), queuePendingRoute: vi.fn() }));
vi.mock("../live/runCheers", () => ({ fetchRunCheers: (k: string) => h.reads(k) }));
vi.mock("../live/publisher", () => ({
  canPublishNow: () => true,
  publishLiveRun: vi.fn(async () => {}),
  endLiveRun: () => h.endLive(),
  resetLivePublisher: () => h.reset(),
  sweepOwnLiveRun: vi.fn(async () => {}),
}));
vi.mock("../hooks/useShareLink", () => ({ useShareLink: () => ({ token: null, url: null, busy: false }) }));
vi.mock("../hooks/usePrefersReducedMotion", () => ({ usePrefersReducedMotion: () => true }));
vi.mock("../components/RouteMap", () => ({ RouteMap: () => null }));
vi.mock("./ShareCardGate", () => ({ ShareCardGate: () => null, ShareCardPreviewGate: () => null }));

import { LiveRunTracker } from "./LiveRunTracker";
import { HOLD_MS } from "../components/RecorderChrome";
import { LIVE_SHARE_KEY } from "../constants";
import type { Run, SettingsState } from "../types";

const START = 1_700_000_000_000;
const KEY = new Date(START).toISOString();
const settings = { maxHR: 200, restHR: 60 } as unknown as SettingsState;

const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const feed = (lat: number, ts: number) =>
  act(() => { [...h.watchers].reverse().find(w => w.background)!.onPos({ coords: { latitude: lat, longitude: 2.29, accuracy: 8 }, timestamp: ts }); });

const run = async (opts: { share?: boolean } = {}) => {
  localStorage.setItem(LIVE_SHARE_KEY, opts.share === false ? "0" : "1");
  const onFinish = vi.fn<(p: Partial<Run>) => void>();
  render(<LiveRunTracker settings={settings} hrMethod="off" onFinish={onFinish} onClose={() => {}} />);
  await flush();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /start run/i })); });
  await flush();
  for (let i = 0; i < 4; i++) { vi.setSystemTime(START + i * 20_000); feed(48.85 + i * 0.001, START + i * 20_000); }
  await flush();
  return onFinish;
};
const stop = async () => {
  await act(async () => {
    vi.setSystemTime(Date.now() - HOLD_MS);
    fireEvent.pointerDown(screen.getByRole("button", { name: /finish/i }));
    vi.advanceTimersByTime(HOLD_MS);
  });
  await flush();
};

// The finish screen's Continue (once armed) and then the stopped screen's own Continue, which saves.
const save = async () => {
  await flush(500);
  const celebration = screen.queryAllByRole("button", { name: "Continue" });
  if (celebration.length > 1) { await act(async () => { fireEvent.click(celebration[celebration.length - 1]!); }); await flush(); }
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Continue" })); });
  await flush();
};

beforeEach(() => {
  localStorage.clear();
  h.watchers.length = 0;
  h.reads.mockReset().mockResolvedValue(null);
  h.endLive.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("LiveRunTracker · cheers", () => {
  it("reads at Stop, +20 s and +45 s, then once more when Save starts", async () => {
    const onFinish = await run();
    await stop();
    expect(h.reads).toHaveBeenCalledTimes(1);
    expect(h.reads).toHaveBeenLastCalledWith(KEY);
    await flush(19_000);
    expect(h.reads).toHaveBeenCalledTimes(1);
    await flush(1_000);
    expect(h.reads).toHaveBeenCalledTimes(2);
    await flush(25_000);
    expect(h.reads).toHaveBeenCalledTimes(3);
    await flush(60_000);
    expect(h.reads).toHaveBeenCalledTimes(3);

    await save();
    expect(h.reads).toHaveBeenCalledTimes(4);
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("keeps the key through Save's endShare and puts the last count on the prefill", async () => {
    h.reads.mockResolvedValue(7);
    const onFinish = await run();
    await stop();
    await save();
    expect(h.endLive).toHaveBeenCalled();
    expect(onFinish.mock.calls[0]![0]).toMatchObject({ liveStartedAt: KEY, cheers: 7 });
  });

  it("hands the count to the finish screen", async () => {
    h.reads.mockResolvedValue(7);
    await run();
    await stop();
    expect(screen.getByText("7 cheers along the way")).toBeInTheDocument();
  });

  it("shows nothing for 0 and keeps the last answer when a later read fails", async () => {
    h.reads.mockResolvedValueOnce(0).mockResolvedValueOnce(4).mockResolvedValue(null);
    const onFinish = await run();
    await stop();
    expect(screen.queryByText(/cheer/)).toBeNull();
    await flush(20_000);
    expect(screen.getByText("4 cheers along the way")).toBeInTheDocument();
    await flush(25_000);
    expect(screen.getByText("4 cheers along the way")).toBeInTheDocument();
    await save();
    expect(onFinish.mock.calls[0]![0]!.cheers).toBe(4);
  });

  it("never reads, and stores no key, for a run that did not publish publicly", async () => {
    const onFinish = await run({ share: false });
    await stop();
    await flush(60_000);
    await save();
    expect(h.reads).not.toHaveBeenCalled();
    expect(onFinish.mock.calls[0]![0]).not.toHaveProperty("liveStartedAt");
    expect(onFinish.mock.calls[0]![0]).not.toHaveProperty("cheers");
  });

  it("waits for the save-time read, then saves what it found", async () => {
    h.reads.mockImplementation(() => new Promise(res => setTimeout(() => res(9), 2_000)));
    const onFinish = await run();
    await stop();
    await flush(2_000);
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Continue" }).at(-1)!); });
    await flush(500);
    const before = h.reads.mock.calls.length;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Continue" })); });
    await flush();
    expect(onFinish).not.toHaveBeenCalled();
    expect(h.reads.mock.calls.length).toBe(before + 1);
    await flush(2_000);
    expect(onFinish.mock.calls[0]![0]).toMatchObject({ cheers: 9 });
  });

  it("drops a read that resolves after the run was discarded and another started", async () => {
    let late!: (n: number) => void;
    h.reads.mockImplementationOnce(() => new Promise<number>(res => { late = res; }));
    await run();
    await stop();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Discard" })); });
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Discard" }).at(-1)!); });
    await flush();
    h.watchers.length = 0;
    vi.setSystemTime(START + 600_000);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /start run/i })); });
    await flush();
    for (let i = 0; i < 4; i++) { const t = START + 600_000 + i * 20_000; vi.setSystemTime(t); feed(48.85 + i * 0.001, t); }
    await flush();
    await act(async () => { late(9); });
    await flush();
    await stop();
    expect(screen.queryByText(/cheer/)).toBeNull();
  });
});
