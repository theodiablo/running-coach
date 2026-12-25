import { describe, it, expect } from "vitest";
import { isDuplicateRun } from "./dedupe";
import { parseRunsCsv } from "../utils/csv";
import type { ImportedRun } from "./types";

describe("isDuplicateRun", () => {
  const cand: ImportedRun = { date: "2026-07-10", km: 8, durationSec: 2400, hcId: "a", startedAt: "2026-07-10T08:00:00Z" };

  it("matches hcId in seen ids and on existing runs", () => {
    expect(isDuplicateRun(cand, [], ["a"])).toBe(true);
    expect(isDuplicateRun(cand, [{ hcId: "a" }], [])).toBe(true);
  });
  it("matches extId on existing runs (cloud id-space)", () => {
    const { hcId: _hcId, ...noHc } = cand;
    expect(isDuplicateRun({ ...noHc, extId: "g1" }, [{ extId: "g1" }], [])).toBe(true);
  });
  it("matches overlapping time windows", () => {
    expect(isDuplicateRun(cand, [{ startedAt: "2026-07-10T08:20:00Z", durationSec: 1800 }], [])).toBe(true);
    expect(isDuplicateRun(cand, [{ startedAt: "2026-07-10T10:00:00Z", durationSec: 1800 }], [])).toBe(false);
  });
  it("fuzzy-matches same date within 10% distance when either side lacks a window", () => {
    expect(isDuplicateRun(cand, [{ date: "2026-07-10", km: 8.4 }], [])).toBe(true);
    expect(isDuplicateRun(cand, [{ date: "2026-07-10", km: 12 }], [])).toBe(false);
    expect(isDuplicateRun(cand, [{ date: "2026-07-09", km: 8 }], [])).toBe(false);
  });
  it("skips the fuzzy fallback with {fuzzy:false} (file imports must not drop same-day doubles)", () => {
    expect(isDuplicateRun(cand, [{ date: "2026-07-10", km: 8.4 }], [], { fuzzy: false })).toBe(false);
    expect(isDuplicateRun(cand, [{ hcId: "a" }], [], { fuzzy: false })).toBe(true);
    expect(isDuplicateRun(cand, [{ startedAt: "2026-07-10T08:20:00Z", durationSec: 1800 }], [], { fuzzy: false })).toBe(true);
  });
});

describe("isDuplicateRun — same-duration tier (kept on with {fuzzy:false})", () => {
  const strict = { fuzzy: false };
  const row: ImportedRun = { date: "2026-11-08", km: 5.2, durationSec: 1800, startedAt: "2026-11-08T07:00:00Z" };
  const manual = { date: "2026-11-08", km: 5.15, durationSec: 1800 };

  it("matches a hand-logged run with the same duration and distance on the same day", () => {
    expect(isDuplicateRun(row, [manual], [], strict)).toBe(true);
  });
  it("matches within max(60s, 2%) and 10% distance", () => {
    expect(isDuplicateRun(row, [{ ...manual, durationSec: 1800 + 60 }], [], strict)).toBe(true);
    expect(isDuplicateRun(row, [{ ...manual, km: 4.7 }], [], strict)).toBe(true);
    const long: ImportedRun = { ...row, km: 30, durationSec: 10_000 };
    expect(isDuplicateRun(long, [{ date: row.date!, km: 30, durationSec: 10_190 }], [], strict)).toBe(true);
    expect(isDuplicateRun(long, [{ date: row.date!, km: 30, durationSec: 10_210 }], [], strict)).toBe(false);
  });
  it("keeps a distinct same-day run of a different duration", () => {
    expect(isDuplicateRun(row, [{ ...manual, durationSec: 1800 + 61 }], [], strict)).toBe(false);
    expect(isDuplicateRun(row, [{ ...manual, durationSec: 2600 }], [], strict)).toBe(false);
  });
  it("needs the same date and a distance within 10%", () => {
    expect(isDuplicateRun(row, [{ ...manual, date: "2026-11-09" }], [], strict)).toBe(false);
    expect(isDuplicateRun(row, [{ ...manual, km: 4.5 }], [], strict)).toBe(false);
  });
  it("never matches on a missing duration", () => {
    expect(isDuplicateRun(row, [{ date: manual.date, km: manual.km, durationSec: 0 }], [], strict)).toBe(false);
    expect(isDuplicateRun({ ...row, durationSec: 0 }, [{ ...manual, durationSec: 0 }], [], strict)).toBe(false);
  });
  it("defers to the time windows when both sides have one", () => {
    expect(isDuplicateRun(row, [{ ...manual, startedAt: "2026-11-08T18:00:00Z" }], [], strict)).toBe(false);
  });
});

describe("Zepp SPORT CSV re-import", () => {
  const HDR = "type,startTime,sportTime(s),maxPace(/meter),minPace(/meter),distance(m),avgPace(/meter),calories(kcal)";

  it("stamps startedAt from startTime, so a GPS run of a different duration dedupes by overlap", () => {
    const [run] = parseRunsCsv([HDR, "1,2026-11-08 10:03:20+0000,3000,1.5,0.2,8000.0,0.37,600.0"].join("\n")).runs;
    expect(run!.startedAt).toBe("2026-11-08T10:03:20.000Z");
    const gps = { date: run!.date, km: 8.1, durationSec: 2300, startedAt: "2026-11-08T10:04:00.000Z", source: "gps" as const };
    expect(isDuplicateRun(run!, [gps], [], { fuzzy: false })).toBe(true);
  });
});
