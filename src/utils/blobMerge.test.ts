import { describe, it, expect } from "vitest";
import { mergeBlobs } from "./blobMerge";

const r = (id: string, date: string, km = 5) => ({ id, date, km });

describe("mergeBlobs", () => {
  it("takes each side's change to a key the other left alone", () => {
    expect(mergeBlobs({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3 })).toEqual({ a: 2, b: 3 });
  });

  it("adds keys from either side and drops one a side removed untouched", () => {
    expect(mergeBlobs({ gone: 1 }, { gone: 1, mine: 1 }, { theirs: 1 })).toEqual({ mine: 1, theirs: 1 });
  });

  it("lets the local edit win when both sides changed a plain value", () => {
    expect(mergeBlobs({ s: { x: 1 } }, { s: { x: 2 } }, { s: { x: 3 } })).toEqual({ s: { x: 2 } });
  });

  it("unions runs by id, newest first", () => {
    const base = { rc_runs: [r("a", "2026-06-01")] };
    const local = { rc_runs: [r("b", "2026-06-10"), r("a", "2026-06-01")] };
    const server = { rc_runs: [r("a", "2026-06-01"), r("z", "2026-03-01"), r("y", "2026-07-01")] };
    expect(mergeBlobs(base, local, server).rc_runs).toEqual([r("y", "2026-07-01"), r("b", "2026-06-10"), r("a", "2026-06-01"), r("z", "2026-03-01")]);
  });

  it("drops an item deleted on one side unless the other side edited it", () => {
    const base = { rc_runs: [r("a", "2026-06-01"), r("b", "2026-06-02")] };
    const local = { rc_runs: [r("b", "2026-06-02", 8)] }; // deleted a, edited b
    const server = { rc_runs: [r("a", "2026-06-01"), r("c", "2026-06-03")] }; // deleted b, added c
    expect(mergeBlobs(base, local, server).rc_runs).toEqual([r("c", "2026-06-03"), r("b", "2026-06-02", 8)]);
  });

  it("prefers the side that edited an item both kept", () => {
    const base = { rc_runs: [r("a", "2026-06-01")] };
    const local = { rc_runs: [r("a", "2026-06-01"), r("n", "2026-06-02")] };
    const server = { rc_runs: [r("a", "2026-06-01", 9)] };
    expect(mergeBlobs(base, local, server).rc_runs).toEqual([r("n", "2026-06-02"), r("a", "2026-06-01", 9)]);
  });

  it("falls back to the local list when items carry no id", () => {
    expect(mergeBlobs({ l: ["a"] }, { l: ["a", "b"] }, { l: ["a", "c"] })).toEqual({ l: ["a", "b"] });
  });
});

describe("mergeBlobs — real data shapes", () => {
  it("does not read a reordered-but-equal item as edited (a deleted run stays deleted)", () => {
    const base = { rc_runs: [{ id: "x", date: "2026-06-01", km: 5 }, { id: "y", date: "2026-06-02", km: 6 }] };
    const local = { rc_runs: [{ id: "y", date: "2026-06-02", km: 6 }] };
    const server = { rc_runs: [{ km: 5, id: "x", date: "2026-06-01" }, { id: "y", date: "2026-06-02", km: 6 }, { id: "z", date: "2026-06-03", km: 1 }] };
    expect(mergeBlobs(base, local, server).rc_runs).toEqual([{ id: "z", date: "2026-06-03", km: 1 }, { id: "y", date: "2026-06-02", km: 6 }]);
  });

  it("keeps a run linked on the other device, and its session's done/runId", () => {
    const sess = (id: string, extra = {}) => ({ id, date: "2026-06-01", type: "EASY", done: false, runId: null, ...extra });
    const plan = (s: object[]) => ({ goal: "x", weeks: [{ weekNumber: 1, sessions: s }] });
    const base = { rc_runs: [], rc_plan: plan([sess("s1"), sess("s2")]) };
    const server = { rc_runs: [{ id: "r1", date: "2026-06-01" }], rc_plan: plan([sess("s1", { done: true, runId: "r1" }), sess("s2")]) };
    const local = { rc_runs: [], rc_plan: { ...plan([sess("s1"), sess("s2", { done: true })]), goal: "y" } };
    const out = mergeBlobs(base, local, server);
    expect(out.rc_runs).toEqual([{ id: "r1", date: "2026-06-01" }]);
    expect(out.rc_plan).toEqual({ goal: "y", weeks: [{ weekNumber: 1, sessions: [sess("s1", { done: true, runId: "r1" }), sess("s2", { done: true })] }] });
  });

  it("releases a session whose run the other device deleted", () => {
    const plan = (s: object) => ({ weeks: [{ weekNumber: 1, sessions: [s] }], note: 0 });
    const linked = { id: "s1", done: true, runId: "r1" };
    const base = { rc_runs: [{ id: "r1", date: "2026-06-01" }, { id: "r0", date: "2026-05-01" }], rc_plan: plan(linked) };
    const server = { rc_runs: [{ id: "r0", date: "2026-05-01" }], rc_plan: { ...plan({ id: "s1", done: false, runId: null }), note: 1 } };
    const local = { rc_runs: base.rc_runs, rc_plan: { ...plan(linked), note: 2 } };
    const out = mergeBlobs(base, local, server);
    expect(out.rc_runs).toEqual([{ id: "r0", date: "2026-05-01" }]);
    expect((out.rc_plan as { weeks: { sessions: object[] }[] }).weeks[0]?.sessions[0]).toEqual({ id: "s1", done: false, runId: null });
  });

  it("unions stretch entries logged on both devices", () => {
    const e = (at: number) => ({ date: "2026-06-01", at, routine: "cooldown", sec: 300 });
    expect(mergeBlobs({ rc_stretch_log: [e(1)] }, { rc_stretch_log: [e(1), e(3)] }, { rc_stretch_log: [e(1), e(2)] }).rc_stretch_log)
      .toEqual([e(1), e(2), e(3)]);
  });

  it("merges settings field by field", () => {
    expect(mergeBlobs({ rc_settings: { a: 1, b: 1 } }, { rc_settings: { a: 2, b: 1 } }, { rc_settings: { a: 1, b: 3 } }).rc_settings)
      .toEqual({ a: 2, b: 3 });
  });

  const part = (editionId: string | null, extra: Record<string, unknown> = {}) => ({ editionId, label: editionId ?? "My 10K", raceDate: "2027-02-21", status: "wishlist", ...extra });
  const races = (participations: unknown[], extra: Record<string, unknown> = {}) => ({ rc_races: { participations, seenBadges: [], ...extra } });

  it("keeps a race added on each device", () => {
    const base = races([part("a")]);
    const merged = mergeBlobs(base, races([part("a"), part("mine")]), races([part("a"), part("theirs"), part(null)])).rc_races as { participations: unknown[] };
    expect(merged.participations).toEqual([part("a"), part("mine"), part("theirs"), part(null)]);
  });

  it("keeps a result logged on one device and a removal made on the other", () => {
    const base = races([part("a"), part("b")]);
    const local = races([part("a", { status: "done", timeSec: 3000 }), part("b")]);
    const server = races([part("a")]);
    expect((mergeBlobs(base, local, server).rc_races as { participations: unknown[] }).participations)
      .toEqual([part("a", { status: "done", timeSec: 3000 })]);
  });

  it("with no common ancestor, an empty list on one device erases nothing", () => {
    const merged = mergeBlobs({}, races([]), races([part("a"), part("b")])).rc_races as { participations: unknown[] };
    expect(merged.participations).toEqual([part("a"), part("b")]);
  });

  // A three-way merge cannot tell a seeded [] from a runner who removed everything: the writer's collapse guard does.
  it("reads an emptied list as removals, and still keeps what the other device added since", () => {
    const merged = mergeBlobs(races([part("a"), part("b")]), races([]), races([part("a"), part("b"), part("c")])).rc_races as { participations: unknown[] };
    expect(merged.participations).toEqual([part("c")]);
  });

  it("merges one race changed on both devices field by field", () => {
    const merged = mergeBlobs(races([part("a")]), races([part("a", { goalSec: 3000 })]), races([part("a", { status: "done", timeSec: 3100 })])).rc_races as { participations: unknown[] };
    expect(merged.participations).toEqual([part("a", { goalSec: 3000, status: "done", timeSec: 3100 })]);
  });

  it("never mixes two outcomes of one race: the local result stands whole", () => {
    const base = races([part("a", { timeSec: null, runId: null, source: "manual" })]);
    const local = races([part("a", { status: "skipped", timeSec: null, runId: null, source: "manual" })]);
    const server = races([part("a", { status: "done", timeSec: 3000, runId: "r1", source: "auto", notes: "windy" })]);
    expect((mergeBlobs(base, local, server).rc_races as { participations: unknown[] }).participations)
      .toEqual([part("a", { status: "skipped", timeSec: null, runId: null, source: "manual", notes: "windy" })]);
  });

  it("merges the seen-badge and thanked sets, and the other race fields as usual", () => {
    const base = races([], { seenBadges: ["x"], ackVerified: ["r1"], dateAcks: { a: "2027-01-01" } });
    const local = races([], { seenBadges: ["x", "mine"], ackVerified: ["r1"], dateAcks: { a: "2027-01-01", b: "2027-02-02" } });
    const server = races([], { seenBadges: ["x", "theirs"], ackVerified: ["r1", "r2"], dateAcks: { a: "2027-01-01" } });
    expect(mergeBlobs(base, local, server).rc_races).toEqual(
      { participations: [], seenBadges: ["x", "mine", "theirs"], ackVerified: ["r1", "r2"], dateAcks: { a: "2027-01-01", b: "2027-02-02" } });
  });
});
