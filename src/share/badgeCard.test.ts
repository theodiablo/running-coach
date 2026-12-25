import { describe, it, expect, beforeAll } from "vitest";
import { Path2D as NapiPath2D, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import i18next from "i18next";
import en from "../i18n/locales/en";
import fr from "../i18n/locales/fr";
import es from "../i18n/locales/es";
import { CARD_W } from "./cardChrome";
import type { TFn } from "./cardChrome";
import { badgeModel, badgesModel, drawBadgeCard, drawBadgesCard, gridCols } from "./badgeCard";
import { LUCIDE_NAMES, drawLucide } from "./lucideCanvas";
import { momentCard } from "./momentCard";
import type { Badge } from "../utils/badges";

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

const ICONS: Badge["Icon"][] = ["Footprints", "Medal", "Trophy", "Gauge", "CalendarCheck", "CalendarHeart", "Star", "Flag", "MapPin", "Mountain", "PersonStanding", "Sparkles"];
const IDS = [
  "dist-first-5k", "dist-first-10k", "dist-first-half", "dist-first-marathon", "vol-100", "vol-500", "vol-1000",
  "weeks-4", "weeks-12", "weeks-26", "race-wishlist", "race-done-1", "race-done-5", "gps-first", "elev-1000", "elev-5000",
  "stretch-first", "stretch-10", "stretch-weeks-4", "stretch-weeks-12", "stretch-all",
];
const ICON_OF = (i: number) => ICONS[i % ICONS.length]!;

// Real badge copy in the locale, so the longest labels and descriptions are exercised.
function badgesFor(lng: string, total: number, unlocked: number): Badge[] {
  const dict = (lng === "fr" ? fr : lng === "es" ? es : en) as unknown as Record<string, Record<string, { label: string; desc: string }>>;
  return IDS.slice(0, total).map((id, i) => ({
    id, Icon: ICON_OF(i), unlocked: i < unlocked, progress: i < unlocked ? 1 : 0, hint: null,
    label: dict.badges![id]!.label, desc: dict.badges![id]!.desc,
  }));
}

describe("lucide on canvas", () => {
  it("maps the 12 badge icons and the fallback, and each draws pixels", () => {
    expect(LUCIDE_NAMES).toHaveLength(13);
    for (const name of LUCIDE_NAMES) {
      const canvas = createCanvas(96, 96);
      const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
      expect(() => drawLucide(ctx, name, 8, 8, 80, "#ffffff")).not.toThrow();
      const data = canvas.getContext("2d").getImageData(0, 0, 96, 96).data;
      let lit = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) lit++;
      expect({ name, lit: lit > 200 }).toEqual({ name, lit: true });
    }
  });

  it("falls back to Award for an unknown name", () => {
    const draw = (n: string) => {
      const c = createCanvas(48, 48);
      drawLucide(c.getContext("2d") as unknown as CanvasRenderingContext2D, n, 0, 0, 48, "#fff");
      return c.toBuffer("image/png").toString("base64");
    };
    expect(draw("Nope")).toBe(draw("Award"));
  });
});

describe("badge models", () => {
  it("counts what is earned", () => {
    const m = badgesModel(badgesFor("en", 16, 9));
    expect([m.unlocked, m.total]).toEqual([9, 16]);
  });
  it("picks a tidy grid for 16 and 21 badges", () => {
    expect([gridCols(16), gridCols(21), gridCols(19)]).toEqual([4, 5, 5]);
  });
});

describe("momentCard for badges", () => {
  const t = tFor("en");
  const b = badgesFor("en", 16, 3)[0]!;
  it("names the file, summary and prep key from the data", () => {
    const one = momentCard({ kind: "badge", badge: b, unlocked: 3, total: 16 }, t)!;
    expect(one.fileName).toBe("badge-dist-first-5k.png");
    expect(one.summary).toContain("First 5K");
    const all = momentCard({ kind: "badges", badges: badgesFor("en", 16, 3) }, t)!;
    expect(all.fileName).toBe("badges.png");
    expect(all.summary).toBe("3 of 16 badges earned.");
  });
  it("changes the prep key with the language and the data", () => {
    const k = (lng: string, u: number) => momentCard({ kind: "badges", badges: badgesFor(lng, 16, u) }, tFor(lng))!.prepKey;
    expect(k("en", 3)).not.toBe(k("fr", 3));
    expect(k("en", 3)).not.toBe(k("en", 4));
    const one = (lng: string, n: number) => momentCard({ kind: "badge", badge: badgesFor(lng, 16, 3)[0]!, unlocked: n, total: 16 }, tFor(lng))!.prepKey;
    expect(one("en", 3)).not.toBe(one("fr", 3));
    expect(one("en", 3)).not.toBe(one("en", 4));
  });
  it("has no card for kinds that are not built yet", () => {
    expect(momentCard({ kind: "year" } as never, t)).toBeNull();
  });
});

function cards(lng: string) {
  const t = tFor(lng);
  const all = (n: number, u: number) => badgesFor(lng, n, u);
  const widest = all(21, 21).reduce((a, b) => (b.label.length + b.desc.length > a.label.length + a.desc.length ? b : a));
  return [
    { name: "badge", draw: (ctx: CanvasRenderingContext2D) => drawBadgeCard(ctx, badgeModel(all(21, 14)![2]!, 14, 21), t) },
    { name: "badge-long", draw: (ctx: CanvasRenderingContext2D) => drawBadgeCard(ctx, badgeModel(widest, 21, 21), t) },
    { name: "badges-16", draw: (ctx: CanvasRenderingContext2D) => drawBadgesCard(ctx, badgesModel(all(16, 9)), t) },
    { name: "badges-21", draw: (ctx: CanvasRenderingContext2D) => drawBadgesCard(ctx, badgesModel(all(21, 14)), t) },
    { name: "badges-0", draw: (ctx: CanvasRenderingContext2D) => drawBadgesCard(ctx, badgesModel(all(16, 0)), t) },
    { name: "badges-all", draw: (ctx: CanvasRenderingContext2D) => drawBadgesCard(ctx, badgesModel(all(21, 21)), t) },
  ];
}

describe.each(["en", "fr", "es"])("badge cards in %s", (lng) => {
  it("keeps every line of text inside the card", () => {
    for (const c of cards(lng)) {
      const { ctx, texts } = instrumented();
      c.draw(ctx);
      expect(texts.length).toBeGreaterThan(4);
      for (const d of texts) {
        const left = d.align === "right" ? d.x - d.w : d.align === "center" ? d.x - d.w / 2 : d.x;
        expect({ card: c.name, s: d.s, ok: left >= 0 && left + d.w <= CARD_W + 0.5 }).toEqual({ card: c.name, s: d.s, ok: true });
      }
    }
  });

  it("never prints a raw i18n key", () => {
    for (const c of cards(lng)) {
      const { ctx, texts } = instrumented();
      c.draw(ctx);
      expect(texts.filter(d => /shareCard\.|badges\.|common\./.test(d.s))).toEqual([]);
    }
  });
});

describe("render for eyes", () => {
  it.skipIf(!process.env.SHARE_RENDER)("writes pngs", async () => {
    const { writeFileSync } = await import("node:fs");
    for (const lng of ["en", "fr", "es"]) for (const c of cards(lng)) {
      const canvas = createCanvas(1080, 1920);
      const ctx = canvas.getContext("2d");
      ctx.scale(3, 3);
      c.draw(ctx as unknown as CanvasRenderingContext2D);
      writeFileSync(`${process.env.SHARE_RENDER}/${lng}-${c.name}.png`, canvas.toBuffer("image/png"));
    }
  });
});
