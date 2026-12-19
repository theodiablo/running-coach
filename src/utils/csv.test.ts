import { describe, it, expect } from "vitest";
import { parseRunsCsv } from "./csv";

describe("parseRunsCsv — Zepp", () => {
  it("imports a well-formed Zepp row", () => {
    const csv = [
      "Start Time,Distance (m),Duration (s),Average Heart Rate (bpm),Max Heart Rate (bpm)",
      "2026-05-01 08:00:00,5000,1500,150,170",
    ].join("\n");
    const {runs, error} = parseRunsCsv(csv);
    expect(error).toBeNull();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      date: "2026-05-01", km: 5, durationSec: 1500,
      hr: 150, hrMax: 170, elevation: null, notes: "Zepp import",
    });
  });

  it("stamps startedAt from the Zepp start time so imports dedupe by time overlap", () => {
    const csv = [
      "Start Time,Distance (m),Duration (s)",
      "2026-05-01 08:00:00,5000,1500",
    ].join("\n");
    const {runs} = parseRunsCsv(csv);
    expect(runs[0]!.startedAt).toBe(new Date("2026-05-01T08:00:00").toISOString());
  });

  it("skips rows below the distance/duration thresholds", () => {
    const csv = [
      "Start Time,Distance (m),Duration (s)",
      "2026-05-01 08:00:00,300,40",   // too short / too brief
      "2026-05-02 08:00:00,5000,1500", // valid
    ].join("\n");
    const {runs} = parseRunsCsv(csv);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.date).toBe("2026-05-02");
  });

  it("skips rows with non-numeric values", () => {
    const csv = [
      "Start Time,Distance (m),Duration (s)",
      "2026-05-01 08:00:00,abc,xyz",
    ].join("\n");
    const {runs, error} = parseRunsCsv(csv);
    expect(runs).toHaveLength(0);
    expect(error).toMatch(/No runs found/);
  });
});

describe("parseRunsCsv — Zepp app SPORT export", () => {
  const HDR = "type,startTime,sportTime(s),maxPace(/meter),minPace(/meter),distance(m),avgPace(/meter),calories(kcal)";

  it("imports runs and walks, skips other sports and too-short entries", () => {
    const csv = [
      HDR,
      "1,2026-11-08 10:03:20+0000,6807,1.55,0.21,20453.0,0.332,1596.0",
      "6,2026-06-09 04:58:17+0000,2493,2.32,0.11,5030.0,0.495,442.0",
      "9,2026-05-27 06:53:00+0000,3691,8.77,0.07,16794.0,0.219,489.0",
      "16,2026-03-18 20:30:06+0000,541,0.0,0.61,101.0,5.326,45.0",
      "1,2026-12-15 09:00:00+0000,5820,-1.0,-1.0,13670.0,-1.0,-1.0",
    ].join("\n");
    const {runs, error} = parseRunsCsv(csv);
    expect(error).toBeNull();
    expect(runs.map(r => [r.type, r.km, r.durationSec])).toEqual([
      ["EASY", 20.5, 6807], ["WALK", 5, 2493], ["EASY", 13.7, 5820],
    ]);
    expect(runs[0]).toMatchObject({
      startedAt: "2026-11-08T10:03:20.000Z", notes: "Zepp import", hr: null,
    });
  });

  it("reads a file that starts with a UTF-8 BOM (Zepp writes one)", () => {
    const csv = "\uFEFF" + [HDR, "1,2026-11-08 10:03:20+0000,6807,1.55,0.21,20453.0,0.332,1596.0"].join("\r\n");
    expect(parseRunsCsv(csv).runs).toHaveLength(1);
  });

  it("dates a run on the runner's local day, not the UTC one", () => {
    const csv = [HDR, "1,2026-06-11 23:30:00+0000,2869,4.3,0.2,7012.0,0.40,527.0"].join("\n");
    const run = parseRunsCsv(csv).runs[0]!;
    const local = new Date("2026-06-11T23:30:00Z");
    expect(run.date).toBe(
      `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`,
    );
  });
});

describe("parseRunsCsv — Strava", () => {
  it("keeps startedAt for a numeric date that ends in four digits", () => {
    const csv = ["Activity Date,Activity Type,Distance,Elapsed Time", "12-31-2026,Run,10,3600"].join("\n");
    expect(parseRunsCsv(csv).runs[0]!.startedAt).toBe(new Date("12-31-2026").toISOString());
  });

  it("imports a Strava row (correctly routed despite the Activity Type column)", () => {
    const csv = [
      "Activity Date,Activity Type,Distance,Elapsed Time,Average Heart Rate,Max Heart Rate,Elevation Gain",
      "2026-05-02,Run,12.5,3600,145,165,120",
    ].join("\n");
    const {runs, error} = parseRunsCsv(csv);
    expect(error).toBeNull();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      km: 12.5, durationSec: 3600, hr: 145, hrMax: 165, elevation: 120, notes: "Strava import",
    });
    expect(runs[0]!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(runs[0]!.startedAt).toBe(new Date("2026-05-02").toISOString());
  });

  it("ignores non-run activity types", () => {
    const csv = [
      "Activity Date,Activity Type,Distance,Elapsed Time",
      "2026-05-02,Ride,40,3600",
    ].join("\n");
    const {runs} = parseRunsCsv(csv);
    expect(runs).toHaveLength(0);
  });

  it("respects quoted fields containing commas", () => {
    const csv = [
      "Activity Date,Activity Name,Activity Type,Distance,Elapsed Time",
      '2026-05-02,"Morning, run",Run,10,3000',
    ].join("\n");
    const {runs} = parseRunsCsv(csv);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.km).toBe(10);
    expect(runs[0]!.durationSec).toBe(3000);
  });
});

describe("parseRunsCsv — invalid input", () => {
  it("reports empty files", () => {
    expect(parseRunsCsv("").error).toBe("Empty file.");
    expect(parseRunsCsv("   ").error).toBe("Empty file.");
  });
  it("reports unrecognised formats", () => {
    const {runs, error} = parseRunsCsv("foo,bar\n1,2");
    expect(runs).toHaveLength(0);
    expect(error).toMatch(/No runs found/);
  });
});
