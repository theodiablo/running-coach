// Year-in-review pages: one idea and one big figure each, on the 360x640 card space the story shows
// and exports. Pure draws, no roundRect/letterSpacing (iOS 15.4). docs/share-card.md.
import { fmt } from "../utils/format";
import type { BestRow, RaceRow, YearPage } from "../utils/yearReview";
import {
  ACCENT, ACCENT_SOFT, CARD_H, CARD_W, DISPLAY, INK, LIGHT, LINE, MUTED, PAD, SOFT,
  brandMark, drawFooter, fitText, font, roundRectPath, scaled, text, wrapText,
} from "./cardChrome";
import type { CardDraw, Ctx, TFn } from "./cardChrome";
import { drawLucide } from "./lucideCanvas";
import { drawStatsCard, statsModel } from "./statsCard";

export type YearCtx = { t: TFn; lang: string; year: number };

const MAX_W = CARD_W - 2 * PAD;
const CX = CARD_W / 2;
const TILE = "#111c33";
const TILE_LIT = "rgba(249,115,22,0.14)";
const BAR = "#334155";

const km = (lang: string, v: number) =>
  new Intl.NumberFormat(lang, { maximumFractionDigits: v >= 100 ? 0 : 1 }).format(v >= 100 ? Math.round(v) : Math.round(v * 10) / 10);
const whole = (lang: string, v: number) => new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(Math.round(v));
const monthName = (lang: string, i: number) => new Intl.DateTimeFormat(lang, { month: "long" }).format(new Date(2000, i, 15));
const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
const monthInitial = (lang: string, i: number) => new Intl.DateTimeFormat(lang, { month: "narrow" }).format(new Date(2000, i, 15));
const dayLong = (lang: string, date: string) => new Intl.DateTimeFormat(lang, { day: "numeric", month: "long" }).format(new Date(date + "T00:00:00"));
const count = (lang: string, v: number) => new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(v);
const hoursOf = (sec: number) => { const h = sec / 3600; return h >= 10 ? Math.floor(h) : Math.round(h * 10) / 10; };

function frame(ctx: Ctx, c: YearCtx, glow = false) {
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  if (glow) {
    const g = ctx.createRadialGradient(CARD_W, 0, 0, CARD_W, 0, 420);
    g.addColorStop(0, "rgba(249,115,22,0.22)");
    g.addColorStop(1, "rgba(249,115,22,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
  }
  text(ctx, fitText(ctx, c.t("shareCard.year.eyebrow", { year: c.year }), MAX_W, 700, 13, 10), PAD, 56, ctx.font, ACCENT_SOFT);
}

// The largest size (down to `min`) at which every string fits `maxW`.
function fitSize(ctx: Ctx, items: string[], maxW: number, weight: number, size: number, min: number, family = DISPLAY) {
  let s = size;
  for (; s > min; s--) {
    ctx.font = font(weight, s, family);
    if (items.every(i => ctx.measureText(i).width <= maxW)) break;
  }
  return s;
}

function drawOpener(ctx: Ctx, c: YearCtx) {
  frame(ctx, c, true);
  const year = String(c.year);
  const size = fitSize(ctx, [year], MAX_W, 900, 132, 60);
  text(ctx, year, PAD, 236, font(900, size, DISPLAY), ACCENT);
  ctx.font = font(700, 26);
  wrapText(ctx, c.t("shareCard.year.opener"), MAX_W - 20, 3).forEach((l, i) => text(ctx, l, PAD, 290 + i * 34, ctx.font, LIGHT));
  // The brand's pulse line, drawn large: the year as one running line.
  ctx.globalAlpha = 0.9;
  brandMark(ctx, PAD, 420, MAX_W, ACCENT);
  ctx.globalAlpha = 1;
  drawFooter(ctx);
}

type Row = { value: string; label: string; hero?: boolean };

function drawNumbers(ctx: Ctx, c: YearCtx, p: Extract<YearPage, { kind: "numbers" }>) {
  frame(ctx, c);
  const { t, lang } = c;
  const hours = hoursOf(p.timeSec);
  const rows: Row[] = [
    { value: km(lang, p.km), label: t("shareCard.stats.unit"), hero: true },
    { value: whole(lang, p.runs), label: t("shareCard.stats.runs", { count: p.runs }) },
    ...(hours > 0 ? [{ value: new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(hours), label: t("shareCard.stats.hours", { count: hours }) }] : []),
    ...(p.activeWeeks > 0 ? [{ value: whole(lang, p.activeWeeks), label: t("shareCard.stats.weeks", { count: p.activeWeeks }) }] : []),
    ...(p.elevation != null ? [{ value: `${whole(lang, p.elevation)} m`, label: t("shareCard.year.numbers.climbed") }] : []),
  ];
  const top = 92, bottom = 566;
  const heroH = 150;
  const rest = rows.length - 1;
  const rowH = rest ? Math.min(84, (bottom - top - heroH) / rest) : 0;
  const valSize = fitSize(ctx, rows.slice(1).map(r => r.value), MAX_W * 0.58, 900, 46, 26);
  let y = top;
  rows.forEach((r, i) => {
    const h = r.hero ? heroH : rowH;
    const size = r.hero ? fitSize(ctx, [r.value], MAX_W - 70, 900, 96, 44) : valSize;
    ctx.font = font(900, size, DISPLAY);
    const vw = ctx.measureText(r.value).width;
    const base = y + h * (r.hero ? 0.78 : 0.7);
    text(ctx, r.value, PAD, base, ctx.font, r.hero ? ACCENT : LIGHT);
    const labelSize = r.hero ? 30 : 18;
    const label = fitText(ctx, r.label, MAX_W - vw - 12, 800, labelSize, 11, DISPLAY);
    text(ctx, label, PAD + vw + 12, base, ctx.font, r.hero ? SOFT : MUTED);
    y += h;
    if (i < rows.length - 1) { ctx.fillStyle = LINE; ctx.fillRect(PAD, y - (r.hero ? 8 : 0), MAX_W, 1); }
  });
  drawFooter(ctx);
}

// The largest size (down to `min`) at which `s` wraps to at most `maxLines` whole lines, none ellipsed.
function fitLines(ctx: Ctx, s: string, maxW: number, maxLines: number, weight: number, size: number, min: number) {
  let lines: string[] = [];
  let sz = size;
  for (; sz >= min; sz--) {
    ctx.font = font(weight, sz, DISPLAY);
    lines = wrapText(ctx, s, maxW, maxLines);
    if (lines.join(" ") === s) break;
  }
  return { lines, size: Math.max(sz, min) };
}

const journeyName = (c: YearCtx, id: string) => c.t(`shareCard.year.places.${id}`);
const journeyClaim = (c: YearCtx, p: Extract<YearPage, { kind: "journey" }>) => {
  const vars = { from: journeyName(c, p.from), to: journeyName(c, p.to) };
  return p.times > 1 ? c.t("shareCard.year.journey.times", { ...vars, count: p.times }) : c.t("shareCard.year.journey.single", vars);
};
const journeyTime = (c: YearCtx, p: Extract<YearPage, { kind: "journey" }>) =>
  p.time ? c.t("shareCard.year.journey.time", { hours: whole(c.lang, p.time.hours), count: p.time.days }) : "";

function drawJourney(ctx: Ctx, c: YearCtx, p: Extract<YearPage, { kind: "journey" }>) {
  frame(ctx, c, true);
  const { t, lang } = c;
  text(ctx, fitText(ctx, t("shareCard.year.journey.lead"), MAX_W, 600, 17, 12), PAD, 104, ctx.font, MUTED);
  const figure = km(lang, p.km);
  const unit = t("shareCard.stats.unit");
  ctx.font = font(800, 28, DISPLAY);
  const uw = ctx.measureText(unit).width;
  const size = fitSize(ctx, [figure], MAX_W - uw - 12, 900, 80, 40);
  ctx.font = font(900, size, DISPLAY);
  const fw = ctx.measureText(figure).width;
  const base = 112 + size * 0.8;
  text(ctx, figure, PAD, base, ctx.font, ACCENT);
  text(ctx, unit, PAD + fw + 12, base, font(800, 28, DISPLAY), SOFT);

  // Two places joined by a dashed arc, a runner riding its crest.
  const x1 = PAD + 8, x2 = CARD_W - PAD - 8, y = 300, rise = 62;
  ctx.save();
  ctx.setLineDash([2, 8]);
  ctx.lineCap = "round";
  ctx.strokeStyle = ACCENT_SOFT;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.quadraticCurveTo(CX, y - 2 * rise, x2, y);
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x1, y, 7, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.strokeStyle = ACCENT_SOFT;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x2, y, 15, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(249,115,22,0.18)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x2, y, 8, 0, Math.PI * 2);
  ctx.fillStyle = ACCENT;
  ctx.fill();
  const gy = y - rise;
  ctx.beginPath();
  ctx.arc(CX, gy, 25, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(CX, gy, 22, 0, Math.PI * 2);
  ctx.fillStyle = TILE_LIT;
  ctx.fill();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 2;
  ctx.stroke();
  drawLucide(ctx, "Footprints", CX - 12, gy - 12, 24, ACCENT_SOFT, 1.9);

  // Both names share one size, each under its own end.
  const half = MAX_W / 2 - 10;
  const names = [journeyName(c, p.from), journeyName(c, p.to)];
  let ns = 18;
  for (; ns > 11; ns--) {
    ctx.font = font(800, ns, DISPLAY);
    if (names.every(n => wrapText(ctx, n, half, 2).join(" ") === n)) break;
  }
  ctx.font = font(800, ns, DISPLAY);
  names.forEach((n, i) => {
    const lines = wrapText(ctx, n, half, 2);
    lines.forEach((l, j) => text(ctx, l, i ? CARD_W - PAD : PAD, y + 34 + j * (ns + 3), ctx.font, i ? LIGHT : SOFT, i ? "right" : "left"));
  });

  text(ctx, fitText(ctx, t("shareCard.year.journey.like"), MAX_W, 600, 17, 12), PAD, 412, ctx.font, MUTED);
  const claim = journeyClaim(c, p);
  const time = journeyTime(c, p);
  let head = fitLines(ctx, claim, MAX_W, 2, 900, 40, 28);
  if (head.lines.join(" ") !== claim) head = fitLines(ctx, claim, MAX_W, 3, 900, time ? 24 : 30, 22);
  const lh = Math.round(head.size * 1.12);
  head.lines.forEach((l, i) => text(ctx, l, PAD, 412 + 8 + head.size * 0.9 + i * lh, font(900, head.size, DISPLAY), LIGHT));
  const after = 412 + 8 + head.size * 0.9 + (head.lines.length - 1) * lh;
  text(ctx, fitText(ctx, t("shareCard.year.journey.caption", { km: whole(lang, Math.floor(p.routeKm)) }), MAX_W, 600, 13, 10), PAD, after + 26, ctx.font, MUTED);

  if (time) {
    ctx.fillStyle = LINE;
    ctx.fillRect(PAD, 540, MAX_W, 1);
    text(ctx, fitText(ctx, time, MAX_W, 700, 15, 11), PAD, 566, ctx.font, ACCENT_SOFT);
  }
  drawFooter(ctx);
}

function drawMonths(ctx: Ctx, c: YearCtx, p: Extract<YearPage, { kind: "months" }>) {
  frame(ctx, c);
  const { t, lang } = c;
  text(ctx, fitText(ctx, t("shareCard.year.months.biggest"), MAX_W, 600, 16, 11), PAD, 112, ctx.font, MUTED);
  const name = capital(monthName(lang, p.biggest));
  const size = fitSize(ctx, [name], MAX_W, 900, 64, 30);
  text(ctx, name, PAD, 112 + size * 0.95 + 6, font(900, size, DISPLAY), LIGHT);
  const amount = `${km(lang, p.kmByMonth[p.biggest]!)} ${t("shareCard.year.months.unit")}`;
  text(ctx, fitText(ctx, amount, MAX_W, 800, 34, 18, DISPLAY), PAD, 112 + size * 0.95 + 52, ctx.font, ACCENT);

  // Twelve bars on a common baseline; the biggest in accent, the rest quiet.
  const base = 520, maxH = 220, gap = 6;
  const bw = (MAX_W - gap * 11) / 12;
  const max = Math.max(...p.kmByMonth);
  p.kmByMonth.forEach((v, i) => {
    const x = PAD + i * (bw + gap);
    const h = v > 0 ? Math.max(6, (v / max) * maxH) : 3;
    roundRectPath(ctx, x, base - h, bw, h, Math.min(5, bw / 2));
    ctx.fillStyle = i === p.biggest ? ACCENT : v > 0 ? BAR : LINE;
    ctx.fill();
    text(ctx, monthInitial(lang, i), x + bw / 2, base + 22, font(i === p.biggest ? 700 : 600, 12), i === p.biggest ? ACCENT_SOFT : MUTED, "center");
  });
  ctx.fillStyle = LINE;
  ctx.fillRect(PAD, base + 1, MAX_W, 1);
  drawFooter(ctx);
}

function drawLongest(ctx: Ctx, c: YearCtx, p: Extract<YearPage, { kind: "longest" }>) {
  frame(ctx, c, true);
  const { t, lang } = c;
  const cy = 190, r = 58;
  ctx.beginPath();
  ctx.arc(CX, cy, r + 14, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(249,115,22,0.07)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(CX, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = TILE_LIT;
  ctx.fill();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 3;
  ctx.stroke();
  drawLucide(ctx, "Footprints", CX - 28, cy - 28, 56, ACCENT_SOFT, 1.75);

  text(ctx, fitText(ctx, t("shareCard.year.longest.label"), MAX_W, 600, 17, 12), CX, 300, ctx.font, MUTED, "center");
  const figure = km(lang, p.km);
  const unit = t("shareCard.stats.unit");
  ctx.font = font(800, 30, DISPLAY);
  const uw = ctx.measureText(unit).width;
  const size = fitSize(ctx, [figure], MAX_W - uw - 12, 900, 120, 50);
  ctx.font = font(900, size, DISPLAY);
  const fw = ctx.measureText(figure).width;
  const left = CX - (fw + 12 + uw) / 2;
  const base = 300 + 28 + size * 0.8;
  text(ctx, figure, left, base, ctx.font, ACCENT);
  text(ctx, unit, left + fw + 12, base, font(800, 30, DISPLAY), SOFT);
  text(ctx, fitText(ctx, dayLong(lang, p.date), MAX_W, 700, 24, 14), CX, base + 50, ctx.font, LIGHT, "center");
  if (p.durationSec) text(ctx, fitText(ctx, t("shareCard.year.longest.in", { time: fmt.dur(p.durationSec) }), MAX_W, 600, 18, 12), CX, base + 82, ctx.font, SOFT, "center");
  drawFooter(ctx);
}

function drawBests(ctx: Ctx, c: YearCtx, p: Extract<YearPage, { kind: "bests" }>) {
  frame(ctx, c);
  const { t } = c;
  text(ctx, fitText(ctx, t("shareCard.year.bests.title"), MAX_W, 900, 34, 20, DISPLAY), PAD, 112, ctx.font, LIGHT);
  const n = p.rows.length;
  const h = Math.min(n <= 2 ? 118 : n === 3 ? 96 : 78, (560 - 150 - 10 * (n - 1)) / n);
  const times = p.rows.map((r: BestRow) => fmt.dur(r.sec));
  const tsize = fitSize(ctx, times, MAX_W * 0.5, 900, 34, 20);
  p.rows.forEach((r: BestRow, i) => {
    const y = 150 + i * (h + 10);
    roundRectPath(ctx, PAD, y, MAX_W, h, 16);
    ctx.fillStyle = TILE;
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = font(900, tsize, DISPLAY);
    const tw = ctx.measureText(times[i]!).width;
    text(ctx, times[i]!, PAD + MAX_W - 18, y + h / 2 + tsize * 0.35, ctx.font, ACCENT, "right");
    const inner = MAX_W - 36 - tw - 12;
    text(ctx, fitText(ctx, t(`bestEfforts.dist.${r.key}`), inner, 800, 20, 13, DISPLAY), PAD + 18, y + h / 2 - 2, ctx.font, LIGHT);
    const tag = t(r.kind === "pb" ? "shareCard.number.tagPb" : "shareCard.number.tagFirst");
    text(ctx, fitText(ctx, tag, inner, 600, 13, 10), PAD + 18, y + h / 2 + 18, ctx.font, ACCENT_SOFT);
  });
  drawFooter(ctx);
}

function drawBadges(ctx: Ctx, c: YearCtx, p: Extract<YearPage, { kind: "badges" }>) {
  frame(ctx, c);
  const { t } = c;
  const figure = String(p.count);
  ctx.font = font(900, 120, DISPLAY);
  text(ctx, figure, PAD, 190, ctx.font, ACCENT);
  text(ctx, fitText(ctx, t("shareCard.year.badges.caption", { count: p.count }), MAX_W, 800, 22, 13, DISPLAY), PAD, 226, ctx.font, LIGHT);

  const gap = 12;
  const cols = Math.min(3, p.badges.length);
  const tile = Math.min(112, (MAX_W - gap * (cols - 1)) / cols);
  const perRow = 3;
  const labelH = 34;
  const rows = Math.ceil(p.badges.length / perRow);
  const top = 270;
  p.badges.forEach((b, i) => {
    const row = Math.floor(i / perRow);
    const inRow = row === rows - 1 ? p.badges.length - row * perRow : perRow;
    const x = (CARD_W - (inRow * tile + (inRow - 1) * gap)) / 2 + (i % perRow) * (tile + gap);
    const y = top + row * (tile + labelH + 10);
    roundRectPath(ctx, x, y, tile, tile * 0.82, 22);
    ctx.fillStyle = TILE_LIT;
    ctx.fill();
    ctx.strokeStyle = "rgba(249,115,22,0.55)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const g = 40;
    drawLucide(ctx, b.Icon, x + (tile - g) / 2, y + (tile * 0.82 - g) / 2, g, ACCENT_SOFT, 1.8);
    ctx.font = font(600, 12);
    wrapText(ctx, b.label, tile, 2).forEach((l, j) => text(ctx, l, x + tile / 2, y + tile * 0.82 + 17 + j * 14, ctx.font, SOFT, "center"));
  });
  const more = p.count - p.badges.length;
  if (more > 0) text(ctx, t("shareCard.year.badges.more", { count: more }), CX, 548, font(700, 15), MUTED, "center");
  drawFooter(ctx);
}

function drawRaces(ctx: Ctx, c: YearCtx, p: Extract<YearPage, { kind: "races" }>) {
  frame(ctx, c, true);
  const { t } = c;
  const figure = String(p.count);
  text(ctx, figure, PAD, 190, font(900, 120, DISPLAY), ACCENT);
  text(ctx, fitText(ctx, t("shareCard.year.races.count", { count: p.count }), MAX_W, 800, 24, 14, DISPLAY), PAD, 228, ctx.font, LIGHT);

  const rowH = 76;
  p.races.forEach((r: RaceRow, i) => {
    const y = 270 + i * (rowH + 10);
    roundRectPath(ctx, PAD, y, MAX_W, rowH, 16);
    ctx.fillStyle = TILE;
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.stroke();
    drawLucide(ctx, "Flag", PAD + 16, y + rowH / 2 - 11, 22, ACCENT_SOFT, 1.9);
    const x = PAD + 54, inner = MAX_W - 54 - 16;
    ctx.font = font(800, 17, DISPLAY);
    const lines = wrapText(ctx, r.name, inner, 2);
    const block = lines.length * 21 + (r.timeSec ? 20 : 0);
    let by = y + (rowH - block) / 2 + 16;
    lines.forEach(l => { text(ctx, l, x, by, font(800, 17, DISPLAY), LIGHT); by += 21; });
    if (r.timeSec) text(ctx, fmt.dur(r.timeSec), x, by - 1, font(700, 14), ACCENT_SOFT);
  });
  const more = p.count - p.races.length;
  if (more > 0) text(ctx, t("shareCard.year.races.more", { count: more }), PAD, 270 + p.races.length * (rowH + 10) + 18, font(700, 15), MUTED);
  drawFooter(ctx);
}

export function drawYearPage(ctx: Ctx, page: YearPage, c: YearCtx) {
  switch (page.kind) {
    case "opener": return drawOpener(ctx, c);
    case "numbers": return drawNumbers(ctx, c, page);
    case "journey": return drawJourney(ctx, c, page);
    case "months": return drawMonths(ctx, c, page);
    case "longest": return drawLongest(ctx, c, page);
    case "bests": return drawBests(ctx, c, page);
    case "badges": return drawBadges(ctx, c, page);
    case "races": return drawRaces(ctx, c, page);
    case "summary": {
      const m = statsModel(page.totals, c.t, c.lang, c.t("shareCard.year.eyebrow", { year: c.year }));
      if (!m) return;
      drawStatsCard(ctx, m);
      // The stats card's own eyebrow, restyled to match the other pages.
      ctx.fillStyle = INK;
      ctx.fillRect(0, 40, CARD_W, 24);
      text(ctx, fitText(ctx, m.title, MAX_W, 700, 13, 10), PAD, 56, ctx.font, ACCENT_SOFT);
    }
  }
}

export const yearPageDraw = (page: YearPage, c: YearCtx): CardDraw => scaled(ctx => drawYearPage(ctx, page, c));

// What a screen reader gets for a page: the same facts the picture shows.
export function yearPageSummary(page: YearPage, c: YearCtx): string {
  const { t, lang, year } = c;
  const s = (key: string, vars: Record<string, string | number> = {}) => t(`shareCard.year.summary.${key}`, { year, ...vars });
  switch (page.kind) {
    case "opener": return s("opener");
    case "numbers": return s("numbers", { km: km(lang, page.km), runs: whole(lang, page.runs), hours: count(lang, hoursOf(page.timeSec)), weeks: whole(lang, page.activeWeeks) });
    case "journey": return [
      s("journey", { km: km(lang, page.km), journey: journeyClaim(c, page) }),
      journeyTime(c, page) && `${journeyTime(c, page)}.`,
    ].filter(Boolean).join(" ");
    case "months": return s("months", { month: monthName(lang, page.biggest), km: km(lang, page.kmByMonth[page.biggest]!) });
    case "longest": return s("longest", { km: km(lang, page.km), date: dayLong(lang, page.date) });
    case "bests": return s("bests", { list: page.rows.map(r => `${t(`bestEfforts.dist.${r.key}`)} ${fmt.dur(r.sec)}`).join(", ") });
    case "badges": return s("badges", { count: whole(lang, page.count), list: page.badges.map(b => b.label).join(", ") });
    case "races": return s("races", { list: page.races.map(r => r.name).join(", ") });
    case "summary": return s("total", { km: km(lang, page.totals.km) });
  }
}
