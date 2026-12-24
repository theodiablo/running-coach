// Lays a captured screen out as a store image: eyebrow, headline, and the phone running off the bottom edge.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const font = (weight) => fs.readFileSync(path.join(root, `node_modules/@fontsource/archivo/files/archivo-latin-${weight}-normal.woff2`)).toString("base64");
const FONTS = [600, 800].map((w) => `@font-face{font-family:Archivo;font-weight:${w};src:url(data:font/woff2;base64,${font(w)}) format("woff2")}`).join("");
const MARK = `<svg viewBox="0 0 210 110" fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><polyline points="10,80 60,80 78,44 96,96 114,60 132,80 160,80 200,28"/><circle cx="200" cy="28" r="12" fill="currentColor" stroke="none"/></svg>`;
const ICON = fs.readFileSync(path.join(root, "public/favicon.svg"), "utf8");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const accent = (s) => esc(s).replace(/\*(.+?)\*/g, "<em>$1</em>");
const data = (png) => `data:image/png;base64,${png.toString("base64")}`;

// Play caps a phone screenshot at 2:1; the App Store's 6.9" slot is taller.
export const PLATFORMS = {
  android: { w: 1080, h: 1920, phone: 0.8, head: 78, island: false },
  ios: { w: 1320, h: 2868, phone: 0.8, head: 104, island: true },
};

const BASE = `${FONTS}*{box-sizing:border-box;margin:0}
body{font-family:Archivo,sans-serif;color:#fff;overflow:hidden;background:radial-gradient(ellipse 85% 34% at 50% 34%,rgba(249,115,22,.26),transparent 70%),linear-gradient(180deg,#0b1220 0%,#111c36 48%,#0b1220 100%)}
em{font-style:normal;color:#fb923c;display:inline-block}`;

const statusBar = (u, bg, island) => `<div style="height:${40 * u}px;background:${bg};display:flex;align-items:center;justify-content:space-between;padding:0 ${26 * u}px;font-weight:600;font-size:${15 * u}px;position:relative">
  <span>9:41</span>${island ? `<span style="position:absolute;left:50%;top:${8 * u}px;transform:translateX(-50%);width:${96 * u}px;height:${27 * u}px;border-radius:99px;background:#000"></span>` : ""}
  <svg width="${58 * u}" height="${14 * u}" viewBox="0 0 58 14" fill="#fff"><rect x="0" y="9" width="3" height="5" rx="1"/><rect x="5" y="6" width="3" height="8" rx="1"/><rect x="10" y="3" width="3" height="11" rx="1"/><rect x="15" y="0" width="3" height="14" rx="1"/><rect x="30" y="1.5" width="24" height="11" rx="3.5" fill="none" stroke="#fff" stroke-opacity=".5"/><rect x="32" y="3.5" width="17" height="7" rx="2"/><rect x="55.5" y="5" width="2" height="4" rx="1" fill-opacity=".5"/></svg>
</div>`;

const phone = (u, shot, bg, island) => `<div style="border:${5 * u}px solid #060a12;outline:${1 * u}px solid #3b4a66;border-radius:${50 * u}px;overflow:hidden;background:${bg};box-shadow:0 ${30 * u}px ${90 * u}px rgba(0,0,0,.6)">
  ${statusBar(u, bg, island)}<img src="${data(shot)}" style="display:block;width:${390 * u}px"></div>`;

export function screenshotHtml({ platform, eyebrow, headline, shot, bg }) {
  const p = PLATFORMS[platform], u = (p.w * p.phone) / 400;
  return `<!doctype html><meta charset="utf-8"><style>${BASE}
body{width:${p.w}px;height:${p.h}px;display:flex;flex-direction:column;align-items:center}
header{padding:${p.head * 1.15}px ${p.w * 0.07}px ${p.head * 0.62}px;text-align:center}
.eyebrow{display:inline-flex;align-items:center;gap:${p.head * 0.16}px;color:#fb923c;font-weight:800;font-size:${p.head * 0.37}px;letter-spacing:.14em;text-transform:uppercase}
.eyebrow svg{height:${p.head * 0.36}px}
h1{font-weight:800;font-size:${p.head}px;line-height:1.08;letter-spacing:-.015em;margin-top:${p.head * 0.3}px;text-wrap:balance}
</style><header><div class="eyebrow">${MARK}<span>${esc(eyebrow)}</span></div><h1>${accent(headline)}</h1></header>${phone(u, shot, bg, p.island)}`;
}

// Google Play's 1024x500 feature graphic.
export function featureHtml({ lines, sub, shots, bg }) {
  const tilt = (shot, x, y, deg) => `<div style="position:absolute;left:${x}px;top:${y}px;transform:rotate(${deg}deg);transform-origin:top left">${phone(0.62, shot, bg, false)}</div>`;
  return `<!doctype html><meta charset="utf-8"><style>${BASE}
body{width:1024px;height:500px;position:relative;background:radial-gradient(ellipse 50% 80% at 78% 50%,rgba(249,115,22,.3),transparent 70%),linear-gradient(120deg,#0b1220,#111c36)}
.txt{position:absolute;left:64px;top:0;bottom:0;width:500px;display:flex;flex-direction:column;justify-content:center}
.brand{display:flex;align-items:center;gap:14px;font-weight:800;font-size:26px}.brand svg{width:52px;height:52px}
h1{font-weight:800;font-size:50px;line-height:1.06;letter-spacing:-.015em;margin:26px 0 18px}
p{font-weight:600;font-size:19px;color:#b6c2d9}
</style><div class="txt"><div class="brand">${ICON}<span>Running Coach</span></div><h1>${esc(lines[0])}<br><em>${esc(lines[1])}</em></h1><p>${esc(sub)}</p></div>
${tilt(shots[1], 800, 96, 7)}${tilt(shots[0], 588, 48, -5)}`;
}
