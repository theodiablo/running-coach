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
import { CATALOGUE, FIXED_ISO, USER_ID, buildAppState, buildRoute, fakeSession, homeStates, withRaces } from "./fixtures.mjs";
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
const verbose = args.includes("--verbose");
const only = opt("--only")?.split(",");

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const log = (...a) => console.log(...a);
const warn = (...a) => console.warn("WARN", ...a);

const json = (route, body, status = 200, headers = {}) =>
  route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: JSON.stringify(body) });

function supabaseHandler(ctx) {
  let row = { data: ctx.blob, updated_at: "2026-10-14T09:00:00+00:00" };
  return async (route) => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname, m = req.method();
    if (m === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (verbose) log("  supabase", m, p + url.search.slice(0, 80));
    if (p === "/auth/v1/user") return json(route, ctx.user);
    if (p.startsWith("/auth/v1/")) return json(route, { access_token: ctx.session.access_token, refresh_token: ctx.session.refresh_token, token_type: "bearer", expires_in: 31536000, expires_at: ctx.session.expires_at, user: ctx.user });
    if (p === "/rest/v1/app_state") {
      // A save must echo the row back: zero rows means "another device wrote first" and remounts the app.
      if (m !== "GET") {
        const seen = url.searchParams.get("updated_at");
        if (seen && seen !== `eq.${row.updated_at}`) return json(route, []);
        row = { ...row, ...req.postDataJSON() };
        return json(route, [{ updated_at: row.updated_at }]);
      }
      return json(route, req.headers().accept?.includes("pgrst.object") ? row : [row]);
    }
    if (p === "/rest/v1/profiles") {
      const row = { id: USER_ID, premium_until: ctx.racing ? "2030-01-01T00:00:00Z" : null, premium_since: null, public_name: null };
      return json(route, req.headers().accept?.includes("pgrst.object") ? row : [row]);
    }
    if (p === "/rest/v1/run_routes" && m === "GET" && url.searchParams.has("id")) return json(route, req.headers().accept?.includes("pgrst.object") ? buildRoute() : [buildRoute()]);
    if (ctx.racing) {
      if (p === "/rest/v1/races") return json(route, CATALOGUE);
      if (p === "/rest/v1/race_editions") return json(route, CATALOGUE.flatMap((r) => r.editions));
      if (p.endsWith("/rpc/search_races")) {
        const none = req.postDataJSON().p_query === "nothing";
        return json(route, none ? { races: [], next: null, total: 0 } : { races: CATALOGUE, next: { key: 1, slug: "z" }, total: 48 });
      }
      if (p.endsWith("/rpc/race_countries")) return json(route, ["FR", "GB", "ES", "DE", "IT", "CH", "BE", "PT", "NL", "US"].map((country, i) => ({ country, races: 90 - i * 8 })));
      if (p.endsWith("/rpc/race_field")) return json(route, { open: true, joined: true, count: 9, named: [{ name: "Sam", goalSec: 6500 }] });
    }
    if (p.startsWith("/rest/v1/rpc/")) return json(route, p.endsWith("race_field") ? { joined: 0 } : []);
    if (p.startsWith("/rest/v1/")) return req.headers().accept?.includes("pgrst.object") ? json(route, { code: "PGRST116", message: "no rows", details: "", hint: "" }, 406) : json(route, [], 200, { "content-range": "*/0" });
    if (p.startsWith("/functions/v1/")) return json(route, {});
    return json(route, {});
  };
}

async function newContext(browser, base, { signedIn, ctx }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC",
    reducedMotion: "reduce", colorScheme: "dark", serviceWorkers: "block", acceptDownloads: false,
  });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin === base) return route.fallback();
    if (u.origin === SUPABASE_URL) return route.fallback();
    if (u.protocol === "data:" || u.protocol === "blob:") return route.fallback();
    if (verbose) log("  blocked", u.origin);
    return route.abort();
  });
  await context.route(`${SUPABASE_URL}/**`, supabaseHandler(ctx));
  await context.addInitScript(({ signedIn, key, session, lang }) => {
    try {
      if (localStorage.getItem("__snap_seeded")) return;
      localStorage.setItem("__snap_seeded", "1");
      localStorage.setItem("rc_telemetry_consent_v2", "0");
      localStorage.setItem("rc_crash_consent_v1", "0");
      localStorage.setItem("rc_lang", lang);
      if (signedIn) localStorage.setItem(key, JSON.stringify(session));
    } catch { /* storage unavailable */ }
  }, { signedIn, key: ctx.key, session: ctx.session, lang: "en" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date(FIXED_ISO));
  await page.addInitScript(() => {
    const s = document.createElement("style");
    s.textContent = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}";
    document.addEventListener("DOMContentLoaded", () => document.head.appendChild(s));
  });
  page.on("pageerror", (e) => { if (verbose) warn("pageerror", e.message); });
  return { context, page };
}

async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.waitForTimeout(250);
}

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
    const blob = await buildAppState(vite);
    const { key, session, user } = fakeSession(SUPABASE_URL);
    const rows = (b) => ({ rc_runs: b.runs, rc_plan: b.plan, rc_settings: b.settings, rc_races: b.races, rc_stretch_log: b.stretch });
    const ctx = { key, session, user, blob: rows(blob) };
    const states = Object.fromEntries(Object.entries(await homeStates(vite, blob)).map(([k, b]) => [k, { ...ctx, racing: k.startsWith("new"), blob: rows(b) }]));
    const contexts = { signedIn: ctx, recorder: ctx, recEdit: ctx, racing: { ...ctx, racing: true, blob: rows(withRaces(blob)) }, ...states, signedOut: ctx };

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
