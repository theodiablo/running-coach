// Visual safety net: renders the main screens in headless Chromium. See package.json "ui:snapshots".
process.env.TZ = "UTC";
process.env.VITE_SUPABASE_URL = "https://snapshots.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "snapshot-anon-key";
for (const k of ["VITE_POSTHOG_KEY", "VITE_REVENUECAT_KEY_ANDROID", "VITE_REVENUECAT_KEY_IOS", "VITE_NATIVE_BUILD", "VITE_BASE"]) delete process.env[k];

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { buildContexts, log, newContext, setVerbose, settle, warn } from "./harness.mjs";
import { compareDirs } from "./compare.mjs";
import { groupStart, screens } from "./screens.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const id of [process.env.PLAYWRIGHT_PATH, "playwright", "/opt/node-tools/node_modules/playwright"].filter(Boolean)) {
    try { return require(id); } catch { /* try the next */ }
  }
  console.error("ui:snapshots needs Playwright: `npm i -D playwright && npx playwright install chromium`, or set PLAYWRIGHT_PATH.");
  process.exit(2);
})();

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith("--")) { console.error(`${name} needs a value`); process.exit(2); }
  return v;
};
const outDir = path.resolve(root, opt("--out") ?? "ui-snapshots/current");
const compareDir = opt("--compare") ? path.resolve(root, opt("--compare")) : null;
setVerbose(args.includes("--verbose"));
const only = opt("--only")?.split(",");

async function main() {
  // --out is wiped first, so refuse a folder that holds anything but screenshots.
  const stray = fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((f) => !f.endsWith(".png") && f !== "_diff") : [];
  if (stray.length) { console.error(`refusing to clear ${outDir}: it holds ${stray.slice(0, 3).join(", ")}`); process.exit(2); }
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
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
    const contexts = await buildContexts(vite), ctx = contexts.signedIn;

    // Warm Vite's dep optimizer so a mid-run "optimized dependencies changed" reload can't hit a screenshot.
    { const w = await newContext(browser, base, { signedIn: true, ctx }); await groupStart.signedIn({ page: w.page, base }); await settle(w.page); await w.page.waitForTimeout(1500); await w.context.close(); }

    for (const group of Object.keys(contexts)) {
      const list = screens.filter((s) => s.group === group && (!only || only.includes(s.name)));
      if (!list.length) continue;
      const { context, page } = await newContext(browser, base, { signedIn: group !== "signedOut", ctx: contexts[group] });
      if (groupStart[group]) { await groupStart[group]({ page, base }); await settle(page); }
      for (const s of list) {
        try {
          await s.run({ page, base, settle: () => settle(page) });
          if (s.tall) await page.setViewportSize({ width: 390, height: 2000 });
          await settle(page);
          await page.screenshot({ path: path.join(outDir, `${s.name}.png`), animations: "disabled", caret: "hide", fullPage: !!s.fullPage });
          log("ok  ", s.name);
        } catch (e) {
          warn(`skipped ${s.name}: ${e.message.split("\n")[0]}`);
          failed.push(s.name);
          await page.screenshot({ path: path.join(outDir, `_failed-${s.name}.png`) }).catch(() => {});
        }
        if (s.tall) await page.setViewportSize({ width: 390, height: 844 });
        await s.after?.({ page, settle: () => settle(page) }).catch(() => {});
      }
      await context.close();
    }

    if (compareDir) {
      const rows = await compareDirs(browser, compareDir, outDir, path.join(outDir, "_diff"));
      let bad = 0;
      for (const r of rows) {
        if (r.status !== "same") bad++;
        log(`${r.status.padEnd(8)} ${r.n}${r.changed != null ? `  ${r.changed} px` : ""}`);
      }
      log(bad ? `${bad} screen(s) differ (diffs in ${path.join(outDir, "_diff")})` : "all screens identical");
      process.exitCode = bad ? 1 : 0;
    }
  } finally {
    await browser?.close();
    await vite.close();
  }
  if (failed.length) warn(`${failed.length} screen(s) skipped: ${failed.join(", ")}`);
}

main().catch((e) => { console.error(e); process.exit(2); });
