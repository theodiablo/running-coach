// Shared by ui:snapshots and store:screenshots: the mocked Supabase, one browser context per account, and the accounts.
import { CATALOGUE, FIXED_ISO, USER_ID, buildAppState, buildRoute, fakeSession, homeStates, withRaces } from "./fixtures.mjs";

export const SUPABASE_URL = "https://snapshots.supabase.co";
let verbose = false;
export const setVerbose = (v) => { verbose = v; };
export const log = (...a) => console.log(...a);
export const warn = (...a) => console.warn("WARN", ...a);

const json = (route, body, status = 200, headers = {}) =>
  route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: JSON.stringify(body) });

export function supabaseHandler(ctx) {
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

export async function newContext(browser, base, { signedIn, ctx, lang = "en", viewport = { width: 390, height: 844 }, scale = 1 }) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: scale, locale: "en-US", timezoneId: "UTC",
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
  }, { signedIn, key: ctx.key, session: ctx.session, lang });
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

export async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.waitForTimeout(250);
}

// One account per group of screens (screens.mjs `group`).
export async function buildContexts(vite) {
  const blob = await buildAppState(vite);
  const { key, session, user } = fakeSession(SUPABASE_URL);
  const rows = (b) => ({ rc_runs: b.runs, rc_plan: b.plan, rc_settings: b.settings, rc_races: b.races, rc_stretch_log: b.stretch });
  const ctx = { key, session, user, blob: rows(blob) };
  const states = Object.fromEntries(Object.entries(await homeStates(vite, blob)).map(([k, b]) => [k, { ...ctx, racing: k.startsWith("new"), blob: rows(b) }]));
  return { signedIn: ctx, recorder: ctx, recEdit: ctx, racing: { ...ctx, racing: true, blob: rows(withRaces(blob)) }, ...states, signedOut: ctx };
}
