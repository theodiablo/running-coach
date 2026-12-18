// Badge share cards: one unlocked badge, and the whole collection. Pure models + Canvas 2D draws.
// No roundRect/letterSpacing (iOS 15.4). docs/share-card.md.
import type { Badge } from "../utils/badges";
import {
  ACCENT, ACCENT_SOFT, CARD_H, CARD_W, DISPLAY, INK, LIGHT, LINE, MUTED, PAD, SOFT,
  drawFooter, fitText, font, roundRectPath, text, wrapText,
} from "./cardChrome";
import type { Ctx, TFn } from "./cardChrome";
import { drawLucide } from "./lucideCanvas";

export type BadgeModel = { badge: Badge; unlocked: number; total: number };
export type BadgesModel = { badges: Badge[]; unlocked: number; total: number };

export const badgeModel = (badge: Badge, unlocked: number, total: number): BadgeModel => ({ badge, unlocked, total });
export const badgesModel = (badges: Badge[]): BadgesModel =>
  ({ badges, unlocked: badges.filter(b => b.unlocked).length, total: badges.length });

const MAX_W = CARD_W - 2 * PAD;
const CX = CARD_W / 2;
const DIM = "#475569";
const TILE_LIT = "rgba(249,115,22,0.14)";
const TILE_LOCKED = "#111c33";

function background(ctx: Ctx) {
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
}

export function drawBadgeCard(ctx: Ctx, m: BadgeModel, t: TFn) {
  background(ctx);
  // One size for both label lines: shrink until nothing is ellipsed.
  let size = 34;
  for (; size > 24; size--) {
    ctx.font = font(900, size, DISPLAY);
    if (wrapText(ctx, m.badge.label, MAX_W, 2).every(l => !l.endsWith("…"))) break;
  }
  ctx.font = font(900, size, DISPLAY);
  const lines = wrapText(ctx, m.badge.label, MAX_W, 2);
  ctx.font = font(500, 17);
  const desc = wrapText(ctx, m.badge.desc, MAX_W - 20, 3);
  // Longer copy lifts the ring so the block stays clear of the divider.
  const cy = Math.max(192, 222 - (lines.length - 1) * 14 - (desc.length - 1) * 10), r = 78;

  text(ctx, t("shareCard.badge.eyebrow"), CX, 80, font(700, 13), ACCENT_SOFT, "center");
  // The glyph in an accent ring, with a faint halo.
  ctx.beginPath();
  ctx.arc(CX, cy, r + 18, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(249,115,22,0.07)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(CX, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = TILE_LIT;
  ctx.fill();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 4;
  ctx.stroke();
  const g = 80;
  drawLucide(ctx, m.badge.Icon, CX - g / 2, cy - g / 2, g, ACCENT_SOFT, 1.75);

  let y = cy + 170;
  ctx.font = font(900, size, DISPLAY);
  lines.forEach((l, i) => text(ctx, l, CX, y + i * (size + 6), ctx.font, LIGHT, "center"));
  y += (lines.length - 1) * (size + 6) + 36;
  ctx.font = font(500, 17);
  desc.forEach((l, i) => text(ctx, l, CX, y + i * 25, ctx.font, SOFT, "center"));

  ctx.fillStyle = LINE;
  ctx.fillRect(PAD, 508, MAX_W, 1);
  const count = fitText(ctx, t("shareCard.badge.count", { unlocked: m.unlocked, total: m.total }), MAX_W, 700, 15, 11);
  text(ctx, count, CX, 546, ctx.font, MUTED, "center");
  drawFooter(ctx);
}

// 16 badges read as 4x4; anything else (21 with stretching) fills rows of 5, the last one short.
export function gridCols(total: number): number {
  return total % 4 === 0 ? 4 : 5;
}

export function drawBadgesCard(ctx: Ctx, m: BadgesModel, t: TFn) {
  background(ctx);
  text(ctx, t("shareCard.badges.eyebrow"), PAD, 56, font(600, 12), MUTED);

  const figure = String(m.unlocked);
  ctx.font = font(900, 104, DISPLAY);
  const fw = ctx.measureText(figure).width;
  text(ctx, figure, PAD, 158, ctx.font, ACCENT);
  const of = t("shareCard.badges.of", { total: m.total });
  text(ctx, fitText(ctx, of, MAX_W - fw - 10, 800, 38, 22, DISPLAY), PAD + fw + 10, 158, ctx.font, SOFT);
  text(ctx, fitText(ctx, t("shareCard.badges.caption"), MAX_W, 600, 18, 13), PAD, 190, ctx.font, LIGHT);

  const bar = m.total ? m.unlocked / m.total : 0;
  roundRectPath(ctx, PAD, 210, MAX_W, 6, 3);
  ctx.fillStyle = LINE;
  ctx.fill();
  if (bar > 0) {
    roundRectPath(ctx, PAD, 210, Math.max(6, MAX_W * bar), 6, 3);
    ctx.fillStyle = ACCENT;
    ctx.fill();
  }

  // The collection: lit when earned, dim when not, no labels for what is still ahead.
  const cols = gridCols(m.total);
  const gap = 12;
  const tile = Math.min(64, (MAX_W - gap * (cols - 1)) / cols);
  const rows = Math.ceil(m.total / cols);
  const top = 244 + Math.max(0, (326 - (rows * tile + (rows - 1) * gap)) / 2);
  m.badges.forEach((b, i) => {
    const row = Math.floor(i / cols);
    // A short last row is centred instead of hanging off the left edge.
    const inRow = row === rows - 1 ? m.total - row * cols : cols;
    const x = (CARD_W - (inRow * tile + (inRow - 1) * gap)) / 2 + (i % cols) * (tile + gap);
    const yy = top + row * (tile + gap);
    roundRectPath(ctx, x, yy, tile, tile, tile * 0.28);
    ctx.fillStyle = b.unlocked ? TILE_LIT : TILE_LOCKED;
    ctx.fill();
    ctx.strokeStyle = b.unlocked ? "rgba(249,115,22,0.55)" : LINE;
    ctx.lineWidth = 1;
    ctx.stroke();
    const gs = Math.round(tile * 0.5);
    drawLucide(ctx, b.Icon, x + (tile - gs) / 2, yy + (tile - gs) / 2, gs, b.unlocked ? ACCENT_SOFT : DIM, 1.9);
  });
  drawFooter(ctx);
}
