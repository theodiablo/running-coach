// Store listing images: the real app's screens, framed with a headline, per store and per locale. See package.json "store:screenshots".
process.env.TZ = "UTC";
process.env.VITE_SUPABASE_URL = "https://snapshots.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "snapshot-anon-key";
// The map needs a key to mount; its tiles are drawn here unless STORE_REAL_TILES=1 (needs a real key and network).
const realTiles = process.env.STORE_REAL_TILES === "1";
if (!realTiles) process.env.VITE_MAPTILER_KEY = "store-screenshots";
for (const k of ["VITE_POSTHOG_KEY", "VITE_REVENUECAT_KEY_ANDROID", "VITE_REVENUECAT_KEY_IOS", "VITE_NATIVE_BUILD", "VITE_BASE"]) delete process.env[k];

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { buildContexts, newContext, settle } from "../ui-snapshots/harness.mjs";
import { CREATIVES, PLATFORMS, creativeHtml, featureHtml, screenshotHtml } from "./frame.mjs";
import { serveTiles } from "./map.mjs";
import { copy, scenes } from "./scenes.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const id of [process.env.PLAYWRIGHT_PATH, "playwright", "/opt/node-tools/node_modules/playwright"].filter(Boolean)) {
    try { return require(id); } catch { /* try the next */ }
  }
  console.error("store:screenshots needs Playwright: `npm i -D playwright && npx playwright install chromium`, or set PLAYWRIGHT_PATH.");
  process.exit(2);
})();

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const outDir = path.resolve(root, opt("--out") ?? "store-assets/screenshots");
const langs = (opt("--lang") || "en,fr,es").split(",").map((l) => l.trim()).filter(Boolean);
for (const l of langs) if (!fs.existsSync(path.join(root, `src/i18n/locales/${l}`))) { console.error(`Unknown language "${l}".`); process.exit(2); }
const only = opt("--only")?.split(",");
const rawDir = opt("--raw") && path.resolve(root, opt("--raw"));
const guide = args.includes("--guides");

// Looks a label up by its English text, so a scene reads like the screen it drives.
function translator(lang) {
  const flat = (o, pre = "", out = {}) => { for (const [k, v] of Object.entries(o)) typeof v === "string" ? out[pre + k] = v : flat(v, `${pre}${k}.`, out); return out; };
  const load = (l, ns) => flat(JSON.parse(fs.readFileSync(path.join(root, `src/i18n/locales/${l}/${ns}.json`), "utf8")));
  return (ns, english) => {
    const en = load("en", ns), key = Object.keys(en).find((k) => en[k] === english) ?? (english in en ? english : null);
    if (!key) throw new Error(`no "${english}" in ${ns}.json`);
    return load(lang, ns)[key];
  };
}

async function main() {
  const vite = await createServer({
    root, configFile: path.join(root, "vite.config.ts"), logLevel: "error", clearScreen: false,
    server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false, watch: null },
  });
  await vite.listen();
  const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
  const failed = [];
  let browser;
  try {
    browser = await chromium.launch();
    const accounts = await buildContexts(vite);
    // One strong 10 km in the log, so the race prediction lands near the goal rather than far off it.
    for (const a of Object.values(accounts)) {
      const run = a.blob.rc_runs?.find((r) => r.id === "snap-extra-1");
      if (run) Object.assign(run, { type: "TEMPO", km: 10, durationSec: 2960, hr: 166, hrMax: 181, effort: 7 });
    }
    const frame = await browser.newPage({ deviceScaleFactor: 1 });
    const render = async (html, w, h, file) => {
      await frame.setViewportSize({ width: w, height: h });
      await frame.setContent(html, { waitUntil: "load" });
      await frame.evaluate(() => document.fonts.ready);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await frame.screenshot({ path: file });
    };
    // Warm Vite's dep optimizer so a mid-run reload can't hit a capture.
    { const w = await newContext(browser, base, { signedIn: true, ctx: accounts.signedIn }); await w.page.goto(base); await settle(w.page); await w.page.waitForTimeout(1500); await w.context.close(); }

    for (const lang of langs) {
      const t = translator(lang), shots = {};
      let bg = "#0f172a";
      for (const group of [...new Set(scenes.map((s) => s.group))]) {
        const list = scenes.filter((s) => s.group === group && (!only || only.includes(s.name)));
        if (!list.length) continue;
        const account = accounts[group], ctx = { ...account, blob: { ...account.blob, rc_settings: { ...account.blob.rc_settings, language: lang } } };
        const { context, page } = await newContext(browser, base, { signedIn: true, ctx, lang, scale: 3 });
        // Leaflet fades a tile in against the clock, which the harness freezes.
        // A phone opens a share sheet where a desktop browser downloads, and the buttons say so.
        await page.addInitScript(() => { navigator.canShare = () => true; navigator.share = async () => {}; });
        await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.head.appendChild(Object.assign(document.createElement("style"), { textContent: ".leaflet-tile{opacity:1!important}" }))));
        const tiles = () => (realTiles ? page.route("https://api.maptiler.com/**", (route) => route.continue()) : serveTiles(page));
        // Drawn tiles are nobody's map data, so they carry no provider credit.
        if (!realTiles) await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.head.appendChild(Object.assign(document.createElement("style"), { textContent: ".leaflet-control-attribution{display:none}" }))));
        await tiles();
        for (const s of list) {
          const c = { page, base, t, lang, copy: copy[lang], settle: () => settle(page) };
          try {
            await s.run(c);
            await settle(page); await page.waitForTimeout(600);
            shots[s.name] = await page.screenshot({ animations: "disabled", caret: "hide" });
            bg = await page.evaluate(() => { for (let el = document.elementFromPoint(2, 2); el; el = el.parentElement) { const v = getComputedStyle(el).backgroundColor; if (!/, 0\)$|transparent/.test(v)) return v; } return "#0f172a"; });
            if (rawDir) { fs.mkdirSync(rawDir, { recursive: true }); fs.writeFileSync(path.join(rawDir, `${lang}-${s.name}.png`), shots[s.name]); }
            console.log("ok  ", lang, s.name);
          } catch (e) {
            console.warn(`WARN skipped ${lang} ${s.name}: ${e.message.split("\n")[0]}`);
            failed.push(`${lang}/${s.name}`);
            if (rawDir) await page.screenshot({ path: path.join(rawDir, `_failed-${lang}-${s.name}.png`) }).catch(() => {});
          }
          await s.after?.(c).catch(() => {});
          await page.unrouteAll({ behavior: "ignoreErrors" });
          await tiles();
        }
        await context.close();
      }
      for (const [platform, p] of Object.entries(PLATFORMS)) {
        for (const [i, s] of scenes.entries()) {
          if (!shots[s.name]) continue;
          const [eyebrow, headline] = copy[lang].captions[s.name];
          await render(screenshotHtml({ platform, eyebrow, headline, shot: shots[s.name], bg }), p.w, p.h, path.join(outDir, platform, lang, `${String(i + 1).padStart(2, "0")}-${s.name}.png`));
        }
      }
      const art = ["home", "coach", "plan", "run", "progress", "record", "races"].map((n) => shots[n]);
      if (art.every(Boolean)) {
        for (const [kind, c] of Object.entries(CREATIVES)) await render(creativeHtml({ kind, lines: copy[lang].feature, sub: copy[lang].featureSub, shots: art, bg, guide }), c.w, c.h, path.join(outDir, "ios", lang, `${kind}-${c.w}x${c.h}.png`));
      }
      if (shots.home && shots.coach) await render(featureHtml({ lines: copy[lang].feature, sub: copy[lang].featureSub, shots: [shots.home, shots.coach], bg }), 1024, 500, path.join(outDir, "android", lang, "feature-graphic.png"));
    }
  } finally {
    await browser?.close();
    await vite.close();
  }
  if (failed.length) { console.warn(`WARN ${failed.length} screen(s) skipped: ${failed.join(", ")}`); process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exit(2); });
