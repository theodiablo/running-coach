// A share card as a public page keeps it: parameters, never pixels, and nothing the PNG doesn't show.
// toPublicCard narrows a built CardView; fromPublicCard turns a stored card back into one. docs/share-link.md.
import { dayNameIn } from "../i18n";
import type { LangId } from "../i18n";
import { fmt } from "../utils/format";
import { mainRace } from "../utils/planPhase";
import { ROUTE_STROKE } from "./drawCard";
import type { CardView, TFn } from "./drawCard";
import type { CardInput, DayState, Line, NumberModel, RouteModel, WeekModel } from "./cardModel";
import { clipOutsideCircles } from "./routeShape";
import type { RouteShape, XY } from "./routeShape";
import * as sharedCard from "../../supabase/functions/_shared/shareCard.ts";

type Shared = {
  CARD_TYPES: string[];
  CARD_PHASES: string[];
  normalizeSource: (s: unknown) => string | null;
  validatePublicCard: (json: unknown) => { ok: true; card: PublicCard } | { ok: false; reason: string };
};
const shared = sharedCard as unknown as Shared;
export const { validatePublicCard } = shared;

export type PublicWeekModel = Omit<WeekModel, "header" | "days" | "runDay" | "stats"> & {
  // `title` is never stored: `c` fills it from the verified catalogue row of `editionId`.
  header: { kind: "race"; editionId: string | null; title?: string | null; daysToGo: number } | { kind: "block"; block: number };
  days: { state: DayState; isRunDay: boolean }[];
  runDay: { weekday: number };
};

export type PublicCard = { v: 1; locale: LangId; source: string | null; cheers: Line | null } & (
  | { style: "route"; model: RouteModel; date: string; footer: Line; showRoute: boolean; shape: { paths: XY[][] } | null }
  | { style: "number"; model: NumberModel; date: string }
  | { style: "week"; model: PublicWeekModel; runFigure: string; runLine: string });

const round1 = (n: number) => Math.round(n * 10) / 10;

// Paths clear of both circles by half a stroke, so no stroke or round cap reaches in; 0.1 card px.
function reclip(shape: RouteShape): { paths: XY[][] } | null {
  if (shape.masked && shape.maskRadiusPx == null) return null;
  const paths: XY[][] = [];
  // A race's whole course has no circles to clear.
  const clear = shape.masked ? clipOutsideCircles(shape.paths, [shape.start, shape.finish], shape.maskRadiusPx! + ROUTE_STROKE / 2) : shape.paths;
  for (const path of clear) {
    const pts: XY[] = [];
    for (const [x, y] of path) {
      const p: XY = [round1(x), round1(y)];
      const last = pts[pts.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
    }
    if (pts.length >= 2) paths.push(pts);
  }
  return paths.length ? { paths: withinBudget(paths) } : null;
}

// The server takes 64 paths and 48 KB: past that the shortest paths go, never the whole card.
export const MAX_PATHS = 64;
export const MAX_POINTS = 2800;
function withinBudget(paths: XY[][]): XY[][] {
  const len = (p: XY[]) => p.reduce((m, q, i) => (i ? m + Math.hypot(q[0] - p[i - 1]![0], q[1] - p[i - 1]![1]) : 0), 0);
  const keep = new Set<number>();
  let points = 0;
  for (const i of paths.map((_, i) => i).sort((a, b) => len(paths[b]!) - len(paths[a]!))) {
    if (keep.size >= MAX_PATHS || points + paths[i]!.length > MAX_POINTS) continue;
    keep.add(i);
    points += paths[i]!.length;
  }
  return paths.filter((_, i) => keep.has(i));
}

const known = (list: string[], key: string, prefix: string) => list.some(x => prefix + x === key);

function weekModel(m: WeekModel, input: CardInput): PublicWeekModel {
  const { header, days, runDay } = m;
  const at = days.findIndex(d => d.isRunDay);
  // A page read next week must not say "Today": the weekday is stored instead.
  const weekday = runDay.today ? (at >= 0 ? at : (new Date(input.run.date + "T12:00:00").getDay() + 6) % 7) : runDay.weekday;
  const editionId = header.kind === "race" && header.title ? mainRace(input.plan, input.settings)?.editionId ?? null : null;
  return {
    weekN: m.weekN, weekM: m.weekM, done: m.done, planned: m.planned, weekKm: m.weekKm,
    header: header.kind === "race" ? { kind: "race", editionId, daysToGo: header.daysToGo } : header,
    phase: m.phase && known(shared.CARD_PHASES, m.phase.key, "common.phases.") ? m.phase : null,
    days: days.map(d => ({ state: d.state, isRunDay: d.isRunDay })),
    runDay: { weekday },
    runType: known(shared.CARD_TYPES, m.runType.key, "common.types.") || m.runType.key === "shareCard.week.run" ? m.runType : { key: "common.types.OTHER" },
  };
}

export function toPublicCard(view: CardView, input: CardInput, locale: LangId): PublicCard {
  const head = { v: 1 as const, locale, source: shared.normalizeSource(view.source), cheers: view.cheers ?? null };
  if (view.style === "route") {
    const shape = view.showRoute && view.shape ? ("preclipped" in view.shape ? { paths: view.shape.paths } : reclip(view.shape)) : null;
    return { ...head, style: "route", model: view.model, date: input.run.date, footer: view.footer, showRoute: !!shape, shape };
  }
  if (view.style === "number") return { ...head, style: "number", model: view.model, date: input.run.date };
  return { ...head, style: "week", model: weekModel(view.model, input), runFigure: view.runFigure, runLine: view.runLine };
}

export function fromPublicCard(card: PublicCard, t: TFn, locale: LangId): CardView {
  const base = { source: card.source, cheers: card.cheers, t };
  if (card.style === "route") {
    return { ...base, style: "route", model: card.model, date: fmt.shtIn(card.date, locale), footer: card.footer,
      showRoute: card.showRoute, shape: card.shape ? { paths: card.shape.paths, preclipped: true } : null };
  }
  if (card.style === "number") return { ...base, style: "number", model: card.model, date: fmt.shtIn(card.date, locale) };
  const m = card.model;
  const model: WeekModel = {
    ...m,
    header: m.header.kind === "race" ? { kind: "race", title: m.header.title ?? null, daysToGo: m.header.daysToGo } : m.header,
    days: m.days.map(d => ({ ...d, date: "" })),
    runDay: { today: false, weekday: m.runDay.weekday },
    stats: [],
  };
  return { ...base, style: "week", model, dayLabels: Array.from({ length: 7 }, (_, i) => dayNameIn(i, locale)),
    runFigure: card.runFigure, runLine: card.runLine };
}
