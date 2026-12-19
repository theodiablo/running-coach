import { describe, it, expect, beforeAll } from "vitest";
import { Path2D as NapiPath2D, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import i18next from "i18next";
import en from "../i18n/locales/en";
import fr from "../i18n/locales/fr";
import es from "../i18n/locales/es";
import { CARD_W } from "./cardChrome";
import type { TFn } from "./cardChrome";
import { drawYearPage, yearPageSummary } from "./yearCards";
import type { YearCtx } from "./yearCards";
import type { PeriodTotals } from "../utils/yearStats";
import type { Badge } from "../utils/badges";
import type { YearPage } from "../utils/yearReview";

const FONT_FILES: [string, string][] = [
  ["Archivo", "@fontsource/archivo/files/archivo-latin-800-normal.woff2"],
  ["Archivo", "@fontsource/archivo/files/archivo-latin-900-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-400-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-500-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-600-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-700-normal.woff2"],
];

beforeAll(() => {
  (globalThis as unknown as { Path2D: unknown }).Path2D = NapiPath2D;
  for (const [family, file] of FONT_FILES) GlobalFonts.registerFromPath(require.resolve(file), family);
});

type Drawn = { s: string; x: number; w: number; align: string };

function instrumented() {
  const canvas = createCanvas(360, 640);
  const target = canvas.getContext("2d");
  const texts: Drawn[] = [];
  const ctx = new Proxy(target, {
    get(t, k) {
      if (k === "roundRect") throw new Error("ctx.roundRect is iOS 16+");
      if (k === "fillText") return (s: string, x: number, y: number) => { texts.push({ s, x, w: t.measureText(s).width, align: t.textAlign }); t.fillText(s, x, y); };
      const v = Reflect.get(t, k);
      return typeof v === "function" ? v.bind(t) : v;
    },
    set(t, k, v) {
      if (k === "letterSpacing") throw new Error("ctx.letterSpacing is iOS 18+");
      return Reflect.set(t, k, v);
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts };
}

function tFor(lng: string): TFn {
  const inst = i18next.createInstance();
  void inst.init({ lng, resources: { en: { translation: en }, fr: { translation: fr }, es: { translation: es } }, interpolation: { escapeValue: false } });
  return (key, vars) => inst.t(key, vars ?? {});
}


const totals: PeriodTotals = {
  km: 1234.5, runs: 142, crossSessions: 3, timeSec: 118 * 3600 + 900, elevation: 12345,
  activeWeeks: 41, longest: { km: 21.3, date: "2026-05-10" },
};
const badge = (id: string, label: string, Icon: Badge["Icon"]): Badge =>
  ({ id, label, Icon, unlocked: true, progress: 1, desc: "", hint: null });
const six = [
  badge("a", "First 10K", "Footprints"), badge("b", "Half Marathon", "Medal"), badge("c", "1,000 km", "Gauge"),
  badge("d", "26 active weeks", "CalendarHeart"), badge("e", "First race finished", "Flag"), badge("f", "Climb 5,000 m", "Mountain"),
];
const months = [20, 35, 60, 88, 120, 142, 96, 40, 150, 180, 110, 60];
const PAGES: Record<string, YearPage> = {
  opener: { kind: "opener" },
  numbers: { kind: "numbers", km: 1234.5, runs: 142, timeSec: 118 * 3600 + 900, activeWeeks: 41, elevation: 12345 },
  "journey-single": { kind: "journey", km: 1234.5, from: "paris", to: "berlin", routeKm: 877.7, times: 1, time: { hours: 118, days: 4 } },
  "journey-times": { kind: "journey", km: 2640, from: "madrid", to: "salamanca", routeKm: 176, times: 15, time: null },
  "journey-long-names": { kind: "journey", km: 1100.2, from: "mexicocity", to: "compostela", routeKm: 1072, times: 1, time: { hours: 1234, days: 51 } },
  "journey-long-times": { kind: "journey", km: 11800, from: "capetown", to: "cairo", routeKm: 7239, times: 2, time: null },
  "journey-ar": { kind: "journey", km: 700, from: "buenosaires", to: "cordoba", routeKm: 647, times: 1, time: { hours: 24, days: 1 } },
  "numbers-bare": { kind: "numbers", km: 3.2, runs: 5, timeSec: 1800, activeWeeks: 3, elevation: null },
  "numbers-huge": { kind: "numbers", km: 12345.4, runs: 12345, timeSec: 1234 * 3600, activeWeeks: 52, elevation: 123456 },
  months: { kind: "months", kmByMonth: months, biggest: 9 },
  "months-two": { kind: "months", kmByMonth: [0, 0, 12.5, 0, 0, 0, 0, 0, 0, 0, 3, 0], biggest: 2 },
  longest: { kind: "longest", km: 21.3, date: "2026-05-10", durationSec: 6900 },
  "longest-huge": { kind: "longest", km: 1234.5, date: "2026-09-28", durationSec: 5 * 3600 * 24 },
  "longest-bare": { kind: "longest", km: 8, date: "2026-02-03", durationSec: null },
  bests: { kind: "bests", rows: [
    { key: "1k", sec: 225, kind: "pb" }, { key: "5k", sec: 1320, kind: "pb" }, { key: "10k", sec: 2790, kind: "first" },
    { key: "hm", sec: 6240, kind: "pb" }, { key: "fm", sec: 13500, kind: "first" },
  ] },
  "bests-one": { kind: "bests", rows: [{ key: "hm", sec: 36000 + 3599, kind: "first" }] },
  badges: { kind: "badges", badges: six, count: 6 },
  "badges-more": { kind: "badges", badges: six, count: 9 },
  "badges-one": { kind: "badges", badges: six.slice(0, 1), count: 1 },
  "badges-four": { kind: "badges", badges: [...six.slice(0, 3), badge("z", "Twelve weeks of stretching", "Trophy")], count: 4 },
  races: { kind: "races", count: 3, races: [
    { name: "Marathon de Paris", timeSec: 13320 }, { name: "Semi de Boulogne", timeSec: null }, { name: "Corrida de Noël", timeSec: 2700 },
  ] },
  "races-long": { kind: "races", count: 7, races: [
    { name: "The Extraordinarily Long Named Mountain Ultra Trail Of The Three Valleys And Beyond 2026", timeSec: 13 * 3600 + 5 * 60 },
    { name: "Supercalifragilisticexpialidocious10k", timeSec: null }, { name: "10 km", timeSec: 2700 },
  ] },
  "races-one": { kind: "races", count: 1, races: [{ name: "Corrida", timeSec: null }] },
  summary: { kind: "summary", totals },
  "summary-tiny": { kind: "summary", totals: { ...totals, km: 3.2, runs: 5, elevation: null, timeSec: 1200, activeWeeks: 3, longest: null } },
};
const names = Object.keys(PAGES);
const ctxFor = (lng: string): YearCtx => ({ t: tFor(lng), lang: lng, year: 2026 });
const drawFor = (name: string, lng: string) => (ctx: CanvasRenderingContext2D) => drawYearPage(ctx, PAGES[name]!, ctxFor(lng));

describe.each(["en", "fr", "es"])("year pages in %s", (lng) => {
  it("keeps every line of text inside the card", () => {
    for (const name of names) {
      const { ctx, texts } = instrumented();
      drawFor(name, lng)(ctx);
      expect(texts.length).toBeGreaterThan(3);
      for (const d of texts) {
        const left = d.align === "right" ? d.x - d.w : d.align === "center" ? d.x - d.w / 2 : d.x;
        expect({ name, s: d.s, ok: left >= 0 && left + d.w <= CARD_W + 0.5 }).toEqual({ name, s: d.s, ok: true });
      }
    }
  });

  it("never prints a raw i18n key, and ellipses only a runner's own text", () => {
    for (const name of names) {
      const { ctx, texts } = instrumented();
      drawFor(name, lng)(ctx);
      expect(texts.filter(d => /shareCard\.|bestEfforts\.|common\.|\{\{/.test(d.s))).toEqual([]);
      if (!name.startsWith("races-long")) expect(texts.filter(d => d.s.includes("…"))).toEqual([]);
    }
  });

  it("carries the eyebrow and the address on every page", () => {
    for (const name of names) {
      const { ctx, texts } = instrumented();
      drawFor(name, lng)(ctx);
      expect(texts.some(d => d.s.includes("2026"))).toBe(true);
      expect(texts.some(d => d.s.includes("Running Coach"))).toBe(true);
    }
  });
});

describe("journey page", () => {
  it("names both places and the straight-line caption, and the time line only when there is one", () => {
    for (const lng of ["en", "fr", "es"]) {
      const { ctx, texts } = instrumented();
      drawFor("journey-single", lng)(ctx);
      const all = texts.map(d => d.s).join("|");
      // The route length is floored: a rounded-up figure times the count could exceed the total printed above it.
      expect(all).toMatch(/877 km/);
      expect(all).toContain(tFor(lng)("shareCard.year.places.berlin"));
      expect(all).toMatch(/1[ \u202f\u00a0,.]?235/);
      expect(all).toMatch(/118/);
      const bare = instrumented();
      drawFor("journey-times", lng)(bare.ctx);
      expect(bare.texts.some(d => /\b15\b/.test(d.s))).toBe(true);
      expect(bare.texts.some(d => /118|hours|heures|horas/.test(d.s))).toBe(false);
    }
  });
});

describe("render for eyes", () => {
  it.skipIf(!process.env.SHARE_RENDER)("writes pngs", { timeout: 120_000 }, async () => {
    const { writeFileSync } = await import("node:fs");
    for (const lng of ["en", "fr", "es"]) for (const name of names) {
      const canvas = createCanvas(1080, 1920);
      const ctx = canvas.getContext("2d");
      ctx.scale(3, 3);
      drawFor(name, lng)(ctx as unknown as CanvasRenderingContext2D);
      writeFileSync(`${process.env.SHARE_RENDER}/year-${lng}-${name}.png`, canvas.toBuffer("image/png"));
    }
  });
});

describe("yearPageSummary", () => {
  it("formats every figure the way the visible page does", () => {
    const page: YearPage = { kind: "numbers", km: 1234.5, runs: 1420, timeSec: 5400, activeWeeks: 41, elevation: null };
    expect(yearPageSummary(page, ctxFor("en"))).toContain("1,235 km over 1,420 runs, 1.5 hours, 41 active weeks.");
    expect(yearPageSummary(page, ctxFor("fr"))).toMatch(/1,5 heures/);
    const trip: YearPage = { kind: "journey", km: 1234.5, from: "paris", to: "berlin", routeKm: 877.7, times: 1, time: { hours: 1234, days: 51 } };
    expect(yearPageSummary(trip, ctxFor("en"))).toBe("1,235 km in total. That's like running Paris to Berlin, as the crow flies. 1,234 hours on the move: 51 full days.");
    expect(yearPageSummary(trip, ctxFor("fr"))).toContain("C'est comme courir Paris–Berlin");
    expect(yearPageSummary({ ...trip, from: "madrid", to: "salamanca", times: 5 }, ctxFor("es"))).toContain("5 veces de Madrid a Salamanca");
    expect(yearPageSummary({ kind: "badges", badges: [], count: 1200 }, ctxFor("en"))).toContain("1,200 badges");
  });
});
