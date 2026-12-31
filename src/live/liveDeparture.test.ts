import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { readdirSync, readFileSync } from "node:fs";
import { departedRow, departureIndex, shouldLookForDeparture, watcherStats } from "../../supabase/functions/_shared/liveDeparture.ts";
import { finishRecording, liveRecording } from "../utils/recording";
import type { TrackPointOrGap } from "../utils/geo";

// What a watcher is shown must be the run the runner will save, from the moment they set off.
const GUN = 1_700_000_000_000;
const M = 1 / 111_195;
const run = (sec: number, mps: number): TrackPointOrGap[] =>
  Array.from({ length: Math.floor(sec / 5) + 1 }, (_, i) => [43 + i * 5 * mps * M, 2, GUN + i * 5000, 100 + Math.round(8 * Math.sin(i / 8))]);
// The tracker keeps a drifting fix now and then: a few metres apart, minutes from each other.
const standing = (sec: number): TrackPointOrGap[] =>
  Array.from({ length: Math.floor(sec / 60) }, (_, i) => [43 + (i % 2 ? -4 : -9) * M, 2, GUN - sec * 1000 + i * 60_000, 60]);

const live = (points: TrackPointOrGap[], startedAt: number, now: number) =>
  liveRecording({ points, startedAt, now, movingSec: (now - startedAt) / 1000, pauses: [], km: 99, elevation: 99, curPace: 300 });

describe("a shared run on the phone", () => {
  it("waits at zero until the runner sets off, however long they stand there", () => {
    for (const sec of [0, 60, 840]) {
      const shown = live(standing(sec), GUN - 840_000, GUN);
      expect(shown.stats).toEqual({ km: 0, durationSec: 0, elevation: 0, avgPace: 0, curPace: 0, waiting: true });
    }
  });

  it("shows the run exactly as if recording had begun at the gun", async () => {
    await fc.assert(fc.property(
      fc.integer({ min: 2, max: 30 }), fc.integer({ min: 24, max: 700 }), fc.double({ min: 1.5, max: 6, noNaN: true }),
      (leadMin, legs, mps) => {
        const lead = leadMin * 60, sec = legs * 5, now = GUN + sec * 1000;
        const padded = live([...standing(lead), ...run(sec, mps)], GUN - lead * 1000, now);
        const bare = live(run(sec, mps), GUN, now);
        expect({ ...padded, stats: watcherStats(padded.stats) }).toEqual({ ...bare, stats: watcherStats(bare.stats) });
        expect(padded.stats.durationSec).toBe(sec);
        expect(padded.stats.lead!.durationSec).toBe(lead);
      },
    ));
  });

  it("agrees with the run that saves", () => {
    const points = [...standing(840), ...run(1800, 3)], stop = GUN + 1_800_000;
    const saved = finishRecording({ points, hrSamples: [], movingSec: 2640, startedAt: GUN - 840_000, stoppedAt: stop, pauses: [] });
    const { stats } = live(points, GUN - 840_000, stop);
    expect(stats).toMatchObject({ durationSec: saved.durationSec, km: +saved.km.toFixed(2), elevation: saved.elevation });
  });

  it("keeps counting through a stop on the way", () => {
    const aid = [...run(600, 3)], last = aid.at(-1)!;
    expect(live([...standing(300), ...aid, [last[0]! + 5 * M, 2, GUN + 900_000, 100]], GUN - 300_000, GUN + 900_000).stats.durationSec).toBe(900);
  });

  it("leaves a pause out, before the start or after it", () => {
    const at = (pauses: [number, number][], movingSec: number) => liveRecording({
      points: [...standing(600), ...run(600, 3)], startedAt: GUN - 600_000, now: GUN + 600_000, movingSec, pauses, km: 9, elevation: 0, curPace: 0,
    }).stats;
    expect(at([[GUN - 400_000, GUN - 200_000]], 1000)).toMatchObject({ durationSec: 600, lead: { durationSec: 400 } });
    expect(at([[GUN + 100_000, GUN + 200_000]], 1100)).toMatchObject({ durationSec: 500, lead: { durationSec: 600 } });
  });

  it("keeps waiting for someone who walked to the pen with the run paused", () => {
    const now = GUN + 60_000, points: TrackPointOrGap[] = [[43, 2, GUN - 600_000, 1], [43 + 400 * M, 2, GUN, 1]];
    expect(liveRecording({ points, startedAt: GUN - 600_000, now, movingSec: 120, pauses: [[GUN - 550_000, GUN - 10_000]], km: 0.4, elevation: 0, curPace: 0 })
      .stats.waiting).toBe(true);
  });

  it("notices someone too slow to count as moving once they are far from the start", () => {
    const crawl: TrackPointOrGap[] = Array.from({ length: 60 }, (_, i) => [43 + i * 4 * M, 2, GUN + i * 10_000, 100]);
    expect(departureIndex(crawl.slice(0, 40))).toBeNull();
    expect(departureIndex(crawl)).toBe(0);
  });
});

describe("the departure found by the server", () => {
  // The phone went dark at the start line: its last write, then one native batch every 30 s.
  const at = (lead: number, sec: number) => {
    const sent = live(standing(lead), GUN - lead * 1000, GUN).points;
    const raw = { km: 0.05 + sec * 3 / 1000, durationSec: lead + sec, elevation: 30, avgPace: 500, curPace: 333 };
    return departedRow([...sent, ...run(sec, 3)], raw);
  };

  it("finds it within a minute and a half, at the right instant", () => {
    const secs = [30, 60, 90].filter(s => at(840, s));
    expect(secs).toContain(90);
    expect(at(840, 90)).toMatchObject({ stats: { km: 0.27, durationSec: 90, avgPace: 333, lead: { durationSec: 840 } } });
    expect(at(840, 90)!.points[0]).toEqual(run(0, 3)[0]);
    expect(at(840, 90)!.stats).not.toHaveProperty("waiting");
  });

  it("leaves a backlog alone: its totals are ahead of the fixes it carries", () => {
    const yes = { live: true, waiting: true };
    expect(shouldLookForDeparture(yes, run(100, 3))).toBe(true);
    expect(shouldLookForDeparture(yes, new Array(300).fill(null))).toBe(false);
    expect(shouldLookForDeparture({ live: true }, run(100, 3))).toBe(false);
    expect(shouldLookForDeparture(null, run(100, 3))).toBe(false);
  });

  it("never counts backwards when clocks disagree", () => {
    const back: TrackPointOrGap[] = [[43, 2, GUN + 300_000, 1], [43 + 250 * M, 2, GUN, 1]];
    expect(departedRow(back, { km: 1, durationSec: 100, elevation: 0, avgPace: 0, curPace: 0 })).toBeNull();
  });

  it("has a database function that takes the lead off every total and keeps it", () => {
    const dir = "supabase/migrations/";
    const sql = readdirSync(dir).sort().reverse().map(f => readFileSync(dir + f, "utf8"))
      .find(s => /function\s+public\.live_publish_append\s*\(/i.test(s))!;
    const { lead } = at(840, 90)!.stats;
    for (const k of Object.keys(lead!)) expect(sql).toContain(`stats#>>'{lead,${k}}'`);
    expect(sql).toContain("jsonb_build_object('lead', stats->'lead')");
    expect(sql).toContain("'waiting', v_waiting");
  });

  it("does nothing while they stand, or without the phone's totals", () => {
    const raw = { km: 0.1, durationSec: 840, elevation: 5, avgPace: null, curPace: null };
    expect(departedRow(standing(840), raw)).toBeNull();
    expect(departedRow([], raw)).toBeNull();
    expect(departedRow(run(300, 3), { ...raw, durationSec: null })).toBeNull();
  });
});

it("never tells a watcher how long the runner stood there", () => {
  expect(watcherStats({ km: 1, lead: { km: 0, durationSec: 840, elevation: 0 } })).toEqual({ km: 1 });
  expect(watcherStats(null)).toEqual({});
});
