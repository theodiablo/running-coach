import { ellipsize } from "./cardChrome";
import { describe, it, expect, beforeAll, vi } from "vitest";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import i18next from "i18next";
import en from "../i18n/locales/en";
import fr from "../i18n/locales/fr";
import es from "../i18n/locales/es";
import { drawCard, CARD_W, ROUTE_BOX, ROUTE_STROKE } from "./drawCard";
import type { CardView, TFn } from "./drawCard";
import { cheersLine, numberModel, routeModel, weekModel } from "./cardModel";
import type { CardInput } from "./cardModel";
import { routeShape } from "./routeShape";
import { addDays } from "../utils/format";
import type { Plan, Run, SettingsState } from "../types";
import { SHARE_ADDRESS, WEB_APP_ORIGIN } from "../constants";

const FONT_FILES: [string, string][] = [
  ["Archivo", "@fontsource/archivo/files/archivo-latin-800-normal.woff2"],
  ["Archivo", "@fontsource/archivo/files/archivo-latin-900-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-400-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-600-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-700-normal.woff2"],
];

beforeAll(() => {
  for (const [family, file] of FONT_FILES) GlobalFonts.registerFromPath(require.resolve(file), family);
});

type Drawn = { s: string; x: number; y: number; w: number; align: string };

// A real canvas behind a proxy that records text and refuses what the cards must not use.
function instrumented() {
  const canvas = createCanvas(360, 640);
  const target = canvas.getContext("2d");
  const texts: Drawn[] = [];
  const strokes: number[] = [];
  const ctx = new Proxy(target, {
    get(t, k) {
      if (k === "roundRect") throw new Error("ctx.roundRect is iOS 16+");
      if (k === "fillText") return (s: string, x: number, y: number) => { texts.push({ s, x, y, w: t.measureText(s).width, align: t.textAlign }); t.fillText(s, x, y); };
      if (k === "stroke") return () => { strokes.push(t.lineWidth); t.stroke(); };
      const v = Reflect.get(t, k);
      return typeof v === "function" ? v.bind(t) : v;
    },
    set(t, k, v) {
      if (k === "letterSpacing") throw new Error("ctx.letterSpacing is iOS 18+");
      return Reflect.set(t, k, v);
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts, strokes };
}

function tFor(lng: string): TFn {
  const inst = i18next.createInstance();
  void inst.init({ lng, resources: { en: { translation: en }, fr: { translation: fr }, es: { translation: es } }, interpolation: { escapeValue: false } });
  return (key, vars) => inst.t(key, vars ?? {});
}

const settings = { raceDate: "", goalSec: "", distanceKm: "", raceElevation: 0, name: "" } as unknown as SettingsState;
const monday = "2026-11-16";
const LAT0 = 48.85, LNG0 = 2.35;
const loop = Array.from({ length: 400 }, (_, i) => {
  const a = (i / 399) * Math.PI * 2;
  return [LAT0 + Math.sin(a) * 0.02, LNG0 + Math.cos(a) * 0.03 - 0.03, i * 1000, null] as const;
});

function plan(): Plan {
  const weeks = Array.from({ length: 12 }, (_, i) => {
    const start = addDays(monday, (i - 5) * 7);
    const sessions = [0, 2, 4, 6].map(d => ({ id: `w${i}d${d}`, date: addDays(start, d), type: d === 6 ? "LONG" : "EASY", desc: "", km: 8, pace: 360, done: i < 5 || (i === 5 && d < 4) }));
    if (i === 11) sessions.push({ id: "race", date: addDays(start, 6), type: "RACE", desc: "", km: 21.1, pace: 300, done: false });
    return { weekNumber: i + 1, startDate: start, phase: "RECOVERY", sessions };
  });
  return { raceDate: weeks[11]!.sessions[4]!.date, weeks } as Plan;
}

// The widest content each style can carry: a measured best, a long race name, every stat.
function views(t: TFn): CardView[] {
  const run: Run = { id: "r", date: addDays(monday, 6), type: "LONG", km: 21.1, durationSec: 6512, hr: 151, elevation: 1240,
    bestEfforts: { "hm": 6480, "10k": 2991 } };
  const runs: Run[] = [{ id: "p", date: "2026-03-01", type: "EASY", km: 21.1, durationSec: 7000, bestEfforts: { "hm": 6999, "10k": 3029 } }];
  const input: CardInput = { run, runs, plan: plan(), settings, participations: [], today: run.date, hasRoute: true,
    raceLabel: "Behobia-San Sebastián Half Marathon and Fun Run 2026" };
  const shape = routeShape(loop, { box: ROUTE_BOX, mask: true, strokePx: ROUTE_STROKE });
  const week = weekModel(input)!;
  // The widest line: the capped count, longest in French.
  const cheers = cheersLine({ ...run, cheers: 500 });
  return ([
    { style: "route", t, date: "29 Nov", showRoute: true, shape, model: routeModel(input, true), footer: { key: "shareCard.footerStores" } },
    { style: "route", t, date: "29 Nov", showRoute: false, shape, model: routeModel(input, true), footer: { key: "shareCard.footer" } },
    { style: "number", t, date: "29 Nov", model: numberModel(input, true) },
    { style: "week", t, model: week, dayLabels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], runFigure: "21.1 km", runLine: "1:48:32 · 5:08 /km · +1240 m" },
  ] as CardView[]).map(v => ({ ...v, cheers }));
}

describe.each(["en", "fr", "es"])("drawCard in %s", (lng) => {
  it("keeps every line of text inside the card", () => {
    for (const view of views(tFor(lng))) {
      const { ctx, texts } = instrumented();
      drawCard(ctx, view);
      expect(texts.length).toBeGreaterThan(4);
      for (const d of texts) {
        const left = d.align === "right" ? d.x - d.w : d.align === "center" ? d.x - d.w / 2 : d.x;
        expect({ style: view.style, s: d.s, left: left >= 0, right: left + d.w <= CARD_W + 0.5 })
          .toEqual({ style: view.style, s: d.s, left: true, right: true });
      }
    }
  });

  it("never prints a raw i18n key", () => {
    for (const view of views(tFor(lng))) {
      const { ctx, texts } = instrumented();
      drawCard(ctx, view);
      expect(texts.filter(d => /shareCard\.|common\.|bestEfforts\./.test(d.s))).toEqual([]);
    }
  });
});

describe.each(["en", "fr", "es"])("cards over a photo in %s", (lng) => {
  it("keep every line of text inside the card, on every style", () => {
    const photo = createCanvas(1080, 1920) as unknown as CanvasImageSource;
    for (const view of views(tFor(lng))) {
      const { ctx, texts } = instrumented();
      drawCard(ctx, { ...view, photo });
      expect(texts.length).toBeGreaterThan(4);
      expect(texts.filter(d => /shareCard\.|common\./.test(d.s))).toEqual([]);
      for (const d of texts) {
        const left = d.align === "right" ? d.x - d.w : d.align === "center" ? d.x - d.w / 2 : d.x;
        expect({ style: view.style, s: d.s, ok: left >= 0 && left + d.w <= CARD_W + 0.5 }).toEqual({ style: view.style, s: d.s, ok: true });
      }
    }
  });

  it("draw the runner's own words on three lines at most, inside the card, with and without a photo", () => {
    const photo = createCanvas(1080, 1920) as unknown as CanvasImageSource;
    const route = views(tFor(lng)).find(v => v.style === "route")!;
    const words = "San Silvestre with the whole family\nsecond line\nthird line\nfourth line";
    for (const p of [photo, null]) {
      const { ctx, texts } = instrumented();
      drawCard(ctx, { ...route, photo: p, words });
      const own = texts.filter(d => /San Silvestre|family|second line|third line|fourth line/.test(d.s));
      expect(own).toHaveLength(3);
      expect(own.some(d => /third|fourth/.test(d.s))).toBe(false);
      for (const d of own) expect(d.x + d.w).toBeLessThanOrEqual(CARD_W);
      expect(new Set(own.map(d => d.y)).size).toBe(3);
    }
  });

  it("end an overlong phrase in one ellipsis, never half an emoji", () => {
    const route = views(tFor(lng)).find(v => v.style === "route")!;
    const { ctx, texts } = instrumented();
    const cut = (words: string) => {
      const { ctx, texts } = instrumented();
      drawCard(ctx, { ...route, words });
      return texts.filter(d => d.s.endsWith("…"));
    };
    const spilt = cut("word ".repeat(30) + "\nmore");
    expect(spilt.length).toBeGreaterThan(0);
    for (const d of spilt) expect(d.s).not.toMatch(/……/);
    // Measured in UTF-16 units, so a cut by unit would stop inside the pair.
    const byUnit = { measureText: (t: string) => ({ width: t.length }) } as unknown as CanvasRenderingContext2D;
    expect(ellipsize(byUnit, "🏃🏃🏃", 4)).toBe("🏃…");
  });

  it("draw the photo, and only when there is one", () => {
    const photo = createCanvas(1080, 1920) as unknown as CanvasImageSource;
    for (const view of views(tFor(lng))) {
      for (const p of [photo, null]) {
        const { ctx } = instrumented();
        const drawImage = vi.spyOn(ctx, "drawImage");
        drawCard(ctx, { ...view, photo: p });
        expect(drawImage.mock.calls.some(c => c[0] === photo)).toBe(!!p);
      }
    }
  });

  it("say what the plain cards say", () => {
    const photo = createCanvas(1080, 1920) as unknown as CanvasImageSource;
    for (const view of views(tFor(lng))) {
      const plain = instrumented(), over = instrumented();
      drawCard(plain.ctx, view);
      drawCard(over.ctx, { ...view, photo });
      // Over a photo the route card drops its stats-only big figure, nothing else.
      const words = (d: Drawn[]) => d.map(x => x.s).sort();
      if (view.style === "route" && !view.showRoute) expect(words(plain.texts)).toEqual(expect.arrayContaining(words(over.texts)));
      else expect(words(over.texts)).toEqual(words(plain.texts));
    }
  });
});

describe("render for eyes", () => {
  it.skipIf(!process.env.SHARE_RENDER)("writes pngs", async () => {
    const { writeFileSync } = await import("node:fs");
    for (const lng of ["en", "fr"]) for (const cheers of [true, false]) views(tFor(lng)).forEach((v, i) => {
      const c = createCanvas(1080, 1920);
      drawCard(c.getContext("2d") as unknown as CanvasRenderingContext2D, cheers ? v : { ...v, cheers: null }, 3);
      writeFileSync(`${process.env.SHARE_RENDER}/${lng}-${cheers ? "cheers" : "plain"}-${i}-${v.style}.png`, c.toBuffer("image/png"));
    });
  });
});

describe("drawCard details", () => {
  const t = tFor("en");

  it("keeps a device attribution on every card style, without overlapping the footer", () => {
    for (const view of views(t)) {
      const { ctx, texts } = instrumented();
      drawCard(ctx, { ...view, source: "Garmin Forerunner 965" });
      const tag = texts.find(d => d.s === "Garmin Forerunner 965");
      expect(tag, view.style).toBeDefined();
      const sameRow = texts.filter(d => d !== tag && d.y === tag!.y);
      for (const d of sameRow) expect(d.x + d.w, `${view.style}: ${d.s}`).toBeLessThanOrEqual(tag!.x - tag!.w);
    }
  });

  it("wraps a word wider than the line without overflowing any line", () => {
    const view = views(t)[3] as Extract<CardView, { style: "week" }>;
    const wide: CardView = { ...view, model: { ...view.model, header: { kind: "race", title: "Supercalifragilisticexpialidociousmarathon and friends", daysToGo: 3 } } };
    const { ctx, texts } = instrumented();
    drawCard(ctx, wide);
    expect(texts.some(d => d.s.startsWith("Supercali") && d.s.endsWith("…"))).toBe(true);
    for (const d of texts) {
      const left = d.align === "right" ? d.x - d.w : d.align === "center" ? d.x - d.w / 2 : d.x;
      expect({ s: d.s, right: left + d.w }).toEqual({ s: d.s, right: Math.min(left + d.w, CARD_W - 26 + 0.5) });
    }
  });

  it("draws no tick on a run day whose planned session is still open", () => {
    const view = views(t)[3] as Extract<CardView, { style: "week" }>;
    const days = view.model.days.map((d, i) => i === 6 ? { ...d, state: "open" as const, isRunDay: true } : { ...d, state: "rest" as const, isRunDay: false });
    const { ctx, strokes } = instrumented();
    drawCard(ctx, { ...view, model: { ...view.model, days } });
    // Ticks are stroked at 2.4; rings at 2.
    expect(strokes.filter(w => w === 2.4)).toEqual([]);
  });
});

describe("drawCard switches", () => {
  const t = tFor("en");

  it("draws no route stroke with the route switched off", () => {
    const [on, off] = views(t);
    const a = instrumented(); drawCard(a.ctx, on!);
    const b = instrumented(); drawCard(b.ctx, off!);
    expect(a.strokes).toContain(ROUTE_STROKE);
    expect(b.strokes).not.toContain(ROUTE_STROKE);
  });

  it("prints no pace with the pace switch off", () => {
    const view = views(t)[2] as Extract<CardView, { style: "number" }>;
    const noPace: CardView = { ...view, model: { ...view.model, stats: view.model.stats.slice(0, 2) } };
    const { ctx, texts } = instrumented();
    drawCard(ctx, noPace);
    expect(texts.some(d => d.s.includes("/km"))).toBe(false);
  });
});

describe("drawCard cheers", () => {
  const t = tFor("en");
  const line = { key: "shareCard.cheers", vars: { count: 12 } };

  it("draws the count on every style, and nothing without it", () => {
    for (const view of views(t)) {
      const on = instrumented(); drawCard(on.ctx, { ...view, cheers: line });
      expect(on.texts.some(d => d.s === "12 cheers"), view.style).toBe(true);
      const off = instrumented(); drawCard(off.ctx, { ...view, cheers: null });
      expect(off.texts.some(d => /cheer/.test(d.s)), view.style).toBe(false);
    }
  });

  it("reads 500+ at the cap", () => {
    const { ctx, texts } = instrumented();
    drawCard(ctx, { ...views(t)[2]!, cheers: cheersLine({ date: "2026-11-20", km: 5, durationSec: 1500, cheers: 500 }) });
    expect(texts.some(d => d.s === "500+ cheers")).toBe(true);
  });

  it("sits below the route card's best-effort pill, not on it", () => {
    const view = views(t)[0] as Extract<CardView, { style: "route" }>;
    const { ctx, texts } = instrumented();
    drawCard(ctx, { ...view, cheers: line });
    const pill = texts.find(d => /5K|10K|Half|Fastest/i.test(d.s) && d.y > 500 && d.y < 560);
    const cheer = texts.find(d => d.s === "12 cheers")!;
    if (pill) expect(cheer.y).toBeGreaterThan(pill.y);
  });
});

describe.each(["en", "fr", "es"])("drawCard address in %s", (lng) => {
  const t = tFor(lng);
  const WORST = "Garmin Forerunner 965 Solar Edition";

  it("draws the address whole on every style, below everything else, clear of the cheers pill and the footer", () => {
    for (const view of views(t)) for (const cheers of [view.cheers ?? null, null]) for (const source of [null, WORST]) {
      const { ctx, texts } = instrumented();
      drawCard(ctx, { ...view, cheers, source });
      const addr = texts.filter(d => d.s === SHARE_ADDRESS);
      const label = `${view.style} cheers=${!!cheers} source=${!!source}`;
      expect(addr, label).toHaveLength(1);
      const a = addr[0]!;
      expect(a.x + a.w, label).toBeLessThanOrEqual(CARD_W - 26 + 0.5);
      expect(a.y, label).toBeLessThanOrEqual(640 - 12);
      for (const d of texts.filter(o => o !== a)) {
        // Cap top of the address (about 8 px above its baseline) clears every other baseline plus its descender.
        expect(d.y + 3, `${label}: ${d.s}`).toBeLessThan(a.y - 8);
      }
    }
  });

  it("never cuts a footer mid-word: the full line, or the brand alone", () => {
    const footers = [t("shareCard.footer"), t("shareCard.footerStores"), t("shareCard.week.footer"), "Running Coach"];
    let brandOnly = 0;
    for (const view of views(t)) if (view.style !== "number") for (const source of [null, "Garmin Forerunner 965", WORST]) {
      const { ctx, texts } = instrumented();
      drawCard(ctx, { ...view, source });
      const row = texts.filter(d => d.y >= 595 && d.y <= 606 && d.align !== "right" && d.s !== SHARE_ADDRESS);
      const foot = row.find(d => footers.includes(d.s));
      expect(foot, `${view.style} ${source}: ${row.map(d => d.s)}`).toBeDefined();
      expect(row.some(d => d.s.endsWith("…")), `${view.style} ${source}`).toBe(false);
      if (source && foot!.s === "Running Coach" && view.style === "week") brandOnly++;
    }
    if (lng === "fr") expect(brandOnly).toBeGreaterThan(0);
  });

  it("never adds anything per run to the address", () => {
    expect(SHARE_ADDRESS).not.toMatch(/[?=#]/);
    for (const view of views(t)) {
      const { ctx, texts } = instrumented();
      drawCard(ctx, view);
      expect(texts.filter(d => /run\.camboulive|\/get/.test(d.s)).map(d => d.s)).toEqual([SHARE_ADDRESS]);
    }
  });
});

describe("share address constant", () => {
  it("is the web app's host plus /get", () => {
    expect(SHARE_ADDRESS).toBe(new URL(WEB_APP_ORIGIN).host + "/get");
  });
});
