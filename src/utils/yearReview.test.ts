import { describe, it, expect } from "vitest";
import { yearInReviewWindow, yearReview, MIN_YEAR_RUNS, MAX_BADGE_GLYPHS, MAX_RACE_NAMES } from "./yearReview";
import type { YearPage } from "./yearReview";
import type { Participation, Run } from "../types";
import type { StretchLogEntry } from "./stretchSuggest";

// The review reads no clock, so the year is a plain anchor everything else derives from.
const Y = 2026;
const d = (year: number, mmdd: string) => `${year}-${mmdd}`;
const END = d(Y, "12-31");

let n = 0;
const run = (date: string, km: number, over: Partial<Run> = {}): Run =>
  ({ id: `r${++n}`, date, type: "EASY", km, durationSec: Math.round(km * 360), ...over }) as Run;

// Five ordinary runs in five different months: enough for a review, with nothing special in them.
const base = (): Run[] => ["02-03", "03-10", "05-04", "08-15", "10-20"].map(m => run(d(Y, m), 5));

const review = (runs: Run[], over: Partial<Parameters<typeof yearReview>[0]> = {}) =>
  yearReview({ runs, participations: [], stretch: null, year: Y, today: END, ...over });
const kinds = (runs: Run[], over = {}) => review(runs, over)!.pages.map(p => p.kind);
const page = <K extends YearPage["kind"]>(runs: Run[], kind: K, over = {}) =>
  review(runs, over)?.pages.find((p): p is Extract<YearPage, { kind: K }> => p.kind === kind);

describe("yearInReviewWindow", () => {
  it("opens on 1 Dec for that year and not a day before", () => {
    expect(yearInReviewWindow(d(Y, "11-30"))).toBeNull();
    expect(yearInReviewWindow(d(Y, "12-01"))).toBe(Y);
    expect(yearInReviewWindow(d(Y, "12-31"))).toBe(Y);
  });
  it("covers the previous year through 31 Jan, and closes on 1 Feb", () => {
    expect(yearInReviewWindow(d(Y + 1, "01-01"))).toBe(Y);
    expect(yearInReviewWindow(d(Y + 1, "01-31"))).toBe(Y);
    expect(yearInReviewWindow(d(Y + 1, "02-01"))).toBeNull();
  });
  it("is closed the rest of the year", () => {
    for (const m of ["02-01", "04-15", "07-04", "11-30"]) expect(yearInReviewWindow(d(Y, m))).toBeNull();
  });
});

describe("yearReview: when there is one", () => {
  it(`needs ${MIN_YEAR_RUNS} running sessions in the year`, () => {
    expect(review(base().slice(0, MIN_YEAR_RUNS - 1))).toBeNull();
    expect(review(base())).not.toBeNull();
  });
  it("does not count cross-training towards the minimum", () => {
    const bike = (m: string) => run(d(Y, m), 0, { type: "OTHER", activity: "bike" } as Partial<Run>);
    expect(review([...base().slice(0, 4), bike("11-01"), bike("11-02")])).toBeNull();
  });
  it("ignores runs from other years", () => {
    const other = [d(Y - 1, "06-01"), d(Y - 1, "07-01"), d(Y + 1, "01-05")].map(x => run(x, 10));
    expect(review([...base().slice(0, 3), ...other])).toBeNull();
  });
  it("reads a year still in progress up to today", () => {
    const runs = [...base(), run(d(Y, "11-20"), 30)];
    expect(review(runs, { today: d(Y, "11-01") })?.totals.runs).toBe(5);
  });
});

describe("yearReview: pages", () => {
  it("always opens with the opener and closes with the summary", () => {
    const k = kinds(base());
    expect([k[0], k[k.length - 1]]).toEqual(["opener", "summary"]);
  });
  it("drops the pages with nothing to say", () => {
    // Five 5 km runs: months, longest and numbers are there; no best (5K needs a measured time or a match), no badge beyond the first.
    const k = kinds(base());
    expect(k).not.toContain("races");
    expect(k).not.toContain("bests");
  });
  it("keeps the order: opener, numbers, journey, months, longest, bests, badges, races, summary", () => {
    const runs = [...base(), run(d(Y, "06-01"), 21.5, { bestEfforts: { hm: 6000 } })];
    const races = [{ status: "done", raceDate: d(Y, "06-01"), label: "Semi" }] as Participation[];
    expect(kinds(runs, { participations: races })).toEqual(["opener", "numbers", "journey", "months", "longest", "bests", "badges", "races", "summary"]);
  });

  it("numbers: the year's totals, climb only when known", () => {
    const runs = base().map(r => ({ ...r, elevation: 100 }));
    expect(page(runs, "numbers")).toMatchObject({ km: 25, runs: 5, activeWeeks: 5, elevation: 500 });
    expect(page(base(), "numbers")?.elevation).toBeNull();
  });

  it("months: twelve running-only values and the biggest named by index", () => {
    const runs = [...base(), run(d(Y, "03-20"), 12), run(d(Y, "03-25"), 4, { type: "OTHER", activity: "bike" } as Partial<Run>)];
    const m = page(runs, "months")!;
    expect(m.kmByMonth).toHaveLength(12);
    expect(m.biggest).toBe(2);
    expect(m.kmByMonth[2]).toBe(17);
  });
  it("months: needs two months with distance", () => {
    const one = ["03-01", "03-05", "03-09", "03-13", "03-17"].map(x => run(d(Y, x), 5));
    expect(kinds(one)).not.toContain("months");
  });
  it("months: a tie goes to the earlier month", () => {
    const m = page(base(), "months")!;
    expect(m.biggest).toBe(1);
  });

  it("longest: the longest run with its date and time, the earlier one on a tie", () => {
    const runs = [...base(), run(d(Y, "09-01"), 18, { durationSec: 6000 }), run(d(Y, "09-20"), 18)];
    expect(page(runs, "longest")).toEqual({ kind: "longest", km: 18, date: d(Y, "09-01"), durationSec: 6000 });
  });
  it("longest: no duration when the run has none", () => {
    const runs = [...base(), run(d(Y, "09-01"), 18, { durationSec: 0 })];
    expect(page(runs, "longest")?.durationSec).toBeNull();
  });
});

describe("yearReview: bests", () => {
  const tenK = (date: string, sec: number, over: Partial<Run> = {}) => run(date, 10, { durationSec: sec, bestEfforts: { "10k": sec }, ...over });

  it("is a personal best when it beat an earlier time on the log", () => {
    const runs = [...base(), tenK(d(Y - 1, "05-01"), 3000), tenK(d(Y, "06-01"), 2900)];
    expect(page(runs, "bests")?.rows).toEqual([{ key: "10k", sec: 2900, kind: "pb" }]);
  });
  it("names only the best of the year when a best is beaten later in the same year", () => {
    const runs = [...base(), tenK(d(Y - 1, "05-01"), 3000), tenK(d(Y, "03-01"), 2950), tenK(d(Y, "10-01"), 2880)];
    expect(page(runs, "bests")?.rows).toEqual([{ key: "10k", sec: 2880, kind: "pb" }]);
  });
  it("is not a best of the year when an earlier year was faster", () => {
    const runs = [...base(), tenK(d(Y - 1, "05-01"), 2700), tenK(d(Y, "06-01"), 2900)];
    expect(kinds(runs)).not.toContain("bests");
  });
  it("is not a best when a faster run came after the year", () => {
    // Later runs are outside the review: the year's best stands as of 31 Dec.
    const runs = [...base(), tenK(d(Y - 1, "05-01"), 3000), tenK(d(Y, "06-01"), 2900), tenK(d(Y + 1, "01-10"), 2800)];
    expect(page(runs, "bests", { today: d(Y + 1, "01-15") })?.rows).toEqual([{ key: "10k", sec: 2900, kind: "pb" }]);
  });
  it("calls the only effort ever a first, honestly", () => {
    const runs = [...base(), tenK(d(Y, "06-01"), 2900)];
    expect(page(runs, "bests")?.rows).toEqual([{ key: "10k", sec: 2900, kind: "first" }]);
  });
  it("sets a best within the year even with nothing before 1 Jan", () => {
    const runs = [...base(), tenK(d(Y, "03-01"), 3100), tenK(d(Y, "09-01"), 3000)];
    expect(page(runs, "bests")?.rows).toEqual([{ key: "10k", sec: 3000, kind: "pb" }]);
  });
  it("never claims an estimate: a run with no trace is no measured best", () => {
    // 10 km in 48:00 by whole-run pace has an estimated 10K, but no measured one.
    const runs = [...base(), run(d(Y, "06-01"), 10, { durationSec: 2880 })];
    expect(kinds(runs)).not.toContain("bests");
  });
  it("is refused when a faster hand-logged time rules it out", () => {
    const runs = [...base(), tenK(d(Y, "06-01"), 2900), run(d(Y - 1, "01-01"), 10, { durationSec: 2700 })];
    expect(kinds(runs)).not.toContain("bests");
  });
  it("gives one row per distance, in distance order", () => {
    const runs = [...base(), tenK(d(Y, "06-01"), 2900, { bestEfforts: { "10k": 2900, "1k": 260 } })];
    expect(page(runs, "bests")?.rows.map(r => r.key)).toEqual(["1k", "10k"]);
  });
  it("leaves cross-training out", () => {
    const bike = run(d(Y, "06-01"), 0, { type: "OTHER", activity: "bike", durationSec: 2900, bestEfforts: { "10k": 2900 } } as Partial<Run>);
    expect(kinds([...base(), bike])).not.toContain("bests");
  });
});

describe("yearReview: badges", () => {
  const ids = (runs: Run[], over = {}) => page(runs, "badges", over)?.badges.map(b => b.id) ?? [];

  it("lists what the year unlocked", () => {
    expect(ids([...base(), run(d(Y, "06-01"), 11)])).toEqual(expect.arrayContaining(["dist-first-5k", "dist-first-10k"]));
  });
  it("leaves out a badge earned before 1 Jan, across the year boundary", () => {
    const runs = [...base(), run(d(Y - 1, "12-31"), 11), run(d(Y, "06-01"), 22)];
    const got = ids(runs);
    expect(got).toContain("dist-first-half");
    expect(got).not.toContain("dist-first-10k");
    expect(got).not.toContain("dist-first-5k");
  });
  it("counts a badge earned on 1 Jan and on 31 Dec", () => {
    expect(ids([...base(), run(d(Y, "01-01"), 11)])).toContain("dist-first-10k");
    expect(ids([...base(), run(d(Y, "12-31"), 11)])).toContain("dist-first-10k");
  });
  it("ignores what came after the year", () => {
    expect(ids([...base(), run(d(Y + 1, "01-05"), 22)], { today: d(Y + 1, "01-10") })).not.toContain("dist-first-half");
  });
  it("counts volume that crosses a threshold in the year, not one already crossed", () => {
    const prior = (count: number) => Array.from({ length: count }, (_, i) => run(d(Y - 1, `0${(i % 9) + 1}-1${i % 9}`), 10));
    expect(ids([...base(), ...prior(9)])).toContain("vol-100");
    expect(ids([...base(), ...prior(11)])).not.toContain("vol-100");
  });
  it("credits a race only when it was done in the year", () => {
    const part = (raceDate: string) => [{ status: "done", raceDate, label: "R" }] as Participation[];
    expect(ids(base(), { participations: part(d(Y, "06-01")) })).toContain("race-done-1");
    expect(ids(base(), { participations: part(d(Y - 1, "06-01")) })).not.toContain("race-done-1");
  });
  it("does not credit a wishlist race to any year", () => {
    const wish = [{ status: "wishlist", raceDate: d(Y + 1, "04-01") }] as Participation[];
    expect(ids(base(), { participations: wish })).not.toContain("race-wishlist");
  });
  it("does not credit the wishlist badge for a wishlisted race finished this year", () => {
    const done = [{ status: "done", raceDate: d(Y, "06-01"), label: "R" }] as Participation[];
    expect(ids(base(), { participations: done })).toContain("race-done-1");
    expect(ids(base(), { participations: done })).not.toContain("race-wishlist");
  });
  it("counts stretch badges by the entry's own date", () => {
    const log = (date: string): StretchLogEntry => ({ date, at: 0, routine: "cooldown", sec: 300 });
    expect(ids(base(), { stretch: [log(d(Y, "06-01"))] })).toContain("stretch-first");
    expect(ids(base(), { stretch: [log(d(Y - 1, "06-01"))] })).not.toContain("stretch-first");
    expect(ids(base(), { stretch: null })).not.toContain("stretch-first");
  });
  it(`shows at most ${MAX_BADGE_GLYPHS} glyphs and counts them all`, () => {
    const runs = [...base(), run(d(Y, "06-01"), 43, { elevation: 6000 }), ...Array.from({ length: 30 }, (_, i) => run(d(Y, `0${(i % 9) + 1}-1${i % 9}`), 30))];
    const p = page(runs, "badges")!;
    expect(p.badges).toHaveLength(MAX_BADGE_GLYPHS);
    expect(p.count).toBeGreaterThan(MAX_BADGE_GLYPHS);
  });
});

describe("yearReview: races", () => {
  const done = (raceDate: string, label: string, over: Partial<Participation> = {}) =>
    ({ status: "done", raceDate, label, ...over }) as Participation;

  it("lists races finished in the year, by date", () => {
    const parts = [done(d(Y, "09-01"), "B"), done(d(Y, "03-01"), "A"), done(d(Y - 1, "03-01"), "Old"), { status: "wishlist", raceDate: d(Y, "10-01"), label: "W" } as Participation];
    expect(page(base(), "races", { participations: parts })).toMatchObject({ count: 2, races: [{ name: "A" }, { name: "B" }] });
  });
  it(`names at most ${MAX_RACE_NAMES} and still counts the rest`, () => {
    const parts = ["01", "02", "03", "04", "05"].map(m => done(d(Y, `${m}-10`), `Race ${m}`));
    const p = page(base(), "races", { participations: parts })!;
    expect([p.count, p.races.length]).toEqual([5, MAX_RACE_NAMES]);
  });
  it("carries a finish time only when there is one", () => {
    const parts = [done(d(Y, "03-01"), "A", { timeSec: 3000 }), done(d(Y, "04-01"), "B", { timeSec: null })];
    expect(page(base(), "races", { participations: parts })?.races.map(r => r.timeSec)).toEqual([3000, null]);
  });
  it("falls back to the distance when a race has no name", () => {
    const parts = [done(d(Y, "03-01"), "", { distanceKm: 10 })];
    expect(page(base(), "races", { participations: parts })?.races[0]!.name).toBe("10 km");
  });
  it("is dropped without a finished race in the year", () => {
    expect(page(base(), "races")).toBeUndefined();
  });
});

describe("journey page", () => {
  const long = () => [...base(), run(d(Y, "06-01"), 880)];

  it("sits right after the numbers and carries the computed route", () => {
    const k = kinds(long(), { tag: "fr" });
    expect(k.indexOf("journey")).toBe(k.indexOf("numbers") + 1);
    const j = page(long(), "journey", { tag: "fr" })!;
    expect(j).toMatchObject({ from: "paris", to: "berlin", times: 1, km: 905 });
    expect(j.routeKm).toBeLessThanOrEqual(j.km);
  });

  it("follows the tag, and defaults to the neutral ladder without one", () => {
    expect(page(long(), "journey", { tag: "es" })).toMatchObject({ from: "madrid" });
    expect(page(long(), "journey")).toMatchObject({ from: "paris", to: "berlin" });
  });

  it("is dropped when the year is shorter than the shortest route", () => {
    expect(kinds(base().map(r => ({ ...r, km: 2 })))).not.toContain("journey");
  });

  it("adds the time line only from a full day on the move", () => {
    expect(page(long(), "journey")!.time).toEqual({ hours: 90, days: 3 });
    expect(page([...base(), run(d(Y, "06-01"), 40, { durationSec: 3600 })], "journey")!.time).toBeNull();
  });
});
