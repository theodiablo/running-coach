// Each screen: `run` navigates via real clicks, `after` returns the app to Home. `group` picks the account (run.mjs `contexts`); `tall` grows the viewport for pages that scroll inside themselves.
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

const signedOut = [
  { name: "20-marketing-top", run: async ({ page, base }) => { await page.goto(base); await page.getByRole("button", { name: "Log in" }).waitFor({ timeout: 15000 }); } },
  { name: "21-login", run: async ({ page, settle }) => { await btn(page, "Log in").first().click(); await page.getByRole("textbox").first().waitFor(); await settle(); } },
].map((s) => ({ ...s, group: "signedOut" }));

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
export const groupStart = { signedIn: home, racing: home, ...Object.fromEntries(states.filter((s) => s.group !== "signedIn").map((s) => [s.group, homeAny])), signedOut: null };
export const screens = [...signedIn, ...racing, ...states, ...signedOut, ...ds];
