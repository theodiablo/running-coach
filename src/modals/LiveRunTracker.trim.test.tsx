import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// The guard against a saved figure describing the whole recording: the same run, recorded with
// and without standing around it, must save the SAME run and route, field for field. The whole
// payload is compared, so a field added later is covered without touching this file.
const h = vi.hoisted(() => {
  type Fix = { coords: { latitude: number; longitude: number; accuracy: number; altitude: number }; timestamp: number };
  type Beat = { bpm: number; t: number };
  const s = {
    watchers: [] as { onPos: (p: Fix) => void; background: boolean }[],
    onBeat: null as null | ((b: Beat) => void),
    saveRoute: vi.fn<(r: unknown) => Promise<string>>(async () => "route-1"),
    source: null as unknown,
    publish: vi.fn<(a: { status: string; points: unknown[]; stats: Record<string, unknown>; startedAt: number }) => Promise<void>>(async () => {}),
    fetchRange: vi.fn<(from: number, to: number) => Promise<{ hrAvg?: number }>>(async () => ({})),
  };
  return s;
});
vi.mock("../geo/source", () => ({ geoSource: {
  isAvailable: () => true, checkPermissions: async () => true, requestPermissions: async () => true, clearWatch: vi.fn(),
  watchPosition: (onPos: never, _e: unknown, o?: { background?: boolean }) => { h.watchers.push({ onPos, background: !!o?.background }); return {}; },
} }));
vi.mock("../hr/source", () => ({ getHrSource: () => h.source }));
vi.mock("../hr/device", () => ({ getPairedDevice: () => ({ id: "strap", name: "Strap" }), setPairedDevice: vi.fn() }));
vi.mock("../hr/healthconnect", () => ({ hasHealthConnectAuthorization: () => false }));
vi.mock("../healthkit/import", () => ({ hasHealthKitAuthorization: () => false }));
vi.mock("../native", () => ({ isNative: false, isAndroid: false, isIos: false, platform: "web" }));
vi.mock("../routes", () => ({ saveRoute: h.saveRoute, queuePendingRoute: vi.fn() }));
vi.mock("../live/publisher", () => ({
  canPublishNow: () => true, publishLiveRun: h.publish, endLiveRun: vi.fn(async () => {}), resetLivePublisher: vi.fn(), sweepOwnLiveRun: vi.fn(async () => {}),
}));
vi.mock("../live/runCheers", () => ({ fetchRunCheers: async () => null }));
vi.mock("../hooks/useShareLink", () => ({ useShareLink: () => ({ token: null, url: null, busy: false }) }));
vi.mock("../hooks/usePrefersReducedMotion", () => ({ usePrefersReducedMotion: () => true }));
vi.mock("../components/RouteMap", () => ({ RouteMap: () => null }));
vi.mock("./ShareCardGate", () => ({ ShareCardGate: () => null, ShareCardPreviewGate: () => null }));

import { LiveRunTracker } from "./LiveRunTracker";
import { HOLD_MS } from "../components/RecorderChrome";
import { LIVE_SHARE_KEY } from "../constants";
import type { Run, SettingsState } from "../types";

const GUN = 1_700_000_000_000, RACE_SEC = 600, FINISH = GUN + RACE_SEC * 1000;
const M = 1 / 111_195;
const settings = { maxHR: 200, restHR: 60 } as unknown as SettingsState;
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

type Moment = { t: number; bpm: number; m?: number; alt?: number };
const race: Moment[] = Array.from({ length: RACE_SEC + 1 }, (_, i) => ({
  t: GUN + i * 1000, bpm: 170 + (i % 13), ...(i % 5 === 0 && { m: i * 3.5, alt: 50 + Math.round(10 * Math.sin(i / 60)) }),
}));
// Standing: low beats, a peak the race never reaches, drift of a few metres and a wandering altitude.
const before: Moment[] = Array.from({ length: 300 }, (_, i) => ({
  t: GUN - (300 - i) * 1000, bpm: i === 40 ? 199 : 90, ...(i % 50 === 0 && { m: -36 + i * 0.12, alt: 20 + i / 5 }),
}));
const after: Moment[] = Array.from({ length: 240 }, (_, i) => ({
  t: FINISH + (i + 1) * 1000, bpm: 110, ...(i % 48 === 47 && { m: RACE_SEC * 3.5 + 7 * ((i + 1) / 48), alt: 50 + i / 4 }),
}));

async function record(moments: Moment[], onMoment?: (t: number) => void) {
  h.watchers.length = 0;
  h.saveRoute.mockClear();
  const onFinish = vi.fn<(p: Partial<Run>) => void>();
  vi.setSystemTime(moments[0]!.t);
  render(<LiveRunTracker settings={settings} hrMethod="bluetooth" onFinish={onFinish} onClose={() => {}} />);
  await flush();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /start run/i })); });
  const step = onMoment ? moments : [];
  for (const x of step) {
    if (x.m === undefined) continue;
    vi.setSystemTime(x.t);
    act(() => { h.watchers.filter(w => w.background).at(-1)!.onPos({
      coords: { latitude: 48.85 + x.m! * M, longitude: 2.29, accuracy: 5, altitude: x.alt! }, timestamp: x.t }); });
    onMoment!(x.t);
  }
  act(() => {
    for (const x of onMoment ? [] : moments) {
      vi.setSystemTime(x.t);
      h.onBeat?.({ bpm: x.bpm, t: x.t });
      if (x.m !== undefined) h.watchers.filter(w => w.background).at(-1)!.onPos({
        coords: { latitude: 48.85 + x.m * M, longitude: 2.29, accuracy: 5, altitude: x.alt! }, timestamp: x.t });
    }
  });
  await act(async () => {
    vi.setSystemTime(moments.at(-1)!.t - HOLD_MS);
    fireEvent.pointerDown(screen.getByRole("button", { name: /finish/i }));
    vi.advanceTimersByTime(HOLD_MS);
  });
  await flush(500);
  const next = screen.queryAllByRole("button", { name: "Continue" });
  if (next.length > 1) { await act(async () => { fireEvent.click(next.at(-1)!); }); await flush(); }
  const shown = document.body.textContent;
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Continue" })); });
  await flush(5000);
  cleanup();
  expect(onFinish).toHaveBeenCalledTimes(1);
  return { run: onFinish.mock.calls[0]![0], route: h.saveRoute.mock.calls[0]![0], shown };
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  h.source = { id: "bluetooth", live: true, watch: (cb: typeof h.onBeat) => { h.onBeat = cb; return {}; }, clearWatch: vi.fn() };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("saves the same run whether or not the runner stood around it", async () => {
  const bare = await record(race);
  const padded = await record([...before, ...race, ...after]);
  expect(bare.run).toMatchObject({ durationSec: RACE_SEC, hr: 176, hrMax: 182, startedAt: new Date(GUN).toISOString() });
  expect(bare.run.elevation).toBeGreaterThan(0);
  expect(padded.run).toEqual(bare.run);
  expect(padded.route).toEqual(bare.route);
  expect(padded.shown).toContain("176");
});

it("shares the run from where the runner set off, never the standing before it", async () => {
  localStorage.setItem(LIVE_SHARE_KEY, "1");
  h.source = null;
  const seen: { t: number; stats: Record<string, unknown>; first: unknown }[] = [];
  await record([...before, ...race], t => {
    const sent = h.publish.mock.calls.at(-1)![0];
    seen.push({ t, stats: sent.stats, first: (sent.points[0] as number[])[2] });
  });
  expect(seen.filter(s => s.t < GUN).every(s => s.stats.waiting === true && s.stats.durationSec === 0 && s.stats.km === 0)).toBe(true);
  const running = seen.filter(s => s.t >= GUN + 90_000);
  expect(running.length).toBeGreaterThan(50);
  for (const s of running) {
    expect(s.stats.durationSec).toBeCloseTo((s.t - GUN) / 1000, -0.5);
    expect(s.first).toBe(GUN);
  }
  // The row and the cheers ledger stay keyed on the instant Start was pressed.
  expect(new Set(h.publish.mock.calls.map(c => c[0].startedAt))).toEqual(new Set([GUN - 300_000]));
  expect(h.publish.mock.calls.at(-1)![0]).toMatchObject({ status: "ended", stats: { durationSec: RACE_SEC } });
});

it("asks a post-run heart-rate source for the run only", async () => {
  h.source = { id: "healthconnect", live: false, fetchRange: h.fetchRange };
  await record([...before, ...race, ...after]);
  expect(h.fetchRange).toHaveBeenCalledWith(GUN, FINISH);
});
