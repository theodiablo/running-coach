import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import i18next from "i18next";
import en from "../i18n/locales/en";
import fr from "../i18n/locales/fr";
import es from "../i18n/locales/es";
import { dayNameIn } from "../i18n";
import { TCLR } from "../constants";
import type { LangId } from "../i18n";
import { fmt, addDays } from "../utils/format";
import { editionLabel } from "../utils/races";
import { drawCard, ROUTE_BOX, ROUTE_STROKE } from "./drawCard";
import type { CardView, TFn } from "./drawCard";
import { cardView } from "./cardView";
import type { CardToggles } from "./cardView";
import { numberModel } from "./cardModel";
import type { CardInput, CardStyle } from "./cardModel";
import { routeShapeWithTruth } from "./routeShape";
import { fromPublicCard, toPublicCard, validatePublicCard } from "./publicCard";
import type { PublicCard } from "./publicCard";
import type { Plan, PlanSession, Run, SettingsState } from "../types";
import * as sharedCard from "../../supabase/functions/_shared/shareCard.ts";

const S = sharedCard as unknown as {
  CARD_KEYS: string[]; ROUTE_BOX: typeof ROUTE_BOX; ROUTE_STROKE: number; SHARE_CARD_TOKEN_RE: RegExp;
  isCleanString: (s: string) => boolean; normalizeSource: (s: unknown) => string | null;
  checkPng: (b: Uint8Array) => Promise<{ ok: boolean; reason?: string }>; cardPageHtml: (t: string, token: string) => string;
  CARD_PAGE_SENTINEL: string; editionLabel: (n: string, d: string) => string; mintCardToken: (b: Uint8Array) => string;
  servedCard: (c: PublicCard, title: string | null) => PublicCard; cardHash: (c: PublicCard) => Promise<string>;
  SITE_ORIGIN: string;
};

const LOCALES: LangId[] = ["en", "fr", "es"];
const FONT_FILES: [string, string][] = [
  ["Archivo", "@fontsource/archivo/files/archivo-latin-800-normal.woff2"],
  ["Archivo", "@fontsource/archivo/files/archivo-latin-900-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-400-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-600-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-700-normal.woff2"],
];
beforeAll(() => { for (const [family, file] of FONT_FILES) GlobalFonts.registerFromPath(require.resolve(file), family); });

function tFor(lng: string): TFn {
  const inst = i18next.createInstance();
  void inst.init({ lng, resources: { en: { translation: en }, fr: { translation: fr }, es: { translation: es } }, interpolation: { escapeValue: false } });
  return (key, vars) => inst.t(key, vars ?? {});
}

const settings = { raceDate: "2026-12-06", goalSec: "", distanceKm: "", raceElevation: 0, name: "", targetEditionId: "behobia-2026-12-06" } as unknown as SettingsState;
const monday = "2026-11-16";
const LAT0 = 48.85, LNG0 = 2.35;
const loop = Array.from({ length: 400 }, (_, i) => {
  const a = (i / 399) * Math.PI * 2;
  return [LAT0 + Math.sin(a) * 0.02, LNG0 + Math.cos(a) * 0.03 - 0.03, i * 1000, null] as const;
});

function plan(): Plan {
  const weeks = Array.from({ length: 4 }, (_, i) => {
    const start = addDays(monday, (i - 1) * 7);
    const sessions: PlanSession[] = [
      { id: `w${i}e`, date: addDays(start, 1), type: "EASY", desc: "", km: 6, pace: 360, done: i < 1 },
      { id: `w${i}l`, date: addDays(start, 5), type: "LONG", desc: "", km: 12, pace: 380 },
    ];
    if (i === 3) sessions.push({ id: "race", date: addDays(start, 6), type: "RACE", desc: "", km: 21.1, pace: 300 });
    return { weekNumber: i + 1, startDate: start, phase: "BUILD", sessions };
  });
  return { raceDate: weeks[3]!.sessions[2]!.date, weeks } as Plan;
}

const ALL_ON: CardToggles = { showRoute: true, showPace: true, showHr: true, showCheers: true };

// A real view through the builder's own cardView, with the knobs a test needs.
function build(style: CardStyle, o: { run?: Partial<Run>; toggles?: Partial<CardToggles>; today?: string; lng?: LangId } = {}) {
  const run: Run = { id: "r1", date: addDays(monday, 1), type: "EASY", km: 10.2, durationSec: 3130, hr: 151, elevation: 120, cheers: 12,
    device: "Garmin Forerunner 965", bestEfforts: { "10k": 3130 }, ...o.run };
  const raceLabel = "Behobia-San Sebastián 2026";
  const input: CardInput = { run, runs: [{ ...run, id: "p", date: "2026-03-01", durationSec: 3300, bestEfforts: { "10k": 3300 } }], plan: plan(), settings,
    participations: [], today: o.today ?? run.date, hasRoute: true, raceLabel };
  const shape = routeShapeWithTruth(loop as never, { box: ROUTE_BOX, mask: true, strokePx: ROUTE_STROKE })!;
  const indoor = !(Number(run.km) > 0);
  const view = cardView(input, style, shape.shape, indoor, { ...ALL_ON, ...o.toggles }, tFor(o.lng ?? "en"));
  return { view, input, truth: shape };
}

const card = (style: CardStyle, o: Parameters<typeof build>[1] = {}): PublicCard => {
  const { view, input } = build(style, o);
  return toPublicCard(view, input, o.lng ?? "en");
};
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const ok = (c: unknown) => validatePublicCard(c).ok;

describe("the route card's headline on a page", () => {
  it("accepts a race's own headline, which the server must know", () => {
    const c = card("route", { run: { type: "RACE" } });
    expect((c as { model: { headline: { key: string } } }).model.headline.key).toMatch(/^shareCard\.head\.race\./);
    expect(ok(clone(c))).toBe(true);
  });

  it("never carries the runner's own words", () => {
    const { view, input } = build("route");
    expect(() => toPublicCard({ ...view, words: "Ran it with Ane" }, input, "en")).toThrow();
  });
});

describe("a race's whole course", () => {
  it("is published as drawn, start included, and passes the validator", () => {
    const { view, input } = build("route");
    const whole = routeShapeWithTruth(loop as never, { box: ROUTE_BOX, mask: false, strokePx: ROUTE_STROKE })!;
    const stored = toPublicCard({ ...view, shape: whole.shape } as typeof view, input, "en");
    expect(ok(stored)).toBe(true);
    if (stored.style !== "route" || !stored.shape) throw new Error("no route");
    const near = stored.shape.paths.flat().some(([x, y]) => Math.hypot(x - whole.trueStart[0], y - whole.trueStart[1]) < 1);
    expect(near).toBe(true);
  });
});

describe("the allowlist", () => {
  it.each(LOCALES)("every key a card may carry resolves in %s", (lng) => {
    const inst = i18next.createInstance();
    void inst.init({ lng, fallbackLng: false, resources: { [lng]: { translation: { en, fr, es }[lng] } }, interpolation: { escapeValue: false } });
    const missing = S.CARD_KEYS.filter(k => !inst.exists(k, { count: 2 }));
    expect(missing).toEqual([]);
  });

  it("covers every key the model emits, in every style", () => {
    const seen = new Set<string>();
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) { if (k === "key" || k === "dist") seen.add(String(x)); else walk(x); }
      }
    };
    for (const style of ["route", "number", "week"] as const) {
      for (const run of [{}, { km: 0, durationSec: 1800, activity: "bike" as const }, { km: 5, durationSec: 1500, bestEfforts: { "5k": 1500 }, cheers: 500 }]) {
        walk(card(style, { run }));
      }
    }
    expect([...seen].filter(k => /^[a-z]+\./i.test(k) && !S.CARD_KEYS.includes(k))).toEqual([]);
  });

  it("mirrors the constants the drawing code owns", () => {
    expect([...(sharedCard as { CARD_TYPES: string[] }).CARD_TYPES].sort()).toEqual(Object.keys(TCLR).sort());
    expect(S.ROUTE_BOX).toEqual(ROUTE_BOX);
    expect(S.ROUTE_STROKE).toBe(ROUTE_STROKE);
  });
});

describe("a real card round trip", () => {
  it.each(["route", "number", "week"] as const)("%s: serialises, validates, and survives JSON unchanged", (style) => {
    const c = card(style);
    const v = validatePublicCard(JSON.parse(JSON.stringify(c)));
    expect(v.ok).toBe(true);
    expect(v.ok && v.card).toEqual(c);
  });

  it("answers the same bytes for the same card (the dedupe hash)", async () => {
    const a = await S.cardHash(card("route")), b = await S.cardHash(card("route"));
    expect(a).toBe(b);
    expect(a).not.toBe(await S.cardHash(card("number")));
  });

  it("figures the checker must accept: --, --:--, 10.2 km, 12 s", () => {
    const week = clone(card("week")) as Extract<PublicCard, { style: "week" }>;
    week.runFigure = "10.2 km";
    week.runLine = "--:-- · --:-- /km";
    expect(ok(week)).toBe(true);
    week.runFigure = "--";
    expect(ok(week)).toBe(true);
    const num = clone(card("number", { run: { bestEfforts: { "10k": 2900 } }, today: addDays(monday, 1) })) as Extract<PublicCard, { style: "number" }>;
    num.model.context = { key: "shareCard.number.faster", vars: { delta: "12 s" } };
    expect(ok(num)).toBe(true);
    num.model.context = { key: "shareCard.number.faster", vars: { delta: "1:05" } };
    expect(ok(num)).toBe(true);
    num.model.figure = "--";
    expect(ok(num)).toBe(true);
    num.model.stats = [{ label: { key: "shareCard.stat.pace" }, value: "--:--", unit: "/km" }];
    expect(ok(num)).toBe(true);
  });
});

describe("normalised at publish", () => {
  it("stores a today run as its weekday", () => {
    const { view, input } = build("week", { today: addDays(monday, 1) });
    expect(view.style === "week" && view.model.runDay).toEqual({ today: true });
    const c = toPublicCard(view, input, "en") as Extract<PublicCard, { style: "week" }>;
    expect(c.model.runDay).toEqual({ weekday: 1 });
    expect(JSON.stringify(c)).not.toContain("today");
  });

  it("stores the catalogue id, never the race title", () => {
    const c = card("week") as Extract<PublicCard, { style: "week" }>;
    expect(c.model.header).toEqual({ kind: "race", editionId: "behobia-2026-12-06", daysToGo: 19 });
    expect(JSON.stringify(c)).not.toMatch(/Behobia-San|title/);
  });

  it("stores no id when the title was not a catalogue race", () => {
    const { view, input } = build("week");
    if (view.style === "week" && view.model.header.kind === "race") view.model.header.title = null;
    const c = toPublicCard(view, input, "fr") as Extract<PublicCard, { style: "week" }>;
    expect(c.model.header).toMatchObject({ editionId: null });
  });

  it("maps an unknown activity to a workout before the key is built", () => {
    const input = { run: { id: "i", date: "2026-11-20", type: "OTHER", km: 0, durationSec: 1800, activity: "swim" }, runs: [], plan: null, settings,
      participations: [], today: "2026-11-20", hasRoute: false } as unknown as CardInput;
    expect(numberModel(input, true).label).toEqual({ key: "shareCard.activity.other" });
  });

  it("keeps a Garmin model only in a shape that cannot carry prose; other brands stay brand-only", () => {
    for (const ok of ["Garmin Forerunner 965", "Garmin Fenix 7 Pro", "Garmin Edge 1040 Solar", "Garmin Connect", "Garmin Forerunner 255S", "Garmin"]) {
      expect(S.normalizeSource(ok)).toBe(ok);
    }
    expect(S.normalizeSource("Garmin forerunner 965")).toBe("Garmin Forerunner 965");
    for (const bad of ["Garmin call me 0612345678 now", "Garmin Forerunner 06 12 34 56", "Garmin Buy cheap pills", "Garmin Forerunner 965 Solar Edition",
      "Garmin Forerunner 123456", "Garmin Fenix 7 <script>", "Garmin evil.com", "Garmin Forerunner call me",
      "Garmin Index 0800 1234", "Garmin Connect 5551 2345", "Garmin Forerunner 0612 3456"]) {
      const out = S.normalizeSource(bad) as string;
      expect(out).toBe("Garmin");
    }
    for (const any of ["Garmin Forerunner 1234 5678", "Garmin Edge 1040 Solar", "Garmin Fenix 7 Pro"]) {
      const out = S.normalizeSource(any) as string;
      expect(out).not.toMatch(/\d{5,}/);
      expect(out.split(" ").length - 2).toBeLessThanOrEqual(2);
    }
    expect(S.normalizeSource("Apple Watch Ultra 2")).toBe("Apple Watch");
    expect(S.normalizeSource("Polar Vantage V3 call 0612345678")).toBe("Polar");
    expect(S.normalizeSource("GarminX")).toBeNull();
    expect(S.normalizeSource("my own device")).toBeNull();
    expect(card("number", { run: { device: "Wahoo Elemnt" } }).source).toBeNull();
    expect(card("number", { run: { device: "Garmin Forerunner 965" } }).source).toBe("Garmin Forerunner 965");
  });

  it("the validator rebuilds a stored source through the same rule", () => {
    const stored = JSON.parse(JSON.stringify(card("number")));
    const cases: [string, string | null][] = [["Garmin call me 0612345678 now", "Garmin"], ["Garmin Forerunner 965", "Garmin Forerunner 965"],
      ["Polar Vantage V3 Titan", "Polar"], ["my own device", null]];
    for (const [source, want] of cases) {
      const v = validatePublicCard({ ...stored, source });
      expect(v.ok && v.card.source).toBe(want);
    }
  });

  it("drops the route when the runner hides it", () => {
    const c = card("route", { toggles: { showRoute: false } }) as Extract<PublicCard, { style: "route" }>;
    expect(c.shape).toBeNull();
    expect(c.showRoute).toBe(false);
  });
});

describe("the route stored is a subset of what the PNG shows", () => {
  const { view, input, truth } = build("route");
  const c = toPublicCard(view, input, "en") as Extract<PublicCard, { style: "route" }>;

  it("holds paths only: no centre, radius, scale or kept length", () => {
    const text = JSON.stringify(c);
    for (const k of ["start", "finish", "maskRadiusPx", "masked", "keptM", "keptPoints", "pxPerM", "centre"]) expect(text, k).not.toContain(`"${k}"`);
    expect(Object.keys(c.shape!)).toEqual(["paths"]);
  });

  it("stores the line as drawn, so nothing of the trimmed ends", () => {
    const drawn = truth.shape.paths.flat();
    expect(c.shape!.paths.flat().length).toBe(drawn.length);
    for (const [x, y] of c.shape!.paths.flat()) expect(drawn.some(p => Math.hypot(p[0] - x, p[1] - y) < 0.1)).toBe(true);
    for (const p of [truth.trueStart, truth.trueFinish]) {
      expect(Math.min(...c.shape!.paths.flat().map(q => Math.hypot(q[0] - p[0], q[1] - p[1])))).toBeGreaterThan(ROUTE_STROKE / 2);
    }
  });

  it("keeps a trace with many GPS gaps inside the server's 64 paths and 48 KB, longest first", () => {
    const paths: [number, number][][] = Array.from({ length: 150 }, (_, i) => [[40 + i, 100], [40 + i + 1 + (i % 7), 120 + (i % 5)]]);
    const gappy = { ...truth.shape, paths, start: [0, 0] as [number, number], finish: [0, 0] as [number, number] };
    const stored = toPublicCard({ ...view, shape: gappy } as CardView, input, "en") as Extract<PublicCard, { style: "route" }>;
    expect(stored.shape!.paths).toHaveLength(64);
    expect(ok(stored)).toBe(true);
    const lens = stored.shape!.paths.map(p => Math.hypot(p[1]![0] - p[0]![0], p[1]![1] - p[0]![1]));
    expect(Math.min(...lens)).toBeGreaterThanOrEqual(Math.max(...paths.filter(p => !stored.shape!.paths.some(q => q[0]![0] === p[0]![0])).map(p => Math.hypot(p[1]![0] - p[0]![0], p[1]![1] - p[0]![1]))) - 0.2);
  });

  it("rounds to 0.1 card px", () => {
    for (const p of c.shape!.paths.flat()) for (const n of p) expect(Math.round(n * 10) / 10).toBe(n);
  });

  it("is refused when it carries the centres or a radius", () => {
    for (const extra of [{ start: [10, 10] }, { finish: [1, 2] }, { maskRadiusPx: 40 }, { masked: true }]) {
      expect(ok({ ...clone(c), shape: { ...clone(c.shape), ...extra } })).toBe(false);
    }
  });

  it("is refused outside the box, over 4000 points, over 64 paths, or with a single point", () => {
    const shape = (paths: number[][][]) => ({ ...clone(c), shape: { paths } });
    expect(ok(shape([[[0, 0], [100, 100]]]))).toBe(false);
    expect(ok(shape([[[100, 100], [NaN, 1]]]))).toBe(false);
    expect(ok(shape([[[100, 100]]]))).toBe(false);
    expect(ok(shape([Array.from({ length: 4001 }, (_, i) => [100 + (i % 50), 100 + (i % 7)])]))).toBe(false);
    expect(ok(shape(Array.from({ length: 65 }, () => [[100, 100], [101, 101]])))).toBe(false);
    expect(ok(shape([[[100, 100], [101, 101]]]))).toBe(true);
  });
});

describe("planted attacks are refused", () => {
  const route = card("route") as Extract<PublicCard, { style: "route" }>;
  const number = card("number", { run: { bestEfforts: { "10k": 2900 } } }) as Extract<PublicCard, { style: "number" }>;
  const week = card("week") as Extract<PublicCard, { style: "week" }>;
  const mutate = (base: unknown, f: (c: any) => void) => { const c = clone(base); f(c); return c; }; // oxlint-disable-line typescript/no-explicit-any

  const attacks: [string, unknown][] = [
    ["an extra root field", mutate(route, c => { c.name = "Sam"; })],
    ["a free-text title", mutate(week, c => { c.model.header.title = "Buy pills at pills.example"; })],
    ["an unknown version", mutate(route, c => { c.v = 2; })],
    ["an unknown locale", mutate(route, c => { c.locale = "de"; })],
    ["an unknown key", mutate(number, c => { c.model.stats[0].label.key = "shareCard.evil"; })],
    ["a key from outside the allowlist", mutate(number, c => { c.model.label = { key: "login.title" }; })],
    ["a wrong key for the slot", mutate(route, c => { c.footer = { key: "shareCard.stat.pace" }; })],
    ["vars on a key that takes none", mutate(route, c => { c.footer.vars = { x: "<img onerror=alert(1)>" }; })],
    ["a markup delta", mutate(number, c => { c.model.context = { key: "shareCard.number.faster", vars: { delta: "<img onerror=alert(1)>" } }; })],
    ["a link as a figure", mutate(number, c => { c.model.figure = "evil.COM"; })],
    ["a link as a duration", mutate(number, c => { c.model.stats[1].value = "evil.com"; })],
    ["a javascript: figure", mutate(number, c => { c.model.figure = "javascript:alert(1)"; })],
    ["a bidi override in a figure", mutate(number, c => { c.model.figure = "12\u202E:00"; })],
    ["an unknown stat unit", mutate(number, c => { c.model.stats[0].unit = "evil.com"; })],
    ["a km figure with a time label", mutate(number, c => { c.model.stats[1].value = "10.2"; })],
    ["a runLine with a link", mutate(week, c => { c.runLine = "5:00 /km · evil.COM"; })],
    ["a runLine over 64 chars", mutate(week, c => { c.runLine = Array(20).fill("12:00").join(" · "); })],
    ["a runFigure that is text", mutate(week, c => { c.runFigure = "call me"; })],
    ["a date that does not exist", mutate(route, c => { c.date = "2026-02-31"; })],
    ["a date in prose", mutate(route, c => { c.date = "yesterday"; })],
    ["an edition id with a dot", mutate(week, c => { c.model.header.editionId = "evil.com"; })],
    ["an edition id over 64 chars", mutate(week, c => { c.model.header.editionId = "a".repeat(65); })],
    ["a cheers count over the cap", mutate(route, c => { c.cheers = { key: "shareCard.cheers", vars: { count: 501 } }; })],
    ["a cheers count as text", mutate(route, c => { c.cheers = { key: "shareCard.cheers", vars: { count: "5 <b>" } }; })],
    ["a day-state outside the enum", mutate(week, c => { c.model.days[0].state = "missed"; })],
    ["six days", mutate(week, c => { c.model.days.pop(); })],
    ["a weekday out of range", mutate(week, c => { c.model.runDay.weekday = 7; })],
    ["a stored 'today'", mutate(week, c => { c.model.runDay = { today: true }; })],
    ["a stat count of zero", mutate(number, c => { c.model.stats = []; })],
    ["a non-object", "route"],
    ["null", null],
    ["an array", []],
    ["a route flag with no shape", mutate(route, c => { c.shape = null; })],
    ["a card over 48 KB", mutate(route, c => { c.shape.paths = Array.from({ length: 64 }, () => Array.from({ length: 60 }, (_, i) => [100.123456789 + i, 100.987654321 + i])); })],
  ];

  it.each(attacks)("%s", (_name, bad) => { expect(ok(bad)).toBe(false); });

  it("passes the untouched cards (the mutations above are the only difference)", () => {
    for (const c of [route, number, week]) expect(ok(c)).toBe(true);
  });

  it("stores an unknown source as null instead of passing it through", () => {
    const r = validatePublicCard(mutate(route, c => { c.source = "evil.COM"; }));
    expect(r.ok && r.card.source).toBeNull();
  });

  it("rebuilds: a prototype-pollution field never reaches the result", () => {
    const text = JSON.stringify(route).replace(/^\{/, '{"__proto__":{"polluted":1},');
    expect(ok(JSON.parse(text))).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("the string wall", () => {
  it.each(["evil.COM", "EVIL.com", "Evil.Com/x", "http://x", "HTTPS://x", "www.x", "WWW.x", "a@b", "x\u202Ey", "x\u2066y", "x\u0007y", "<img>", "a>b", "evil\uFF0Ecom", "bit.ly"])(
    "rejects %j", (s) => { expect(S.isCleanString(s)).toBe(false); });
  it.each(["10.2 km", "5:08 /km", "+1240 m", "Garmin Forerunner 965", "12 s", "--:--"])("allows %j", (s) => { expect(S.isCleanString(s)).toBe(true); });
});

describe("v1 fixtures keep drawing", () => {
  const dir = new URL("./fixtures/", import.meta.url);
  const files = readdirSync(dir).filter(f => /^public-card-v1-.*\.json$/.test(f));

  it("has one per style", () => { expect(files.map(f => f.replace(/^public-card-v1-|\.json$/g, "")).sort()).toEqual(["number", "route", "week"]); });

  describe.each(files)("%s", (file) => {
    const json = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    it("validates unchanged", () => {
      const v = validatePublicCard(json);
      expect(v.ok && v.card).toEqual(json);
    });
    it.each(LOCALES)("draws in %s with no raw key and no overflow", (lng) => {
      const view: CardView = fromPublicCard(json, tFor(lng), lng);
      const canvas = createCanvas(360, 640);
      const texts: string[] = [];
      const target = canvas.getContext("2d");
      const ctx = new Proxy(target, {
        get(t, k) {
          if (k === "fillText") return (s: string, x: number, y: number) => { texts.push(s); t.fillText(s, x, y); };
          const v = Reflect.get(t, k);
          return typeof v === "function" ? v.bind(t) : v;
        },
        set: (t, k, v) => Reflect.set(t, k, v),
      }) as unknown as CanvasRenderingContext2D;
      drawCard(ctx, view);
      expect(texts.length).toBeGreaterThan(4);
      expect(texts.filter(s => /shareCard\.|common\.|bestEfforts\./.test(s))).toEqual([]);
    });
  });
});

describe("locale-taking helpers", () => {
  it("formats a date in the card's language whatever the visitor's", () => {
    expect(fmt.shtIn("2026-11-29", "fr")).toMatch(/^29 nov/);
    expect(fmt.shtIn("2026-11-29", "es")).toMatch(/^29 nov/);
    expect(fmt.shtIn("2026-03-02", "en")).toBe("2 Mar");
    expect(fmt.shtIn("2026-03-02", "fr")).not.toBe(fmt.shtIn("2026-03-02", "en"));
    expect(fmt.shtIn("", "fr")).toBe("");
  });
  it("names the days in the card's language, Monday first", () => {
    expect(dayNameIn(0, "en")).toBe("Mon");
    expect(dayNameIn(0, "fr")).toMatch(/^lun/);
    expect(dayNameIn(6, "es")).toMatch(/^dom/);
    expect(dayNameIn(7, "fr")).toBe(dayNameIn(0, "fr"));
  });
  it("draws a stored card in its own locale", () => {
    const c = card("route", { lng: "fr" });
    const view = fromPublicCard(c, tFor("fr"), "fr");
    expect(view.style === "route" && view.date).toBe(fmt.shtIn(addDays(monday, 1), "fr"));
  });
});

describe("the token, the label and the page head", () => {
  it("mints 22 url-safe chars from 16 bytes", () => {
    const t = S.mintCardToken(new Uint8Array(16).fill(255));
    expect(t).toMatch(S.SHARE_CARD_TOKEN_RE);
    expect(t).toHaveLength(22);
    expect(() => S.mintCardToken(new Uint8Array(15))).toThrow();
  });
  it("matches only case-sensitive 22-char tokens", () => {
    expect(S.SHARE_CARD_TOKEN_RE.test("AAAAAAAAAAAAAAAAAAAAAA")).toBe(true);
    for (const t of ["", "short", "A".repeat(23), "A".repeat(21) + "!", "A".repeat(21) + "/", "A".repeat(21) + "\n"]) expect(S.SHARE_CARD_TOKEN_RE.test(t)).toBe(false);
  });
  it("labels an edition like the app does", () => {
    for (const [name, date] of [["Behobia-San Sebastián", "2026-11-29"], ["Marathon", ""], ["", "2026-01-01"]] as const) {
      expect(S.editionLabel(name, date)).toBe(editionLabel({ name }, { date }));
    }
  });
  it("adds the title only from the caller, and only to a race header", () => {
    const week = card("week") as Extract<PublicCard, { style: "week" }>;
    const served = S.servedCard(week, "Behobia 2026") as typeof week;
    expect(served.model.header).toMatchObject({ title: "Behobia 2026", editionId: null });
    const untitled = S.servedCard(week, null) as typeof week;
    expect(untitled.model.header).toMatchObject({ editionId: null });
    expect("title" in untitled.model.header).toBe(false);
    expect(JSON.stringify(served)).not.toContain("behobia-2026-12-06");
    const route = card("route");
    expect(S.servedCard(route, "x")).toBe(route);
  });

  const index = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const template = index.replace("</head>", `${S.CARD_PAGE_SENTINEL}\n</head>`);
  const TOKEN = "Zx9_-AbCdEfGhIjKlMnOpQ";
  describe("cardPageHtml", () => {
    const count = (h: string, s: string) => h.split(s).length - 1;
    it("points og:image and twitter:image at the card's own png, once each", () => {
      const h = S.cardPageHtml(template, TOKEN);
      const url = `${S.SITE_ORIGIN}/c/${TOKEN}.png`;
      expect(count(h, `<meta property="og:image" content="${url}" />`)).toBe(1);
      expect(count(h, `<meta name="twitter:image" content="${url}" />`)).toBe(1);
      expect(h).not.toContain("og-image.png");
      expect(h).toContain('content="1080"');
      expect(h).toContain('content="1920"');
      expect(h.replace(new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), "")).not.toContain(TOKEN);
    });
    it("leaves the template alone for a malformed token", () => {
      for (const t of ["", "short", TOKEN + "x", TOKEN.slice(1) + '"', '"><script>alert(1)</script>']) expect(S.cardPageHtml(template, t)).toBe(template);
    });
    it("leaves a template without the sentinel alone (a deploy gap)", () => { expect(S.cardPageHtml(index, TOKEN)).toBe(index); });
    it("leaves a template whose image tags are not found exactly once alone", () => {
      const twice = template.replace("</head>", '<meta property="og:image" content="x" />\n</head>');
      expect(S.cardPageHtml(twice, TOKEN)).toBe(twice);
      const none = template.replace(/<meta name="twitter:image"[^>]*>/, "");
      expect(S.cardPageHtml(none, TOKEN)).toBe(none);
    });
  });
});

// --- PNG: header parsing against real and crafted bytes ------------------------------------------------------------
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer = Buffer.alloc(0)) => Buffer.concat([u32(data.length), Buffer.from(type), data, u32(crc32(Buffer.concat([Buffer.from(type), data])))]);
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ihdr = (o: { w?: number; h?: number; depth?: number; colour?: number; interlace?: number } = {}) =>
  chunk("IHDR", Buffer.concat([u32(o.w ?? 1080), u32(o.h ?? 1920), Buffer.from([o.depth ?? 8, o.colour ?? 6, 0, 0, o.interlace ?? 0])]));
// 1080 x 1920 RGBA, every scanline filter 0: ~8 MB raw, a few KB deflated.
const IDAT = chunk("IDAT", deflateSync(Buffer.alloc(1920 * (1 + 1080 * 4))));
const IDAT_RGB = chunk("IDAT", deflateSync(Buffer.alloc(1920 * (1 + 1080 * 3))));
const IEND = chunk("IEND");
const png = (...parts: Buffer[]) => new Uint8Array(Buffer.concat([SIG, ...parts]));
const GOOD = [ihdr(), IDAT, IEND];

describe("png chunk check", () => {
  const real = new Uint8Array(readFileSync(new URL("./fixtures/chromium-route-1080x1920.png", import.meta.url)));

  // Chrome's encoder (Skia) is also Android System WebView's, so its export is the Android fixture too.
  it("accepts a real Chromium export of drawCard at 1080 x 1920 (the Android WebView encoder too)", async () => {
    expect(real.length).toBeLessThan(512 * 1024);
    expect(await S.checkPng(real)).toEqual({ ok: true });
  });

  // SYNTHETIC: crafted from the chunks Apple's encoder is documented to emit. A real WKWebView export is still to be added.
  it("accepts a synthetic WKWebView-shaped export (sRGB, iDOT, pHYs)", async () => {
    const wk = png(ihdr(), chunk("sRGB", Buffer.from([0])), chunk("iDOT", Buffer.alloc(28)), chunk("pHYs", Buffer.from([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1])), IDAT, IEND);
    expect(await S.checkPng(wk)).toEqual({ ok: true });
  });

  it("accepts the other allowed ancillary chunks and a colour type 2 image", async () => {
    expect((await S.checkPng(png(ihdr({ colour: 2 }), chunk("gAMA", Buffer.alloc(4)), chunk("cHRM", Buffer.alloc(32)), chunk("iCCP", Buffer.alloc(8)), IDAT_RGB, IEND))).ok).toBe(true);
  });

  // The IDAT must inflate to exactly one image of filtered scanlines: text, HTML or a bomb in it is refused.
  const rows = (n: number, filter = 0) => { const b = Buffer.alloc(n * (1 + 1080 * 4)); for (let r = 0; r < n; r++) b[r * (1 + 1080 * 4)] = filter; return b; };
  const withPixels = (raw: Buffer) => png(ihdr(), chunk("IDAT", deflateSync(raw)), IEND);
  it("refuses an IDAT that carries text or HTML, however it is padded", async () => {
    const html = Buffer.from("<html><script>alert(1)</script></html>");
    expect(await S.checkPng(withPixels(html))).toEqual({ ok: false, reason: "pixels" });
    const padded = Buffer.alloc(1920 * (1 + 1080 * 4), " ");
    html.copy(padded);
    expect(await S.checkPng(withPixels(padded))).toEqual({ ok: false, reason: "pixels" });
  });
  it("refuses pixel data one byte short or long, a missing row, an invalid filter byte, and RGB data declared RGBA", async () => {
    const full = Buffer.alloc(1920 * (1 + 1080 * 4));
    for (const raw of [full.subarray(1), Buffer.concat([full, Buffer.from([0])]), rows(1919), Buffer.alloc(1920 * (1 + 1080 * 3))]) {
      expect((await S.checkPng(withPixels(raw))).ok).toBe(false);
    }
    expect((await S.checkPng(withPixels(rows(1920, 9)))).ok).toBe(false);
    expect((await S.checkPng(withPixels(rows(1920, 4)))).ok).toBe(true);
  });
  it("stops inflating a bomb at the declared size", async () => {
    const bomb = withPixels(Buffer.alloc(300 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(512 * 1024);
    const t0 = Date.now();
    expect(await S.checkPng(bomb)).toEqual({ ok: false, reason: "pixels" });
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  const refused: [string, Uint8Array, string][] = [
    ["wrong width", png(ihdr({ w: 1081 }), IDAT, IEND), "dimensions"],
    ["wrong height", png(ihdr({ h: 1080 }), IDAT, IEND), "dimensions"],
    ["16-bit", png(ihdr({ depth: 16 }), IDAT, IEND), "bitDepth"],
    ["palette colour", png(ihdr({ colour: 3 }), IDAT, IEND), "colourType"],
    ["greyscale", png(ihdr({ colour: 0 }), IDAT, IEND), "colourType"],
    ["interlaced", png(ihdr({ interlace: 1 }), IDAT, IEND), "interlace"],
    ["animated (acTL)", png(ihdr(), chunk("acTL", Buffer.alloc(8)), IDAT, IEND), "chunk:acTL"],
    ["animated (fcTL)", png(ihdr(), chunk("fcTL", Buffer.alloc(26)), IDAT, IEND), "chunk:fcTL"],
    ["animated (fdAT)", png(ihdr(), IDAT, chunk("fdAT", Buffer.alloc(8)), IEND), "chunk:fdAT"],
    ["a tEXt comment", png(ihdr(), chunk("tEXt", Buffer.from("a\0b")), IDAT, IEND), "chunk:tEXt"],
    ["a zTXt comment", png(ihdr(), chunk("zTXt", Buffer.from("a\0\0b")), IDAT, IEND), "chunk:zTXt"],
    ["an iTXt comment", png(ihdr(), chunk("iTXt", Buffer.from("a\0\0\0\0\0b")), IDAT, IEND), "chunk:iTXt"],
    ["an eXIf block", png(ihdr(), chunk("eXIf", Buffer.alloc(8)), IDAT, IEND), "chunk:eXIf"],
    ["a private chunk", png(ihdr(), chunk("prVt", Buffer.alloc(8)), IDAT, IEND), "chunk:prVt"],
    ["a palette", png(ihdr(), chunk("PLTE", Buffer.alloc(3)), IDAT, IEND), "chunk:PLTE"],
    ["a chunk after the pixels", png(ihdr(), IDAT, chunk("tIME", Buffer.alloc(7)), IEND), "chunk:tIME"],
    ["IDATs split by another chunk", png(ihdr(), IDAT, chunk("pHYs", Buffer.alloc(9)), IDAT, IEND), "idatOrder"],
    ["a second IHDR", png(ihdr(), ihdr(), IDAT, IEND), "chunk:IHDR"],
    ["no IDAT", png(ihdr(), IEND), "noIdat"],
    ["no IEND", png(ihdr(), IDAT), "noIend"],
    ["bytes after IEND", new Uint8Array([...png(...GOOD), 0x50, 0x4b]), "trailing"],
    ["a whole chunk after IEND", new Uint8Array([...png(...GOOD), ...chunk("tEXt", Buffer.from("x\0y"))]), "trailing"],
    ["an IHDR that is not first", png(chunk("sRGB", Buffer.from([0])), ihdr(), IDAT, IEND), "ihdr"],
    ["an IHDR of the wrong length", png(chunk("IHDR", Buffer.alloc(12)), IDAT, IEND), "ihdr"],
    ["a chunk longer than the file", new Uint8Array([...png(ihdr()), ...u32(0x7fffffff), ...Buffer.from("IDAT")]), "truncated"],
    ["a truncated file", real.slice(0, 5000), "truncated"],
    ["a bad signature", new Uint8Array([...png(...GOOD)].map((b, i) => (i === 1 ? 0x51 : b))), "signature"],
    ["not a png", new TextEncoder().encode("<html>" + " ".repeat(100) + "</html>"), "signature"],
    ["empty", new Uint8Array(0), "signature"],
    ["over 512 KB", new Uint8Array(512 * 1024 + 1), "size"],
  ];
  it.each(refused)("refuses %s", async (_name, bytes, reason) => {
    expect(await S.checkPng(bytes)).toEqual({ ok: false, reason });
  });

  it("refuses the real export once a comment or trailing byte is slipped in", async () => {
    const withText = new Uint8Array([...real.slice(0, 33), ...chunk("tEXt", Buffer.from("k\0v")), ...real.slice(33)]);
    expect((await S.checkPng(withText)).ok).toBe(false);
    expect((await S.checkPng(new Uint8Array([...real, 0]))).ok).toBe(false);
    const flipped = real.slice();
    flipped[19]! ^= 1;
    expect((await S.checkPng(flipped)).ok).toBe(false);
  });
});
