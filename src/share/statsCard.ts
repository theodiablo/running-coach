// Stats share card: one hero distance and up to four supporting figures. Pure model + Canvas 2D draw.
// No roundRect/letterSpacing (iOS 15.4). docs/share-card.md.
import type { PeriodTotals } from "../utils/yearStats";
import {
  ACCENT, ACCENT_SOFT, CARD_H, CARD_W, DISPLAY, INK, LIGHT, LINE, MUTED, PAD, SOFT,
  drawFooter, fitText, font, roundRectPath, text, wrapText,
} from "./cardChrome";
import type { Ctx, TFn } from "./cardChrome";

export type StatsFigure = { id: "climb" | "hours" | "runs" | "weeks" | "longest"; value: string; label: string };
export type StatsModel = { title: string; hero: string; unit: string; figures: StatsFigure[] };

export const MAX_FIGURES = 4;
const MAX_W = CARD_W - 2 * PAD;
const TILE = "#111c33";

// Whole numbers from 100 up, one decimal below: 3.2 km reads as 3.2, 1,234 km as 1,234.
const km = (nf: Intl.NumberFormat, v: number) => (v >= 100 ? nf.format(Math.round(v)) : nf.format(Math.round(v * 10) / 10));

// A plain count in the runner's locale grouping; `lang` only picks the separators.
export function statsModel(totals: PeriodTotals, t: TFn, lang: string, title: string): StatsModel | null {
  if (!(totals.km > 0)) return null;
  const nf = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
  const whole = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 });
  const hours = totals.timeSec / 3600;
  const hoursShown = hours >= 10 ? Math.floor(hours) : Math.round(hours * 10) / 10;
  const all: (StatsFigure | false)[] = [
    totals.elevation != null && { id: "climb", value: `${whole.format(Math.round(totals.elevation))} m`, label: t("shareCard.stats.climb") },
    hoursShown > 0 && { id: "hours", value: nf.format(hoursShown), label: t("shareCard.stats.hours", { count: hoursShown }) },
    totals.runs > 0 && { id: "runs", value: whole.format(totals.runs), label: t("shareCard.stats.runs", { count: totals.runs }) },
    totals.activeWeeks > 0 && { id: "weeks", value: whole.format(totals.activeWeeks), label: t("shareCard.stats.weeks", { count: totals.activeWeeks }) },
    totals.longest != null && { id: "longest", value: `${km(nf, totals.longest.km)} km`, label: t("shareCard.stats.longest") },
  ];
  const figures = all.filter((f): f is StatsFigure => !!f).slice(0, MAX_FIGURES);
  return { title, hero: km(nf, totals.km), unit: t("shareCard.stats.unit"), figures };
}

export const statsSummary = (m: StatsModel, t: TFn) =>
  t("shareCard.stats.summary", { title: m.title, km: `${m.hero} ${m.unit}`, details: m.figures.map(f => `${f.value} ${f.label}`).join(", ") });

// Where the grid lives: below the hero, above the footer.
const GRID_TOP = 292;
const GRID_BOTTOM = 548;
const GAP = 12;

export function drawStatsCard(ctx: Ctx, m: StatsModel) {
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  text(ctx, fitText(ctx, m.title, MAX_W, 600, 12, 10), PAD, 56, ctx.font, MUTED);

  // The hero shrinks until number and unit share a line, so 12,345 km still fits.
  const unitSize = 34;
  ctx.font = font(800, unitSize, DISPLAY);
  const uw = ctx.measureText(m.unit).width;
  let size = 124;
  for (; size > 48; size -= 2) {
    ctx.font = font(900, size, DISPLAY);
    if (ctx.measureText(m.hero).width + 12 + uw <= MAX_W) break;
  }
  ctx.font = font(900, size, DISPLAY);
  const hw = ctx.measureText(m.hero).width;
  const base = 164 + size * 0.35;
  text(ctx, m.hero, PAD, base, ctx.font, ACCENT);
  text(ctx, m.unit, PAD + hw + 12, base, font(800, unitSize, DISPLAY), SOFT);

  ctx.fillStyle = LINE;
  ctx.fillRect(PAD, GRID_TOP - 34, MAX_W, 1);

  const n = m.figures.length;
  const rows = Math.ceil(n / 2);
  const area = GRID_BOTTOM - GRID_TOP;
  const h = Math.min(rows === 1 ? 132 : 118, (area - GAP * (rows - 1)) / rows);
  const top = GRID_TOP;
  const half = (MAX_W - GAP) / 2;
  // One value size for every tile, so the grid reads as a set: the largest the narrowest tile allows.
  const valueSize = (() => {
    let size = 40;
    for (const [i, f] of m.figures.entries()) {
      const lone = i === n - 1 && n % 2 === 1;
      const inner = (lone ? MAX_W : half) - 32;
      for (; size > 20; size--) {
        ctx.font = font(900, size, DISPLAY);
        if (ctx.measureText(f.value).width <= inner) break;
      }
    }
    return size;
  })();
  m.figures.forEach((f, i) => {
    const row = Math.floor(i / 2);
    // A lone last figure takes the whole row instead of leaving a hole beside it.
    const lone = i === n - 1 && n % 2 === 1;
    const w = lone ? MAX_W : half;
    const x = PAD + (lone ? 0 : (i % 2) * (half + GAP));
    const y = top + row * (h + GAP);
    roundRectPath(ctx, x, y, w, h, 18);
    ctx.fillStyle = TILE;
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.stroke();
    const inner = w - 32;
    const valueFont = font(900, valueSize, DISPLAY);
    // A long label wraps to a second line instead of shrinking to nothing.
    ctx.font = font(600, 14);
    const label = wrapText(ctx, f.label, inner, 2);
    // Value and label read as one block, centred in the tile.
    const valueY = y + h / 2 - ((label.length - 1) * 18) / 2 + 6;
    text(ctx, f.value, x + 16, valueY, valueFont, LIGHT);
    label.forEach((l, j) => text(ctx, l, x + 16, valueY + 26 + j * 18, font(600, 14), f.id === "climb" ? ACCENT_SOFT : MUTED));
  });
  drawFooter(ctx);
}
