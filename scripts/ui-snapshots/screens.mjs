// Each screen: `run` navigates via real clicks, `after` returns the app to Home. `group` picks the account (run.mjs `contexts`); `tall` grows the viewport for pages that scroll inside themselves.
import { FIXED_ISO, buildRoute } from "./fixtures.mjs";

const btn = (page, name, opts = {}) => page.getByRole("button", { name, ...opts });
// An option of a tab strip or a one-of-N picker, whichever role it carries.
const pick = (page, name) => ["tab", "radio"].reduce((l, role) => l.or(page.getByRole(role, { name, exact: true })), btn(page, name, { exact: true })).first();
const tab = (page, name) => btn(page, name).last();
const home = async ({ page, base }) => { await page.goto(base); await page.getByText("Up next", { exact: false }).first().waitFor({ timeout: 15000 }); };
const resetHome = async ({ page, settle }) => {
  // Three levels at most: hub, page, sub-page.
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await btn(page, "Running Coach").first().click(); await settle();
};
const settingsPage = (label) => async ({ page, settle }) => {
  await btn(page, "Settings", { exact: true }).click(); await settle();
  await btn(page, new RegExp(`^${label}`)).first().click(); await settle();
};

// A zero-length recording, so the review opens on its correction fields.
const indoorReview = async ({ page, settle }) => {
  await btn(page, "Add a run").click(); await page.getByText("Indoor session").click();
  await btn(page, "Start session").click(); await settle();
  await btn(page, "Finish").click({ delay: 1500 });
  await btn(page, "Continue", { exact: true }).click();
  await btn(page, "Save session").click(); await page.getByText("Fill in the highlighted fields above.").waitFor();
};

const signedIn = [
  { name: "01-home", fullPage: true, run: home },
  { name: "02-plan", fullPage: true, run: async (c) => { await tab(c.page, "Plan").click(); await c.settle(); } },
  { name: "03-races", fullPage: true, run: async (c) => { await tab(c.page, "Races").click(); await c.settle(); } },
  { name: "04-progress-history", fullPage: true, run: async (c) => { await tab(c.page, "Progress").click(); await pick(c.page, "History").click(); await c.settle(); } },
  { name: "05-progress-stats", fullPage: true, run: async (c) => { await tab(c.page, "Progress").click(); await pick(c.page, "Stats").click(); await c.settle(); } },
  { name: "06-progress-badges", fullPage: true, run: async (c) => { await tab(c.page, "Progress").click(); await pick(c.page, "Badges").click(); await c.settle(); } },
  { name: "07-record-sheet", run: async (c) => { await btn(c.page, "Add a run").click(); await c.page.getByText("Enter it manually").waitFor(); } },
  { name: "08-log-manual", fullPage: true, run: async (c) => { await btn(c.page, "Add a run").click(); await c.page.getByText("Enter it manually").click(); await c.page.getByRole("button", { name: "Save run" }).waitFor(); } },
  { name: "09-settings-hub", run: async (c) => { await btn(c.page, "Settings", { exact: true }).click(); await c.page.getByRole("button", { name: "Sign out" }).waitFor(); } },
  { name: "10-settings-account", tall: true, run: settingsPage("Account") },
  { name: "11-settings-integrations", tall: true, run: settingsPage("Integrations") },
  { name: "12-plan-change-sheet", run: async (c) => { await tab(c.page, "Plan").click(); await c.settle(); await btn(c.page, "Change my plan").click(); await c.settle(); } },
  { name: "13-plan-did-it-sheet", run: async (c) => { await tab(c.page, "Plan").click(); await c.settle(); await btn(c.page, "I did it").first().click(); await c.settle(); } },
  { name: "14-run-edit", run: async (c) => { await tab(c.page, "Progress").click(); await pick(c.page, "History").click(); await c.settle(); await btn(c.page, "Edit run").first().click(); await c.settle(); } },
  { name: "15-stretch-cooldown", run: async (c) => { await btn(c.page, /^Stretching/).first().click(); await c.settle(); await btn(c.page, /^Cool-down/).click(); await c.page.getByRole("group", { name: "Versions" }).waitFor(); await c.settle(); } },
  { name: "16-settings-training", tall: true, run: settingsPage("Training") },
  { name: "17-settings-help", tall: true, run: settingsPage("Help") },
  { name: "18-settings-public-name", tall: true, run: async (c) => { await settingsPage("Account")(c); await btn(c.page, /^Public name/).click(); await c.settle(); } },
  { name: "40-run-detail", tall: true, run: async (c) => { await tab(c.page, "Progress").click(); await pick(c.page, "History").click(); await c.settle(); await c.page.getByText(/ km · /).first().click(); await c.page.getByText("Time in heart-rate zones").waitFor(); } },
  { name: "41-run-edit-details", tall: true, run: async (c) => { await tab(c.page, "Progress").click(); await pick(c.page, "History").click(); await c.settle(); await btn(c.page, "Edit run").first().click(); await c.page.getByLabel("Distance (km)").fill(""); await btn(c.page, "Save changes").click(); await c.settle(); } },
  { name: "42-log-errors", fullPage: true, run: async (c) => { await btn(c.page, "Add a run").click(); await c.page.getByText("Enter it manually").click(); await btn(c.page, "Save run").click(); await c.settle(); } },
  { name: "43-race-form", tall: true, run: async (c) => { await tab(c.page, "Races").click(); await c.settle(); await pick(c.page, "Find a race").click(); await c.settle(); await btn(c.page, /^Add it to the catalogue/).first().click(); await c.page.getByText("Add a race", { exact: true }).waitFor(); } },
  { name: "44-indoor-review", tall: true, run: indoorReview },
].map((s) => ({ ...s, group: "signedIn", after: resetHome }));

const races = async (c) => { await tab(c.page, "Races").click(); await c.settle(); };
const find = async (c) => { await races(c); await pick(c.page, "Find a race").click(); await c.page.getByText("Ridge Trail").waitFor(); };
const racePage = (name) => async (c) => { await find(c); await c.page.getByText(name).click(); await c.page.getByRole("dialog", { name }).waitFor(); await c.settle(); };
const racing = [
  { name: "50-races-mine", fullPage: true, run: races },
  { name: "51-races-find", fullPage: true, run: find },
  { name: "52-races-filters", fullPage: true, run: async (c) => { await find(c); await btn(c.page, "Filters").click(); await pick(c.page, "Trail").click(); await btn(c.page, "Portugal").waitFor(); await c.settle(); } },
  { name: "53-races-no-match", fullPage: true, run: async (c) => { await find(c); await c.page.getByRole("textbox").first().fill("nothing"); await c.page.getByText("Ridge Trail").waitFor({ state: "detached" }); await c.settle(); } },
  { name: "54-race-page-target", tall: true, run: racePage("River Half Marathon") },
  { name: "55-race-page-new", tall: true, run: racePage("Ridge Trail") },
  { name: "56-stats-premium", fullPage: true, run: async (c) => {
    await tab(c.page, "Progress").click(); await pick(c.page, "Stats").click(); await c.settle();
    for (const name of ["Pace and climb over time", "Other distances", "Which runs these come from", "Heart Rate Zones"]) await btn(c.page, name).first().click();
    await c.settle();
  } },
].map((s) => ({ ...s, group: "racing", after: resetHome }));

// Home and Plan, one account per state (fixtures.mjs `homeStates`).
const homeAny = async ({ page, base }) => { await page.goto(base); await page.getByText("This week", { exact: true }).waitFor({ timeout: 15000 }); };
// The group start already opened Home: a second visit would find its one-time cards spent.
const asOpened = async () => {};
const plan = async (c) => { await tab(c.page, "Plan").click(); await c.settle(); };
const change = (row) => async (c) => { await plan(c); await btn(c.page, "Change my plan").click(); await c.settle(); await btn(c.page, row).click(); await c.settle(); };
const at = (group, list) => list.map((s) => ({ ...s, group, after: resetHome }));
const states = [
  ...at("signedIn", [
    { name: "60-home-steps", fullPage: true, run: async (c) => { await btn(c.page, "How to run it").first().click(); } },
    { name: "61-plan-row-open", fullPage: true, run: async (c) => { await plan(c); await c.page.getByText("How to run it").first().click(); await btn(c.page, "More actions").first().click(); } },
    { name: "62-plan-past-week", fullPage: true, run: async (c) => { await plan(c); await btn(c.page, /^Week 2 /).click(); await c.settle(); } },
    { name: "63-session-edit", tall: true, run: async (c) => { await plan(c); await btn(c.page, "Change", { exact: true }).first().click(); await c.settle(); await c.page.locator("#sess-km").fill("19"); await c.settle(); } },
    { name: "64-session-delete", run: async (c) => { await plan(c); await btn(c.page, "Change", { exact: true }).first().click(); await c.settle(); await btn(c.page, /^Delete/).click(); await c.settle(); } },
    { name: "65-plan-edit-goal", fullPage: true, run: change(/^My race or goal/) },
    { name: "66-plan-edit-days", fullPage: true, run: change(/^The days I can run/) },
    { name: "67-plan-preview", fullPage: true, run: async (c) => { await change(/^How hard it feels/)(c); await btn(c.page, /^Mostly easy/).click(); await btn(c.page, "Preview changes").click(); await c.settle(); } },
  ]),
  ...at("overdue", [
    { name: "70-home-overdue", fullPage: true, run: asOpened },
    { name: "71-home-which-run", run: async (c) => { await btn(c.page, "Link a run I already saved").first().click(); await c.settle(); } },
    { name: "72-plan-overdue", fullPage: true, run: plan },
  ]),
  ...at("fresh", [
    { name: "73-home-fresh", fullPage: true, run: asOpened },
    { name: "74-plan-setup", fullPage: true, run: plan },
  ]),
  ...at("raceDay", [{ name: "75-home-race-day", fullPage: true, run: asOpened }]),
  ...at("debrief", [{ name: "76-home-debrief", fullPage: true, run: asOpened }]),
  ...at("result", [{ name: "77-home-result", fullPage: true, run: asOpened }]),
  ...at("recovering", [
    { name: "78-home-recovering", fullPage: true, run: asOpened },
    { name: "79-sore-sheet", run: async (c) => { await btn(c.page, /^Sore/).click(); await c.settle(); } },
  ]),
  ...at("choosing", [
    { name: "80-home-choosing", fullPage: true, run: asOpened },
    { name: "81-plan-after-race", fullPage: true, run: plan },
  ]),
  ...at("open", [
    { name: "82-home-open-plan", fullPage: true, run: asOpened },
    { name: "83-plan-open", fullPage: true, run: plan },
  ]),
  ...at("watch", [{ name: "85-home-watch", fullPage: true, run: asOpened }]),
  ...at("raceWeek", [{ name: "86-home-race-week", fullPage: true, run: asOpened }]),
  ...at("steep", [{ name: "84-plan-steep", fullPage: true, run: plan }]),
];

// Onboarding, one branch per account. A branch is walked in order, so `--only` needs every screen before the one wanted.
const onb = (group, list) => list.map(([name, run]) => ({ name, group, fullPage: true, tall: true, run: async (c) => { await run(c); await c.settle(); } }));
const said = (page, text) => page.getByText(text, { exact: true }).first();
const go = (page) => btn(page, "Continue", { exact: true }).click();
const onboarding = [
  ...onb("newRace", [
    ["90-onb-welcome", async () => {}],
    ["91-onb-source", async ({ page }) => { await page.getByRole("textbox").fill("Alex"); await btn(page, "Get started").click(); }],
    ["92-onb-intent", async ({ page }) => { await btn(page, "Skip this question").click(); }],
    ["93-onb-race", async ({ page }) => { await said(page, "I'm training for a race").click(); await said(page, "Harbour 10K").waitFor(); }],
    ["94-onb-race-manual", async ({ page }) => { await btn(page, /^Just enter it for myself/).click(); }],
    ["95-onb-race-picked", async ({ page }) => { await said(page, "River Half Marathon").click(); }],
    ["96-onb-race-goal", async ({ page }) => { await go(page); await go(page); }],
    ["97-onb-week", async ({ page }) => { await page.getByRole("radio").or(page.getByRole("button")).filter({ hasText: "Regular runner" }).first().click(); await go(page); }],
    ["98-onb-week-custom", async ({ page }) => { await pick(page, "Custom").click(); await btn(page, "See other styles").click(); await said(page, "Run/Walk").click(); }],
    ["99-onb-hr", async ({ page }) => { await go(page); await said(page, "A watch").click(); }],
    ["100-onb-health", async ({ page }) => { await go(page); await page.getByRole("radio").or(page.getByRole("button")).filter({ hasText: "Yes, one or more" }).first().click(); }],
    ["101-onb-summary", async ({ page }) => { for (const b of await page.getByRole("checkbox").all()) await b.check(); await go(page); }],
  ]),
  ...onb("newFit", [["102-onb-training", async () => {}]]),
  ...onb("newLive", [
    ["103-onb-live-race", async ({ page }) => { await said(page, "Harbour 10K").waitFor(); }],
    ["104-onb-live-link", async ({ page }) => { await btn(page, /^No race in mind/).click(); }],
    ["105-onb-live-health", async ({ page }) => { await go(page); await page.getByRole("radio").or(page.getByRole("button")).filter({ hasText: "No, none apply" }).first().click(); }],
  ]),
];

// The two recorders. The frozen clock keeps every timer at 0:00.
const clearRecorder = async ({ page, settle }) => {
  await page.context().clearPermissions();
  // Reload first: leaving a running recorder writes its recovery buffer once more.
  await page.reload();
  await page.evaluate(() => ["rc_live_run", "rc_indoor_run"].forEach((k) => localStorage.removeItem(k)));
  await page.reload(); await page.getByText("Up next", { exact: false }).first().waitFor({ timeout: 15000 }); await settle();
};
const recBtn = (page, name) => page.locator("div.fixed.inset-0.z-50").getByRole("button", { name, exact: true });
const openTracker = async ({ page, settle }) => {
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ latitude: 48.8566, longitude: 2.3522, accuracy: 8 });
  await btn(page, "Add a run").click(); await page.getByText("Track a run").click();
  await recBtn(page, "Start run").waitFor(); await settle();
};
const openIndoor = async ({ page, settle }) => {
  await btn(page, "Add a run").click(); await page.getByText("Indoor session").click();
  await btn(page, "Start session").waitFor(); await settle();
};
const startRun = async (c) => { await openTracker(c); await recBtn(c.page, "Start run").click(); await btn(c.page, "Pause").waitFor(); await c.settle(); };
const pauseRun = async (c) => { await startRun(c); await btn(c.page, "Pause").click(); };
const stopRun = async (c) => { await startRun(c); await btn(c.page, "Finish").click({ delay: 1700 }); await btn(c.page, "Continue", { exact: true }).waitFor(); };
const startIndoor = async (c) => { await openIndoor(c); await btn(c.page, "Start session").click(); await btn(c.page, "Pause").waitFor(); };
const recovered = async ({ page, settle }, key, open) => {
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ points: [], accSec: 754, savedAt: Date.now(), startedAt: Date.now() - 754000, hrSamples: [] })), key);
  await open({ page, settle });
};
const recorder = [
  { name: "130-rec-idle", run: openTracker },
  { name: "133-rec-share-sheet", run: async (c) => { await openTracker(c); await btn(c.page, /^Share/).first().click(); await c.settle(); } },
  { name: "134-rec-tracking", run: startRun },
  { name: "135-rec-paused", run: pauseRun },
  { name: "136-rec-stopped", run: stopRun },
  { name: "137-rec-discard-confirm", run: async (c) => { await stopRun(c); await btn(c.page, "Discard", { exact: true }).click(); } },
  { name: "138-rec-minimized", run: async (c) => { await startRun(c); await btn(c.page, /^Back to the app/).click(); await c.settle(); } },
  { name: "139-rec-recovery", run: (c) => recovered(c, "rc_live_run", openTracker) },
  { name: "140-indoor-idle", run: openIndoor },
  { name: "141-indoor-tracking", run: startIndoor },
  { name: "142-indoor-stopped", run: async (c) => { await startIndoor(c); await btn(c.page, "Finish").click({ delay: 1700 }); await btn(c.page, "Continue", { exact: true }).waitFor(); } },
  { name: "143-indoor-recovery", run: (c) => recovered(c, "rc_indoor_run", openIndoor) },
  // These two save settings, so one runs last in its account and the other gets a fresh one.
  { name: "131-rec-audio-sheet", run: async (c) => { await openTracker(c); await btn(c.page, /^Audio guidance/).first().click(); const sw = c.page.getByRole("switch", { name: "Audio guidance" }); if (await sw.getAttribute("aria-checked") !== "true") await sw.click(); await c.settle(); } },
].map((s) => ({ ...s, group: "signedIn", after: clearRecorder })).concat([
  { group: "recEdit", name: "132-rec-workout-sheet", run: async (c) => { await openTracker(c); await btn(c.page, /^Edit/).first().click(); await pick(c.page, "Intervals").click(); await c.settle(); } },
]);

const signedOut = [
  { name: "20-marketing-top", run: async ({ page, base }) => { await page.goto(base); await page.getByRole("button", { name: "Log in" }).waitFor({ timeout: 15000 }); } },
  { name: "21-login", run: async ({ page, settle }) => { await btn(page, "Log in").first().click(); await page.getByRole("textbox").first().waitFor(); await settle(); } },
].map((s) => ({ ...s, group: "signedOut" }));

// Login and the public /watch pages. Each screen sets its own mocks on the page and drops them after.
const reply = (body, status = 200) => (route) => route.request().method() === "OPTIONS" ? route.fallback()
  : route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
const unroute = async ({ page }) => { await page.unrouteAll({ behavior: "ignoreErrors" }); };
const login = (cta = "Log in") => async ({ page, base, settle }) => {
  await page.goto(base); await btn(page, cta).first().click(); await page.getByRole("textbox").first().waitFor(); await settle();
};
const signIn = async (page) => {
  await page.getByLabel("Email").fill("alex@example.com"); await page.locator("input[type=password]").fill("Passw0rdlong!");
  await page.locator("form button[type=submit]").click();
};
const fails = (code, msg, status = 400) => reply({ code: status, error_code: code, msg, message: msg }, status);

const iso = (minsAgo) => new Date(Date.parse(FIXED_ISO) - minsAgo * 60000).toISOString();
const liveRun = (status = "live") => ({
  status, started_at: iso(31), updated_at: iso(0.2), points: buildRoute().points, accepts_cheers: true,
  stats: { km: 5.42, durationSec: 1810, avgPace: 334, curPace: 321, elevation: 48 },
});
const TOKENS = ["AAAAAAAAAAAAAAAAAAAAAA", "BBBBBBBBBBBBBBBBBBBBBB"];
const watch = (answer, path = TOKENS[0]) => async ({ page, base }) => {
  await page.route(/\/functions\/v1\/live-watch/, reply(answer));
  await page.goto(`${base}/watch/${path}`);
  await page.locator("header").first().waitFor({ timeout: 15000 });
};
const followList = async ({ page, base }) => {
  await page.route(/\/functions\/v1\/live-watch/, (route) => reply({ runs: [{ live: true, run: liveRun() }, { live: false }] })(route));
  await page.goto(`${base}/watch/`);
  await page.evaluate(([tokens, addedAt]) => localStorage.setItem("rc_watch_follows", JSON.stringify({ v: 1, runners: [
    { token: tokens[0], name: "Alexandra Montgomery", color: "#a78bfa", addedAt }, { token: tokens[1], name: "Sam", color: "#f472b6", addedAt },
  ] })), [TOKENS, Date.parse(FIXED_ISO)]);
  await page.reload(); await page.getByText("Sam", { exact: true }).waitFor({ timeout: 15000 });
};
const forget = async ({ page }) => { await page.evaluate(() => localStorage.removeItem("rc_watch_follows")); await page.unrouteAll({ behavior: "ignoreErrors" }); };

const publicScreens = [
  { name: "150-login", run: login() },
  { name: "151-login-signup", run: login("Get started") },
  { name: "152-login-fork-signin", run: async (c) => { await c.page.route(/\/auth\/v1\/token/, fails("invalid_credentials", "Invalid login credentials")); await login()(c); await signIn(c.page); await c.page.getByText("Which is it?", { exact: false }).waitFor(); } },
  { name: "153-login-fork-taken", run: async (c) => { await c.page.route(/\/auth\/v1\/signup/, reply({ id: "x", aud: "authenticated", identities: [] })); await login("Get started")(c); await signIn(c.page); await c.page.getByText("already has an account", { exact: false }).waitFor(); } },
  { name: "154-login-reset", run: async (c) => { await login()(c); await btn(c.page, "Forgot your password?").click(); } },
  { name: "155-login-reset-sent", run: async (c) => { await c.page.route(/\/auth\/v1\/recover/, reply({})); await login()(c); await btn(c.page, "Forgot your password?").click(); await c.page.getByLabel("Email").fill("alex@example.com"); await btn(c.page, "Send reset link").click(); await c.page.getByText("Check your inbox").waitFor(); } },
  { name: "156-login-cooldown", run: async (c) => { await c.page.route(/\/auth\/v1\/recover/, fails("over_email_send_rate_limit", "For security purposes, you can only request this after 42 seconds.", 429)); await login()(c); await btn(c.page, "Forgot your password?").click(); await c.page.getByLabel("Email").fill("alex@example.com"); await btn(c.page, "Send reset link").click(); await c.settle(); } },
  { name: "159-watch-idle", fullPage: true, run: watch({ live: false }) },
  { name: "160-watch-follow-sheet", run: async (c) => { await watch({ live: false })(c); await btn(c.page, "Follow", { exact: false }).first().click(); await c.page.getByRole("dialog").waitFor(); } },
  { name: "161-watch-live", run: watch({ live: true, run: liveRun() }) },
  { name: "162-watch-ended", tall: true, run: watch({ live: true, run: liveRun("ended") }) },
  { name: "163-watch-list-empty", fullPage: true, run: async (c) => { await c.page.goto(`${c.base}/watch/`); await c.page.getByRole("textbox").waitFor({ timeout: 15000 }); await c.page.getByRole("textbox").fill("nonsense"); await c.page.locator("form button[type=submit]").click(); } },
  { name: "164-watch-list", run: async (c) => { await followList(c); await c.page.getByText("Sam", { exact: true }).click(); }, after: forget },
  { name: "165-watch-list-focus", tall: true, run: async (c) => { await followList(c); await c.page.getByText("Alexandra Montgomery").first().click(); await c.settle(); await btn(c.page, "Remove", { exact: true }).click(); }, after: forget },
  { name: "166-watch-about", run: async (c) => { await watch({ live: true, run: liveRun() })(c); await c.page.getByRole("button", { name: "Get the app" }).or(c.page.locator("header button").last()).first().click(); await c.page.getByRole("dialog").waitFor(); } },
].map((s) => ({ after: unroute, ...s, group: "signedOut" }));

// The two signed-in surfaces of the same group: the failed first load and watching your own run.
const appScreens = [
  { name: "157-store-error", run: async ({ page, base }) => {
    await page.route(/\/rest\/v1\/app_state/, reply({ message: "boom" }, 500));
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (!/auth-token|consent|rc_lang|__snap/.test(k)) localStorage.removeItem(k); });
    await page.goto(base); await btn(page, /sign out/i).waitFor({ timeout: 30000 });
  } },
  { name: "158-live-watch-modal", run: async ({ page, base }) => {
    await page.route(/\/rest\/v1\/live_runs/, reply(liveRun()));
    await page.goto(base); await page.getByText("Run in progress").click({ timeout: 15000 }); await page.getByText("Live run", { exact: true }).waitFor();
  } },
].map((s) => ({ ...s, group: "signedIn", after: async (c) => { await unroute(c); await home(c); } }));

// The design-system gallery (`?ds`): every primitive variant, so a token or ui/ change shows up here first.
const gallery = async ({ page, base }) => { await page.goto(`${base}/?ds`); await page.getByRole("heading", { name: "Design system" }).waitFor({ timeout: 15000 }); };
const overlay = (name) => async (c) => { await gallery(c); await btn(c.page, name, { exact: true }).click(); await c.settle(); };
const ds = [
  { name: "30-ds-gallery", fullPage: true, run: gallery },
  { name: "31-ds-sheet", run: overlay("Sheet") },
  { name: "32-ds-modal", run: overlay("Modal") },
  { name: "33-ds-page", run: overlay("Page") },
  { name: "34-ds-panel", run: overlay("Panel") },
].map((s) => ({ ...s, group: "signedOut" }));

// Each group's starting point, run before its first screen so `--only` can pick any one of them.
const onbStart = async ({ page, base }) => { await page.goto(base); await page.getByText(/^Step \d/).waitFor({ timeout: 15000 }); };
export const groupStart = { signedIn: home, recEdit: home, racing: home, ...Object.fromEntries(states.filter((s) => s.group !== "signedIn").map((s) => [s.group, homeAny])), newRace: onbStart, newFit: onbStart, newLive: onbStart, signedOut: null };
export const screens = [...signedIn, ...racing, ...states, ...onboarding, ...recorder, ...signedOut, ...publicScreens, ...appScreens, ...ds];
