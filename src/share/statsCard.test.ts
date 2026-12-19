import { describe, it, expect, beforeAll } from "vitest";
import { Path2D as NapiPath2D, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import i18next from "i18next";
import en from "../i18n/locales/en";
import fr from "../i18n/locales/fr";
import es from "../i18n/locales/es";
import { CARD_W } from "./cardChrome";
import type { TFn } from "./cardChrome";
import { drawStatsCard, statsModel } from "./statsCard";
import { momentCard } from "./momentCard";
import type { PeriodTotals } from "../utils/yearStats";
import type { Run } from "../types";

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

const base: PeriodTotals = {
  km: 1234.5, runs: 142, crossSessions: 3, timeSec: 118 * 3600 + 900, elevation: 12345,
  activeWeeks: 41, longest: { km: 21.3, date: "2026-05-10" },
};
const VARIANTS: Record<string, PeriodTotals> = {
  four: base,
  three: { ...base, elevation: null },
  two: { ...base, elevation: null, timeSec: 0, longest: null },
  one: { ...base, elevation: null, timeSec: 0, longest: null, activeWeeks: 0 },
  huge: { ...base, km: 12345.4, runs: 12345, elevation: 123456, timeSec: 1234 * 3600, activeWeeks: 1234, longest: { km: 1234.5, date: "2026-05-10" } },
  tiny: { ...base, km: 3.2, runs: 1, elevation: null, timeSec: 1200, activeWeeks: 1, longest: { km: 3.2, date: "2026-05-10" } },
};

const titleFor = (t: TFn, all: boolean) => (all ? t("shareCard.stats.eyebrowAll") : t("shareCard.stats.eyebrowYear", { year: 2026 }));
const model = (v: string, lng: string, all = false) => statsModel(VARIANTS[v]!, tFor(lng), lng, titleFor(tFor(lng), all))!;

describe("statsModel", () => {
  const t = tFor("en");
  it("is null without running km", () => {
    expect(statsModel({ ...base, km: 0 }, t, "en", "x")).toBeNull();
  });
  it("picks climb, hours, runs, weeks in that order and drops longest at four", () => {
    expect(model("four", "en").figures.map(f => f.id)).toEqual(["climb", "hours", "runs", "weeks"]);
  });
  it("closes up when a figure has nothing to say", () => {
    expect(model("three", "en").figures.map(f => f.id)).toEqual(["hours", "runs", "weeks", "longest"]);
    expect(model("two", "en").figures.map(f => f.id)).toEqual(["runs", "weeks"]);
    expect(model("one", "en").figures.map(f => f.id)).toEqual(["runs"]);
  });
  it("never shows an empty figure", () => {
    for (const v of Object.keys(VARIANTS)) for (const f of model(v, "en").figures) expect(f.value).not.toMatch(/^(0|—|0 m)$/);
  });
  it("formats hours and distance by size, with the locale's grouping", () => {
    const m = statsModel({ ...base, timeSec: 5400, km: 3.24, elevation: null }, t, "en", "x")!;
    expect(m.hero).toBe("3.2");
    expect(m.figures.find(f => f.id === "hours")).toMatchObject({ value: "1.5", label: "hours" });
    const big = model("huge", "en");
    expect(big.hero).toBe("12,345");
    expect(big.figures[0]!.value).toBe("123,456 m");
    expect(model("huge", "fr").hero).toMatch(/^12\s345$/);
    expect(model("four", "en")!.figures[1]!.value).toBe("118");
  });
  it("uses singular labels for one", () => {
    expect(model("tiny", "en").figures.map(f => f.label)).toContain("run");
  });
});

describe("momentCard for stats", () => {
  const t = tFor("en");
  const run = (date: string, km: number): Run => ({ id: date, date, type: "EASY", km, durationSec: km * 360 } as unknown as Run);
  const moment = (runs: Run[]) => ({ kind: "stats" as const, runs, today: "2026-12-18" });
  it("offers the year by default, with both chips", () => {
    const c = momentCard(moment([run("2026-03-01", 5), run("2025-03-01", 9)]), t)!;
    expect(c.variant).toBe("year");
    expect(c.variants?.map(v => v.label)).toEqual(["This year", "All time"]);
    expect(c.fileName).toBe("stats-2026.png");
    expect(c.summary).toContain("2026 so far: 5 km");
  });
  it("switches to all time on request", () => {
    const c = momentCard(moment([run("2026-03-01", 5), run("2025-03-01", 9)]), t, { variant: "all" })!;
    expect([c.variant, c.fileName, c.summary]).toEqual(["all", "stats-all-time.png", expect.stringContaining("All time: 14 km")]);
  });
  it("falls back to all time, without chips, when the year has no running km", () => {
    const c = momentCard(moment([run("2025-03-01", 9)]), t)!;
    expect([c.variant, c.variants]).toEqual(["all", undefined]);
  });
  it("has no card without any running km", () => {
    expect(momentCard(moment([]), t)).toBeNull();
    expect(momentCard(moment([{ ...run("2026-03-01", 0), type: "OTHER" } as Run]), t)).toBeNull();
  });
  it("changes the prep key with the variant, the language and the figures", () => {
    const runs = [run("2026-03-01", 5), run("2025-03-01", 9)];
    const k = (o: { variant?: string; lang?: string }, r = runs, lng = "en") => momentCard(moment(r), tFor(lng), o)!.prepKey;
    expect(k({})).not.toBe(k({ variant: "all" }));
    expect(k({ lang: "en" })).not.toBe(k({ lang: "fr" }, runs, "fr"));
    expect(k({})).not.toBe(k({}, [...runs, run("2026-04-01", 3)]));
  });
});

const names = Object.keys(VARIANTS).flatMap(v => [v, `${v}-all`]);
const drawFor = (name: string, lng: string) => (ctx: CanvasRenderingContext2D) => {
  const [v, all] = name.split("-");
  drawStatsCard(ctx, model(v!, lng, all === "all"));
};

describe.each(["en", "fr", "es"])("stats cards in %s", (lng) => {
  it("keeps every line of text inside the card", () => {
    for (const name of names) {
      const { ctx, texts } = instrumented();
      drawFor(name, lng)(ctx);
      expect(texts.length).toBeGreaterThan(5);
      for (const d of texts) {
        const left = d.align === "right" ? d.x - d.w : d.align === "center" ? d.x - d.w / 2 : d.x;
        expect({ name, s: d.s, ok: left >= 0 && left + d.w <= CARD_W + 0.5 }).toEqual({ name, s: d.s, ok: true });
      }
    }
  });

  it("never prints a raw i18n key or an ellipsis", () => {
    for (const name of names) {
      const { ctx, texts } = instrumented();
      drawFor(name, lng)(ctx);
      expect(texts.filter(d => /shareCard\.|common\.|\{\{|…/.test(d.s))).toEqual([]);
    }
  });
});

describe("render for eyes", () => {
  it.skipIf(!process.env.SHARE_RENDER)("writes pngs", async () => {
    const { writeFileSync } = await import("node:fs");
    for (const lng of ["en", "fr", "es"]) for (const name of names) {
      const canvas = createCanvas(1080, 1920);
      const ctx = canvas.getContext("2d");
      ctx.scale(3, 3);
      drawFor(name, lng)(ctx as unknown as CanvasRenderingContext2D);
      writeFileSync(`${process.env.SHARE_RENDER}/stats-${lng}-${name}.png`, canvas.toBuffer("image/png"));
    }
  });
});
