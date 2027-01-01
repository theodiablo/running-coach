import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { finishRecording, type RawRecording } from "./recording";
import { readRunTrace } from "./runTrace";
import { hrSummary } from "./hr";
import type { TrackPointOrGap } from "./geo";

const T0 = 1_700_000_000_000;
const M = 1 / 111_195;
type Beat = { bpm: number; t: number };

// A run recorded from the gun to the line, and the same one with standing (or none) at each end.
function build(leadSec: number, runSec: number, tailSec: number, mps: number, pause: { at: number; sec: number } | null) {
  const points: TrackPointOrGap[] = [], hr: Beat[] = [];
  const end = T0 + (runSec + (pause?.sec ?? 0)) * 1000;
  const wall = (s: number) => T0 + (s + (pause && s > pause.at ? pause.sec : 0)) * 1000;
  for (let s = 0; s <= runSec; s += 5) points.push([43 + s * mps * M, 2, wall(s), 100 + Math.round(8 * Math.sin(s / 40))]);
  for (let s = 0; s <= runSec; s++) hr.push({ bpm: 165 + (s % 9), t: wall(s) });
  const pauses: [number, number][] = pause ? [[wall(pause.at), wall(pause.at) + pause.sec * 1000]] : [];
  const bare: RawRecording<Beat> = { points, hrSamples: hr, movingSec: runSec, startedAt: T0, stoppedAt: end, pauses };
  const beats = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ bpm: 80, t: from + i * 1000 }));
  const padded: RawRecording<Beat> = {
    ...bare,
    points: [...(leadSec ? [[43 - 6 * M, 2, T0 - leadSec * 1000, 60]] as TrackPointOrGap[] : []), ...points,
      ...(tailSec ? [[43 + (runSec * mps + 6) * M, 2, end + tailSec * 1000, 160]] as TrackPointOrGap[] : [])],
    hrSamples: [...beats(T0 - leadSec * 1000, leadSec), ...hr, ...beats(end + 1000, tailSec)],
    movingSec: leadSec + runSec + tailSec, startedAt: T0 - leadSec * 1000, stoppedAt: end + tailSec * 1000,
  };
  return { bare, padded };
}

const idle = fc.oneof(fc.constant(0), fc.integer({ min: 60, max: 1200 }));
const shape = fc.tuple(idle, fc.integer({ min: 60, max: 400 }).map(n => n * 5), idle, fc.double({ min: 2, max: 5, noNaN: true }),
  fc.option(fc.record({ at: fc.integer({ min: 1, max: 55 }).map(n => n * 5), sec: fc.integer({ min: 10, max: 600 }) })));

describe("a recording measures the run, never the standing around it", () => {
  it("finishes to the same figures, streams and instants", async () => {
    await fc.assert(fc.property(shape, ([lead, run, tail, mps, pause]) => {
      const { bare, padded } = build(lead, run, tail, mps, pause);
      const { trimmedSec: _a, ...want } = finishRecording(bare);
      const { trimmedSec, ...got } = finishRecording(padded);
      expect(got).toEqual(want);
      expect(trimmedSec).toBe(lead + tail);
    }));
  });

  it("reads a route saved with the whole recording's heart rate as the run's own", async () => {
    await fc.assert(fc.property(shape, ([lead, run, tail, mps, pause]) => {
      const { bare, padded } = build(lead, run, tail, mps, pause);
      const { points, durationSec } = finishRecording(padded);
      const read = (r: RawRecording<Beat>) => readRunTrace(
        { points, stats: { durationSec, pauses: r.pauses, hrSamples: r.hrSamples } }, new Date(r.startedAt!).toISOString()).hrSamples;
      expect(hrSummary(read(padded))).toEqual(hrSummary(read(bare)));
    }));
  });
});

it("keeps heart rate from before a late first fix, when the run's time counts it", () => {
  const { bare } = build(0, 600, 0, 3, null);
  const points = bare.points.slice(24); // GPS locked 120 s in, already running
  const done = finishRecording({ ...bare, points });
  expect(done).toMatchObject({ durationSec: 600, startMs: T0 });
  const back = readRunTrace({ points: done.points, stats: { durationSec: 600, hrSamples: done.hrSamples } }, new Date(T0).toISOString());
  expect(back.hrSamples).toHaveLength(601);
});

describe("a pause near an end", () => {
  const paused = (at: number) => finishRecording(build(0, 600, 0, 3.5, { at, sec: 600 }).bare);
  it("costs no running, seconds after the start or before the finish", () => {
    const want = finishRecording(build(0, 600, 0, 3.5, null).bare);
    for (const at of [30, 570]) {
      const got = paused(at);
      expect(got).toMatchObject({ durationSec: 600, trimmedSec: 0, startMs: T0 });
      expect(got.km).toBeCloseTo(want.km, 6);
    }
  });
  it("ends the run when the runner paused at the line and stopped later", () => {
    const { bare } = build(0, 600, 0, 3.5, null);
    const end = T0 + 600_000, stop = end + 900_000;
    expect(finishRecording({ ...bare, stoppedAt: stop, pauses: [[end + 2000, stop]] })).toMatchObject({ durationSec: 600, startMs: T0, endMs: end + 2000 });
  });
  it("ends it there too when the app was killed before the save", () => {
    const { bare } = build(0, 600, 0, 3.5, null);
    const line = T0 + 602_000, first = T0 + 1_500_000, second = T0 + 9_000_000;
    expect(finishRecording({ ...bare, stoppedAt: second, pauses: [[line, first], [first, second]] }).endMs).toBe(line);
  });
  it("does not take a stroll made while paused for the start", () => {
    const { padded } = build(600, 600, 0, 3.5, null);
    const from = padded.startedAt! + 60_000, to = T0 - 120_000;
    const points: TrackPointOrGap[] = [[43 - 60 * M, 2, padded.startedAt!, 60], [43 - 6 * M, 2, to + 1000, 60], ...padded.points.slice(1)];
    expect(finishRecording({ ...padded, points, pauses: [[from, to]], movingSec: 1200 - (to - from) / 1000 }))
      .toMatchObject({ durationSec: 600, startMs: T0 });
  });
});
