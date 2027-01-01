// The drawing vocabulary every share card shares: palette, type, small shapes and the footer.
// docs/share-card.md ("Code layout"). No roundRect/letterSpacing: see "Rendering" there.
import { SHARE_ADDRESS } from "../constants";

export const CARD_W = 360;
export const CARD_H = 640;
export type TFn = (key: string, vars?: Record<string, string | number>) => string;

export const INK = "#0b1220";
export const LIGHT = "#f8fafc";
export const MUTED = "#94a3b8";
export const SOFT = "#cbd5e1";
export const LINE = "#1e293b";
export const ACCENT = "#f97316";
export const ACCENT_SOFT = "#fdba74";
export const PAD = 26;

export const DISPLAY = "Archivo, Inter, sans-serif";
export const BODY = "Inter, Archivo, sans-serif";
export const font = (weight: number, size: number, family = BODY) => `${weight} ${size}px ${family}`;

export type Ctx = CanvasRenderingContext2D;
export type CardDraw = (ctx: Ctx, scale: number) => void;

// A design-space (360x640) drawing as a CardDraw at the given pixel scale.
export const scaled = (f: (ctx: Ctx) => void): CardDraw => (ctx, scale) => {
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  f(ctx);
  ctx.restore();
};

export function roundRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Shrinks to `min` before ellipsing, so a long locale still fits its column.
export function fitText(ctx: Ctx, text: string, maxW: number, weight: number, size: number, min: number, family = BODY): string {
  for (let s = size; s >= min; s--) {
    ctx.font = font(weight, s, family);
    if (ctx.measureText(text).width <= maxW) return text;
  }
  return ellipsize(ctx, text, maxW);
}

export function ellipsize(ctx: Ctx, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  // By code point: the runner's own words can end in an emoji, which a UTF-16 cut would halve.
  const chars = Array.from(text);
  while (chars.length > 1 && ctx.measureText(chars.join("") + "…").width > maxW) chars.pop();
  return chars.join("").trimEnd() + "…";
}

// Word-wraps to at most `maxLines`; whatever doesn't fit ellipses the last line.
export function wrapText(ctx: Ctx, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? cur + " " + w : w;
    if (ctx.measureText(next).width <= maxW) { cur = next; continue; }
    if (cur) lines.push(cur);
    cur = w;
    if (lines.length === maxLines) break;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  const used = lines.slice(0, maxLines);
  const rest = words.join(" ") !== used.join(" ");
  for (let i = 0; i < used.length - 1; i++) used[i] = ellipsize(ctx, used[i]!, maxW);
  if (used.length) {
    const last = used.length - 1;
    used[last] = rest ? ellipsize(ctx, used[last]! + "…", maxW).replace(/……$/, "…") : ellipsize(ctx, used[last]!, maxW);
  }
  return used;
}

// The address is drawn whole: it shrinks to fit and is never ellipsed. docs/share-link.md.
export const ADDRESS_Y = 622;
export function addressLine(ctx: Ctx, x: number, color: string, maxW = CARD_W - PAD - x) {
  let size = 11;
  for (; size > 6; size--) {
    ctx.font = font(600, size);
    if (ctx.measureText(SHARE_ADDRESS).width <= maxW) break;
  }
  text(ctx, SHARE_ADDRESS, x, ADDRESS_Y, ctx.font, color);
}

export function text(ctx: Ctx, s: string, x: number, y: number, f: string, color: string, align: CanvasTextAlign = "left") {
  ctx.font = f;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(s, x, y);
}

export function brandMark(ctx: Ctx, x: number, y: number, w: number, color: string) {
  const k = w / 220;
  const pts: [number, number][] = [[10, 80], [60, 80], [78, 44], [96, 96], [114, 60], [132, 80], [160, 80], [200, 28]];
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 16 * k;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * k, y + py * k) : ctx.moveTo(x + px * k, y + py * k)));
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x + 200 * k, y + 28 * k, 12 * k, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Brand mark, wordmark and the link line: the footer a card that owns its whole canvas ends on.
export function drawFooter(ctx: Ctx, opts: { color?: string; word?: string; address?: string } = {}) {
  const { color = ACCENT, word = LIGHT, address = MUTED } = opts;
  brandMark(ctx, PAD, 591, 29, color);
  text(ctx, "Running Coach", PAD + 37, 604, font(700, 13), word);
  addressLine(ctx, PAD + 37, address);
}
