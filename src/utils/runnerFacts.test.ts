// The app and the coach read one definition of cross-training and runner age
// (supabase/functions/_shared/coach/runnerFacts.ts). Pin both sides to one table.
import { describe, it, expect } from "vitest";
import * as shared from "../../supabase/functions/_shared/coach/runnerFacts.ts";
import { isCrossTraining } from "../types";
import { runnerAge } from "./hr";

describe("isCrossTraining (app = shared)", () => {
  const cases: [unknown, boolean][] = [
    [{ type: "OTHER" }, true],
    [{ type: "other" }, true],
    [{ type: "OTHER", km: 0 }, true],
    [{ type: "EASY" }, false],
    [{ type: "WALK" }, false],
    [{ type: "EASY", km: 0 }, false],
    [{}, false],
    [null, false],
    [undefined, false],
  ];
  it.each(cases)("%j -> %s", (run, expected) => {
    expect(isCrossTraining(run as never)).toBe(expected);
    expect(shared.isCrossTraining(run as never)).toBe(expected);
  });
});

describe("runnerAge (app = shared)", () => {
  const today = new Date("2026-06-01T00:00:00");
  const cases: [Record<string, unknown>, number | null][] = [
    [{ birthYear: 1985 }, 41],
    [{ birthYear: 1985, age: 30 }, 41], // a stray legacy `age` key is ignored
    [{ age: 41 }, null], // no legacy fallback
    [{ birthYear: 2025 }, null],
    [{ birthYear: 1900 }, null],
    [{}, null],
  ];
  it.each(cases)("%j -> %s", (s, expected) => {
    expect(runnerAge(s, today)).toBe(expected);
    expect(shared.runnerAge(s, today)).toBe(expected);
  });
});
