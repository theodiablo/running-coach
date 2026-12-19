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
