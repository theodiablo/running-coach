import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import * as fc from "fast-check";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import i18next from "i18next";
import en from "../i18n/locales/en";
import fr from "../i18n/locales/fr";
import es from "../i18n/locales/es";
import { dayNameIn } from "../i18n";
import type { LangId } from "../i18n";
import { fmt, addDays } from "../utils/format";
import { buildOpenPlan } from "../utils/openPlan";
import { drawCard, drawRouteLine, drawRoutePaths, ROUTE_BOX, ROUTE_STROKE } from "./drawCard";
import type { CardView, TFn } from "./drawCard";
import { cardView } from "./cardView";
import type { CardToggles } from "./cardView";
import type { CardInput, CardStyle } from "./cardModel";
import { routeShape } from "./routeShape";
import { fromPublicCard, toPublicCard, validatePublicCard } from "./publicCard";
import type { PublicCard } from "./publicCard";
import type { Plan, PlanSession, Run, SettingsState } from "../types";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as sharedCard from "../../supabase/functions/_shared/shareCard.mjs";

const normalizeSource = (sharedCard as { normalizeSource: (s: unknown) => string | null }).normalizeSource;
const servedCard = (sharedCard as { servedCard: (c: PublicCard, title: string | null) => PublicCard }).servedCard;

const LOCALES: LangId[] = ["en", "fr", "es"];
const FONT_FILES: [string, string][] = [
  ["Archivo", "@fontsource/archivo/files/archivo-latin-800-normal.woff2"],
  ["Archivo", "@fontsource/archivo/files/archivo-latin-900-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-400-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-600-normal.woff2"],
  ["Inter", "@fontsource/inter/files/inter-latin-700-normal.woff2"],
];
const MONDAY = "2026-11-16";
const EDITION = "behobia-2026-12-06";
const LABEL = "Behobia-San Sebastián 2026";

beforeAll(() => {
  for (const [family, file] of FONT_FILES) GlobalFonts.registerFromPath(require.resolve(file), family);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(MONDAY + "T09:00:00"));
});
afterAll(() => { vi.useRealTimers(); });

function tFor(lng: string): TFn {
  const inst = i18next.createInstance();
  void inst.init({ lng, resources: { en: { translation: en }, fr: { translation: fr }, es: { translation: es } }, interpolation: { escapeValue: false } });
  return (key, vars) => inst.t(key, vars ?? {});
}

const settings = { raceDate: "2026-12-06", goalSec: "", distanceKm: "", raceElevation: 0, name: "", targetEditionId: EDITION } as unknown as SettingsState;

function racePlan(): Plan {
  const weeks = Array.from({ length: 4 }, (_, i) => {
    const start = addDays(MONDAY, (i - 1) * 7);
    const sessions: PlanSession[] = [
      { id: `w${i}e`, date: addDays(start, 1), type: "EASY", desc: "", km: 6, pace: 360, done: i < 1 },
      { id: `w${i}l`, date: addDays(start, 5), type: "LONG", desc: "", km: 12, pace: 380 },
    ];
    if (i === 3) sessions.push({ id: "race", date: addDays(start, 6), type: "RACE", desc: "", km: 21.1, pace: 300 });
    return { weekNumber: i + 1, startDate: start, phase: ["BASE", "BUILD", "PEAK", "TAPER"][i], sessions };
  });
  return { raceDate: weeks[3]!.sessions[2]!.date, weeks } as Plan;
}

const blockSettings = { ...settings, raceDate: "", targetEditionId: null, planStyle: "balanced", trainingLevel: "occasional", distanceKm: 10,
  planSessions: [{ dayOffset: 1, minutes: 30 }, { dayOffset: 3, minutes: 30 }, { dayOffset: 5, minutes: 60 }] } as unknown as SettingsState;
const blockPlan = () => buildOpenPlan(blockSettings, { kind: "block", target: "further", distanceKm: 5 }, { runs: [] });

// ---- generators, biased toward the edges the format rules guard -------------------------------------------------
const walkArb = fc.record({
  lat: fc.double({ min: -60, max: 60, noNaN: true }),
  lng: fc.double({ min: -179, max: 179, noNaN: true }),
  n: fc.integer({ min: 2, max: 500 }),
  stepM: fc.integer({ min: 5, max: 80 }),
  turn: fc.double({ min: -0.4, max: 0.4, noNaN: true }),
  heading: fc.double({ min: 0, max: 6.28, noNaN: true }),
  gap: fc.integer({ min: 0, max: 40 }),
  seed: fc.integer(),
}).map(({ lat, lng, n, stepM, turn, heading, gap, seed }) => {
  let h = heading, la = lat, lo = lng, r = seed >>> 0;
  const rnd = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
  const pts: ([number, number, number, null] | null)[] = [];
  for (let i = 0; i < n; i++) {
    h += turn + (rnd() - 0.5) * 0.3;
    la += (Math.cos(h) * stepM) / 111320;
    lo += (Math.sin(h) * stepM) / (111320 * Math.max(0.2, Math.cos((la * Math.PI) / 180)));
    pts.push(gap && i % gap === gap - 1 ? null : [la, lo, i * 3000, null]);
  }
  return pts;
});

type Efforts = Partial<Record<"1k" | "5k" | "10k" | "hm" | "fm", number>>;
const effortArb = fc.dictionary(fc.constantFrom("1k", "5k", "10k", "hm", "fm"), fc.integer({ min: 150, max: 20000 }), { maxKeys: 3 }) as fc.Arbitrary<Efforts>;
const runArb = fc.record({
  km: fc.oneof(fc.constant(0), fc.constantFrom(1, 5, 10, 21.0975, 42.195, 1999.9), fc.double({ min: 0.1, max: 120, noNaN: true })),
  durationSec: fc.oneof(fc.constant(0), fc.integer({ min: 30, max: 40 * 3600 }), fc.constantFrom(59, 60, 3599, 3600, 359999)),
  hr: fc.option(fc.integer({ min: 40, max: 230 }), { nil: undefined }),
  elevation: fc.option(fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 9999 }), fc.constant(0.4)), { nil: undefined }),
  cheers: fc.option(fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 499 }), fc.constantFrom(500, 501, 9999)), { nil: undefined }),
  activity: fc.option(fc.constantFrom("bike", "elliptical", "rower", "other", "swim", "evil.com"), { nil: undefined }),
  device: fc.option(fc.constantFrom("Garmin Forerunner 965", "Garmin", "Garmin Connect", "Garmin Forerunner 965 Solar Edition", "Garmin <b>x</b>", "Wahoo", "evil.COM", "Apple Watch Ultra 2", ""), { nil: undefined }),
  type: fc.constantFrom("EASY", "TEMPO", "INTERVALS", "LONG", "RACE", "WALK", "OTHER", "weird", ""),
  bestEfforts: effortArb,
  dayOffset: fc.integer({ min: 0, max: 6 }),
  todayOffset: fc.integer({ min: 0, max: 6 }),
  prior: effortArb,
});

const togglesArb = fc.record({ showRoute: fc.boolean(), showPace: fc.boolean(), showHr: fc.boolean(), showCheers: fc.boolean() });
const caseArb = fc.record({
  style: fc.constantFrom<CardStyle>("route", "number", "week"),
  run: runArb,
  trace: fc.option(walkArb, { nil: null }),
  toggles: togglesArb,
  lng: fc.constantFrom(...LOCALES),
  plan: fc.constantFrom("race", "block"),
});

type Case = typeof caseArb extends fc.Arbitrary<infer T> ? T : never;

function build(c: Case) {
  const planKind = c.plan === "block" ? blockPlan() : racePlan();
  const set = c.plan === "block" ? blockSettings : settings;
  const base = c.plan === "block" ? planKind.weeks[5]!.startDate! : MONDAY;
  const date = addDays(base, c.run.dayOffset);
  const today = c.style === "week" ? addDays(base, Math.max(c.run.dayOffset, c.run.todayOffset)) : date;
  const run = { id: "r1", date, ...c.run, hr: c.run.hr, bestEfforts: c.run.bestEfforts } as Run;
  const prior = { id: "p", date: "2026-03-01", type: "EASY", km: 10, durationSec: 3000, bestEfforts: c.run.prior } as Run;
  const indoor = !(Number(run.km) > 0);
  const masked = routeShape(indoor ? null : (c.trace as never), { box: ROUTE_BOX, mask: true, strokePx: ROUTE_STROKE });
  const input: CardInput = { run, runs: [prior], plan: planKind, settings: set, participations: [], today, hasRoute: !!masked,
    raceLabel: c.plan === "race" ? LABEL : null };
  const view = cardView(input, c.style, masked, indoor, c.toggles as CardToggles, tFor(c.lng));
  return { view, input, masked };
}

// What drawCard asked the canvas to do, in order, from a real canvas behind a recording proxy.
function ops(view: CardView) {
  const canvas = createCanvas(360, 640);
  const target = canvas.getContext("2d");
  const log: unknown[][] = [];
  const ctx = new Proxy(target, {
    get(t, k) {
      const v = Reflect.get(t, k);
      return typeof v === "function" ? (...a: unknown[]) => { log.push([String(k), ...a]); return (v as (...x: unknown[]) => unknown).apply(t, a); } : v;
    },
    set(t, k, v) { log.push(["=" + String(k), v]); return Reflect.set(t, k, v); },
  }) as unknown as CanvasRenderingContext2D;
  drawCard(ctx, view);
  return log;
}

// The route layer is the save..restore around the first clip: the one place the two views may differ.
function withoutRouteLayer(log: unknown[][]) {
  const clip = log.findIndex(o => o[0] === "clip");
  if (clip < 0) return { rest: log, layer: false };
  let s = clip;
  while (log[s]![0] !== "save") s--;
  let depth = 0, e = s;
  for (; e < log.length; e++) {
    if (log[e]![0] === "save") depth++;
    if (log[e]![0] === "restore" && --depth === 0) break;
  }
  return { rest: [...log.slice(0, s), ...log.slice(e + 1)], layer: true };
}

const RUNS = { numRuns: 40 };
const PLAIN_ROUTE: Case = { style: "route", trace: null, lng: "en", plan: "race", toggles: { showRoute: true, showPace: true, showHr: false, showCheers: false },
  run: { km: 10, durationSec: 3000, hr: undefined, elevation: undefined, cheers: undefined, activity: undefined, device: undefined, type: "EASY", bestEfforts: {}, dayOffset: 0, todayOffset: 0, prior: {} } };

describe("a card and its stored round trip", () => {
  it("every generated view validates, survives JSON, and draws the same ops (bar the route layer)", () => {
    fc.assert(fc.property(caseArb, (c) => {
      const { view, input } = build(c);
      const stored = toPublicCard(view, input, c.lng);
      const json = JSON.parse(JSON.stringify(stored));
      const checked = validatePublicCard(json);
      expect(checked.ok, checked.ok ? "" : checked.reason).toBe(true);
      expect(checked.ok && checked.card).toEqual(stored);

      // What `c` serves: the catalogue title back on a race header.
      const served = servedCard(json, c.plan === "race" ? LABEL : null);
      const page = fromPublicCard(served, tFor(c.lng), c.lng);

      // The builder's view in the runner's language, with the publish-time normalisations applied.
      const builder: CardView = { ...view, source: normalizeSource(view.source) };
      if (builder.style === "route" || builder.style === "number") builder.date = fmt.shtIn(input.run.date, c.lng);
      if (builder.style === "week") {
        builder.dayLabels = Array.from({ length: 7 }, (_, i) => dayNameIn(i, c.lng));
        const rd = builder.model.runDay;
        if (rd.today) builder.model = { ...builder.model, runDay: { today: false, weekday: (stored as Extract<PublicCard, { style: "week" }>).model.runDay.weekday } };
      }

      const a = withoutRouteLayer(ops(builder)), b = withoutRouteLayer(ops(page));
      expect(b.layer).toBe(a.layer && stored.style === "route" && !!stored.shape);
      expect(b.rest).toEqual(a.rest);
    }), RUNS);
  });

  it("a stored route is a subset of the builder's pixels", () => {
    let compared = 0;
    fc.assert(fc.property(caseArb, (c) => {
      const { view, input, masked } = build({ ...c, style: "route", toggles: { ...c.toggles, showRoute: true } });
      const stored = toPublicCard(view, input, c.lng);
      if (stored.style !== "route" || !stored.shape || !masked) return;
      const draw = (f: (ctx: CanvasRenderingContext2D) => void) => {
        const canvas = createCanvas(360, 640);
        const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
        f(ctx);
        return ctx.getImageData(0, 0, 360, 640).data;
      };
      const builder = draw(ctx => drawRouteLine(ctx, masked));
      const page = draw(ctx => drawRoutePaths(ctx, stored.shape!.paths));
      // Painted where the builder painted, give or take one pixel of antialiasing at an edge.
      const near = (x: number, y: number) => {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && xx < 360 && yy >= 0 && yy < 640 && builder[(yy * 360 + xx) * 4 + 3]! > 0) return true;
        }
        return false;
      };
      const strays: string[] = [];
      for (let i = 3; i < page.length; i += 4) {
        const x = ((i - 3) / 4) % 360, y = Math.floor((i - 3) / 4 / 360);
        if (page[i]! > 24 && !near(x, y)) strays.push(`${x},${y}:${page[i]}`);
      }
      expect(strays.slice(0, 5)).toEqual([]);
      compared++;
    }), { numRuns: 40 });
    expect(compared).toBeGreaterThan(5);
  });

  it("a stored route never paints inside either circle", () => {
    fc.assert(fc.property(caseArb, (c) => {
      const { view, input, masked } = build({ ...c, style: "route", toggles: { ...c.toggles, showRoute: true } });
      const stored = toPublicCard(view, input, c.lng);
      if (stored.style !== "route" || !stored.shape || !masked) return;
      const canvas = createCanvas(360, 640);
      const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
      drawRoutePaths(ctx, stored.shape.paths);
      const data = ctx.getImageData(0, 0, 360, 640).data;
      const r = masked.maskRadiusPx! - 1;
      for (const [cx, cy] of [masked.start, masked.finish]) {
        for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(639, Math.ceil(cy + r)); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(359, Math.ceil(cx + r)); x++) {
          if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r - 0.5) expect(data[(y * 360 + x) * 4 + 3], `${x},${y}`).toBeLessThanOrEqual(24);
        }
      }
    }), { numRuns: 25 });
  });

  // routeShape already widens its own clip, so a real trace never exercises the re-clip: aim lines at the circles.
  it("re-clips any path set a half stroke clear of the circles, however it was cut before", () => {
    const pt = fc.tuple(fc.double({ min: ROUTE_BOX.x, max: ROUTE_BOX.x + ROUTE_BOX.w, noNaN: true }), fc.double({ min: ROUTE_BOX.y, max: ROUTE_BOX.y + ROUTE_BOX.h, noNaN: true }));
    fc.assert(fc.property(fc.array(fc.array(pt, { minLength: 2, maxLength: 6 }), { minLength: 1, maxLength: 5 }), pt, pt, fc.integer({ min: 8, max: 60 }), (paths, start, finish, r) => {
      const { view, input } = build(PLAIN_ROUTE);
      const shape = { paths, start, finish, masked: true, maskRadiusPx: r, keptM: 1000, keptPoints: 10 };
      const stored = toPublicCard({ ...view, shape, showRoute: true } as CardView, input, "en");
      if (stored.style !== "route" || !stored.shape) return;
      const canvas = createCanvas(360, 640);
      const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
      drawRoutePaths(ctx, stored.shape.paths);
      const data = ctx.getImageData(0, 0, 360, 640).data;
      for (const [cx, cy] of [start, finish]) {
        for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(639, Math.ceil(cy + r)); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(359, Math.ceil(cx + r)); x++) {
          if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r - 1) expect(data[(y * 360 + x) * 4 + 3], `${x},${y}`).toBeLessThanOrEqual(24);
        }
      }
    }), { numRuns: 30 });
    // 30 rendered canvases: about 2 s alone, past the default 5 s on a loaded CI runner.
  }, 20_000);

  it("a stored card is the same bytes whatever the key order it arrives in", () => {
    fc.assert(fc.property(caseArb, (c) => {
      const { view, input } = build(c);
      const json = JSON.parse(JSON.stringify(toPublicCard(view, input, c.lng)));
      const reversed = JSON.parse(JSON.stringify(json, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
      const a = validatePublicCard(json), b = validatePublicCard(reversed);
      expect(a.ok && b.ok && JSON.stringify(a.card) === JSON.stringify(b.card)).toBe(true);
    }), { numRuns: 40 });
  });
});
