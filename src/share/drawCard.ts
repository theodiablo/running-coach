// Draws a share card onto a 2D canvas in a fixed 360×640 design space; the
// caller scales (×3 for the 1080×1920 export). No roundRect/letterSpacing:
// docs/share-card.md ("Rendering").
import type { Line, NumberModel, RouteModel, Stat, WeekModel } from "./cardModel";
import type { RouteShape, XY } from "./routeShape";
import {
  ACCENT, ACCENT_SOFT, CARD_H, CARD_W, DISPLAY, INK, LIGHT, LINE, MUTED, PAD, SOFT,
  addressLine, brandMark, ellipsize, fitText, font, roundRectPath, text, wrapText,
} from "./cardChrome";
import type { Ctx, TFn } from "./cardChrome";
export { CARD_H, CARD_W, ADDRESS_Y, fitText, roundRectPath, wrapText } from "./cardChrome";
export type { TFn } from "./cardChrome";

export const ROUTE_BOX = { x: 26, y: 64, w: 308, h: 300 };
export const ROUTE_STROKE = 14;

// A public card's route: paths already clipped clear of the circles, which are not kept.
export type PublicShape = { paths: XY[][]; preclipped: true };

// `source`: a vendor attribution the image must carry ("Garmin Forerunner 965"); docs/integrations-garmin.md.
export type CardView = { source?: string | null; cheers?: Line | null } & (
  | { style: "route"; model: RouteModel; shape: RouteShape | PublicShape | null; showRoute: boolean; date: string; footer: Line; t: TFn }
  | { style: "number"; model: NumberModel; date: string; t: TFn }
  | { style: "week"; model: WeekModel; dayLabels: string[]; runFigure: string; runLine: string; t: TFn });

const tr = (t: TFn, l: Line) => t(l.key, l.vars);

const BRAND = "Running Coach";

// A footer is never cut mid-word: when the attribution doesn't fit beside the device name it becomes the brand alone.
export function fitFooter(ctx: Ctx, full: string, maxW: number, weight: number, size: number, min: number): string {
  for (let s = size; s >= min; s--) {
    ctx.font = font(weight, s);
    if (ctx.measureText(full).width <= maxW) return full;
  }
  return fitText(ctx, BRAND, maxW, weight, size, min);
}

// A small pill under the headline; `fill` and `ink` follow the style's own palette.
function cheersPill(ctx: Ctx, t: TFn, line: Line | null | undefined, y: number, fill: string, ink: string) {
  if (!line) return;
  const label = tr(t, line);
  const f = font(700, 13);
  ctx.font = f;
  const w = Math.min(ctx.measureText(label).width + 24, CARD_W - 2 * PAD);
  roundRectPath(ctx, PAD, y, w, 28, 14);
  ctx.fillStyle = fill;
  ctx.fill();
  text(ctx, ellipsize(ctx, label, w - 24), PAD + 12, y + 19, f, ink);
}

// Right-aligned on the baseline; returns the width it took (0 without a source).
function sourceTag(ctx: Ctx, source: string | null | undefined, y: number, color: string): number {
  if (!source) return 0;
  const s = fitText(ctx, source, 150, 600, 11, 9);
  text(ctx, s, CARD_W - PAD, y, ctx.font, color, "right");
  return ctx.measureText(s).width + 12;
}

function checkMark(ctx: Ctx, cx: number, cy: number, size: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.45, cy);
  ctx.lineTo(cx - size * 0.1, cy + size * 0.35);
  ctx.lineTo(cx + size * 0.5, cy - size * 0.35);
  ctx.stroke();
  ctx.restore();
}

// A value with a smaller unit after it, shrunk as one unit to fit `maxW`.
function valueWithUnit(ctx: Ctx, stat: Stat, x: number, y: number, size: number, maxW: number, color: string, unitColor: string) {
  const unit = stat.unit ? " " + stat.unit : "";
  let s = size;
  for (; s > 12; s--) {
    ctx.font = font(800, s, DISPLAY);
    const w1 = ctx.measureText(stat.value).width;
    ctx.font = font(600, Math.round(s * 0.55));
    if (w1 + ctx.measureText(unit).width <= maxW) break;
  }
  text(ctx, stat.value, x, y, font(800, s, DISPLAY), color);
  ctx.font = font(800, s, DISPLAY);
  const w = ctx.measureText(stat.value).width;
  if (unit) text(ctx, unit, x + w, y, font(600, Math.round(s * 0.55)), unitColor);
}

function statsRow(ctx: Ctx, t: TFn, stats: Stat[], y: number, o: { size: number; label: string; value: string; unit: string; labelWeight: number }) {
  const colW = (CARD_W - 2 * PAD - 8 * (stats.length - 1)) / Math.max(stats.length, 1);
  stats.forEach((st, i) => {
    const x = PAD + i * (colW + 8);
    const label = fitText(ctx, tr(t, st.label), colW, o.labelWeight, 11, 9);
    text(ctx, label, x, y + 16, ctx.font, o.label);
    valueWithUnit(ctx, st, x, y + 16 + o.size + 4, o.size, colW, o.value, o.unit);
  });
}

// Box, then one exclusion clip per circle: a single evenodd path would paint
// where the circles overlap, and nothing at all when start and finish coincide.
export function clipOutsideMask(ctx: Ctx, box: { x: number; y: number; w: number; h: number }, centres: [number, number][], r: number) {
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  for (const [cx, cy] of centres) {
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.moveTo(cx + r, cy);
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip("evenodd");
  }
}

function strokePaths(ctx: Ctx, paths: XY[][]) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [width, color] of [[ROUTE_STROKE, LINE], [5, ACCENT]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    for (const path of paths) {
      ctx.beginPath();
      path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
  }
}

// Unmasked is a race's whole course (cardView); every other line is clipped clear of its circles.
export function drawRouteLine(ctx: Ctx, shape: RouteShape) {
  if (!shape.masked) return drawRoutePaths(ctx, shape.paths);
  if (shape.maskRadiusPx == null) return;
  ctx.save();
  clipOutsideMask(ctx, ROUTE_BOX, [shape.start, shape.finish], shape.maskRadiusPx);
  strokePaths(ctx, shape.paths);
  ctx.restore();
}

// The public page's twin: the paths were clipped when published, so only the box clips.
export function drawRoutePaths(ctx: Ctx, paths: XY[][]) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(ROUTE_BOX.x, ROUTE_BOX.y, ROUTE_BOX.w, ROUTE_BOX.h);
  ctx.clip();
  strokePaths(ctx, paths);
  ctx.restore();
}

function drawRouteCard(ctx: Ctx, v: Extract<CardView, { style: "route" }>) {
  const { t, model } = v;
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  brandMark(ctx, PAD, 30, 29, ACCENT);
  text(ctx, "Running Coach", PAD + 37, 43, font(700, 13), LIGHT);
  text(ctx, v.date, CARD_W - PAD, 43, font(400, 12), MUTED, "right");

  if (v.showRoute && v.shape) {
    if ("preclipped" in v.shape) drawRoutePaths(ctx, v.shape.paths);
    else drawRouteLine(ctx, v.shape);
  }
  else {
    const big = model.stats[0]!;
    ctx.font = font(900, 84, DISPLAY);
    const figure = fitText(ctx, big.value, ROUTE_BOX.w, 900, 84, 40, DISPLAY);
    text(ctx, figure, CARD_W / 2, ROUTE_BOX.y + ROUTE_BOX.h / 2 + 20, ctx.font, LIGHT, "center");
    if (big.unit) text(ctx, big.unit, CARD_W / 2, ROUTE_BOX.y + ROUTE_BOX.h / 2 + 56, font(600, 20), SOFT, "center");
  }

  ctx.font = font(800, 22, DISPLAY);
  wrapText(ctx, tr(t, model.headline), CARD_W - 2 * PAD, 2).forEach((l, i) => text(ctx, l, PAD, 398 + i * 26, ctx.font, LIGHT));

  ctx.fillStyle = LINE;
  ctx.fillRect(PAD, 452, CARD_W - 2 * PAD, 1);
  statsRow(ctx, t, model.stats, 456, { size: 26, label: MUTED, value: LIGHT, unit: SOFT, labelWeight: 600 });

  if (model.pill) {
    const label = t("shareCard.route.pill", { dist: t(model.pill.dist), time: model.pill.time });
    const f = font(700, 13);
    ctx.font = f;
    const w = Math.min(ctx.measureText(label).width + 24, CARD_W - 2 * PAD);
    roundRectPath(ctx, PAD, 522, w, 30, 15);
    ctx.fillStyle = "rgba(249,115,22,0.14)";
    ctx.fill();
    text(ctx, ellipsize(ctx, label, w - 24), PAD + 12, 542, f, ACCENT_SOFT);
  }
  cheersPill(ctx, t, v.cheers, model.pill ? 558 : 522, "rgba(249,115,22,0.14)", ACCENT_SOFT);
  const tag = sourceTag(ctx, v.source, 600, MUTED);
  text(ctx, fitFooter(ctx, tr(t, v.footer), CARD_W - 2 * PAD - tag, 400, 11, 9), PAD, 600, ctx.font, MUTED);
  addressLine(ctx, PAD, MUTED);
}

function drawNumberCard(ctx: Ctx, v: Extract<CardView, { style: "number" }>) {
  const { t, model } = v;
  ctx.fillStyle = ACCENT;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  if (model.tag) {
    const label = tr(t, model.tag);
    const f = font(700, 12);
    ctx.font = f;
    const w = Math.min(ctx.measureText(label).width + 22, 200);
    roundRectPath(ctx, PAD, 28, w, 26, 13);
    ctx.fillStyle = INK;
    ctx.fill();
    text(ctx, ellipsize(ctx, label, w - 22), PAD + 11, 45, f, ACCENT_SOFT);
  }
  text(ctx, v.date, CARD_W - PAD, 45, font(600, 12), INK, "right");

  const maxW = CARD_W - 2 * PAD;
  let y = 190;
  if (model.label) {
    text(ctx, fitText(ctx, tr(t, model.label), maxW, 900, 40, 24, DISPLAY), PAD, y, ctx.font, INK);
    y += 102;
  } else y += 60;
  const unit = model.unit ? " " + model.unit : "";
  let size = 112;
  for (; size > 48; size -= 2) {
    ctx.font = font(900, size, DISPLAY);
    const w = ctx.measureText(model.figure).width;
    ctx.font = font(900, Math.round(size * 0.36), DISPLAY);
    if (w + ctx.measureText(unit).width <= maxW) break;
  }
  text(ctx, model.figure, PAD, y, font(900, size, DISPLAY), INK);
  if (unit) {
    ctx.font = font(900, size, DISPLAY);
    const w = ctx.measureText(model.figure).width;
    text(ctx, unit, PAD + w, y, font(900, Math.round(size * 0.36), DISPLAY), INK);
  }
  if (model.context) {
    ctx.font = font(600, 17);
    wrapText(ctx, tr(t, model.context), 290, 2).forEach((l, i) => text(ctx, l, PAD, y + 40 + i * 23, ctx.font, INK));
  }

  ctx.fillStyle = INK;
  ctx.fillRect(PAD, 508, CARD_W - 2 * PAD, 2);
  statsRow(ctx, t, model.stats, 512, { size: 22, label: INK, value: INK, unit: INK, labelWeight: 700 });
  cheersPill(ctx, t, v.cheers, 420, INK, ACCENT_SOFT);
  brandMark(ctx, PAD, 590, 33, INK);
  text(ctx, "Running Coach", PAD + 41, 604, font(700, 14), INK);
  sourceTag(ctx, v.source, 604, INK);
  addressLine(ctx, PAD + 41, "rgba(11,18,32,0.8)");
}

function drawWeekCard(ctx: Ctx, v: Extract<CardView, { style: "week" }>) {
  const { t, model } = v;
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const maxW = CARD_W - 2 * PAD;
  let y = 46;
  const h = model.header;
  text(ctx, t(h.kind === "race" ? "shareCard.week.trainingFor" : "shareCard.week.training"), PAD, y, font(600, 12), MUTED);
  ctx.font = font(900, 30, DISPLAY);
  const title = h.kind === "race" ? (h.title || t("shareCard.week.myRace")) : t("shareCard.week.block", { block: h.block });
  const titleLines = wrapText(ctx, title, maxW, 2);
  titleLines.forEach((l, i) => text(ctx, l, PAD, y + 32 + i * 32, ctx.font, LIGHT));
  y += 32 + (titleLines.length - 1) * 32;
  if (h.kind === "race") {
    text(ctx, h.daysToGo === 0 ? t("shareCard.week.raceDay") : t("shareCard.week.daysToGo", { count: h.daysToGo }), PAD, y + 24, font(600, 15), ACCENT_SOFT);
    y += 24;
  }

  y += 30;
  const weekLabel = t("shareCard.week.weekOf", { n: model.weekN, m: model.weekM });
  text(ctx, weekLabel, PAD, y, font(600, 12), SOFT);
  if (model.phase) text(ctx, fitText(ctx, tr(t, model.phase), maxW / 2, 600, 12, 10), CARD_W - PAD, y, ctx.font, SOFT, "right");
  y += 10;
  const segs = Math.max(1, model.weekM);
  const gap = segs > 16 ? 2 : 4;
  const segW = (maxW - gap * (segs - 1)) / segs;
  for (let i = 0; i < segs; i++) {
    roundRectPath(ctx, PAD + i * (segW + gap), y, segW, 6, 3);
    ctx.fillStyle = i < model.weekN ? ACCENT : LINE;
    ctx.fill();
  }

  y += 24;
  const cardH = 118;
  roundRectPath(ctx, PAD, y, maxW, cardH, 18);
  ctx.fillStyle = "#111c33";
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.stroke();
  text(ctx, t("shareCard.week.thisWeek"), PAD + 16, y + 26, font(600, 12), MUTED);
  const colW = (maxW - 32) / 7;
  model.days.forEach((d, i) => {
    const cx = PAD + 16 + colW * i + colW / 2;
    text(ctx, fitText(ctx, v.dayLabels[i] ?? "", colW, 600, 11, 8), cx, y + 50, ctx.font, MUTED, "center");
    const cy = y + 72;
    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    if (d.isRunDay) {
      ctx.fillStyle = ACCENT;
      ctx.fill();
      if (d.state === "done") checkMark(ctx, cx, cy, 10, INK);
    } else if (d.state === "done") {
      ctx.fillStyle = "rgba(249,115,22,0.18)";
      ctx.fill();
      checkMark(ctx, cx, cy, 10, ACCENT_SOFT);
    } else {
      // Still open is a neutral ring, never a miss: the anti-streak stance.
      ctx.lineWidth = 2;
      ctx.strokeStyle = d.state === "open" ? "#475569" : LINE;
      ctx.stroke();
    }
  });
  const summary = t("shareCard.week.summary", { done: model.done, planned: model.planned, km: model.weekKm });
  text(ctx, fitText(ctx, summary, maxW - 32, 400, 13, 10), PAD + 16, y + cardH - 12, ctx.font, SOFT);

  y += cardH + 34;
  const dayName = model.runDay.today ? t("shareCard.week.today") : v.dayLabels[model.runDay.weekday] ?? "";
  text(ctx, fitText(ctx, t("shareCard.week.runRow", { day: dayName, type: tr(t, model.runType) }), maxW, 600, 12, 10), PAD, y, ctx.font, MUTED);
  text(ctx, fitText(ctx, v.runFigure, maxW, 900, 52, 28, DISPLAY), PAD, y + 54, ctx.font, LIGHT);
  text(ctx, fitText(ctx, v.runLine, maxW, 600, 15, 11), PAD, y + 82, ctx.font, SOFT);

  cheersPill(ctx, t, v.cheers, 548, "rgba(249,115,22,0.14)", ACCENT_SOFT);
  brandMark(ctx, PAD, 591, 29, ACCENT);
  const tag = sourceTag(ctx, v.source, 604, SOFT);
  text(ctx, fitFooter(ctx, t("shareCard.week.footer"), maxW - 40 - tag, 400, 12, 9), PAD + 37, 604, ctx.font, SOFT);
  addressLine(ctx, PAD + 37, MUTED);
}

export function drawCard(ctx: Ctx, view: CardView, scale = 1) {
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (view.style === "route") drawRouteCard(ctx, view);
  else if (view.style === "number") drawNumberCard(ctx, view);
  else drawWeekCard(ctx, view);
  ctx.restore();
}
