// Each screen: `run` navigates via real clicks, `after` returns the app to Home. `signedOut` screens use a session-less context; `tall` grows the viewport for pages that scroll inside themselves.
const btn = (page, name, opts = {}) => page.getByRole("button", { name, ...opts });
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
  { name: "04-progress-history", fullPage: true, run: async (c) => { await tab(c.page, "Progress").click(); await btn(c.page, "History").click(); await c.settle(); } },
  { name: "05-progress-stats", fullPage: true, run: async (c) => { await tab(c.page, "Progress").click(); await btn(c.page, "Stats", { exact: true }).click(); await c.settle(); } },
  { name: "06-progress-badges", fullPage: true, run: async (c) => { await tab(c.page, "Progress").click(); await btn(c.page, "Badges").click(); await c.settle(); } },
  { name: "07-record-sheet", run: async (c) => { await btn(c.page, "Add a run").click(); await c.page.getByText("Enter it manually").waitFor(); } },
  { name: "08-log-manual", fullPage: true, run: async (c) => { await btn(c.page, "Add a run").click(); await c.page.getByText("Enter it manually").click(); await c.page.getByRole("button", { name: "Save run" }).waitFor(); } },
  { name: "09-settings-hub", run: async (c) => { await btn(c.page, "Settings", { exact: true }).click(); await c.page.getByRole("button", { name: "Sign out" }).waitFor(); } },
  { name: "10-settings-account", tall: true, run: settingsPage("Account") },
  { name: "11-settings-integrations", tall: true, run: settingsPage("Integrations") },
  { name: "12-plan-change-sheet", run: async (c) => { await tab(c.page, "Plan").click(); await c.settle(); await btn(c.page, "Change my plan").click(); await c.settle(); } },
  { name: "13-plan-did-it-sheet", run: async (c) => { await tab(c.page, "Plan").click(); await c.settle(); await btn(c.page, "I did it").first().click(); await c.settle(); } },
  { name: "14-run-edit", run: async (c) => { await tab(c.page, "Progress").click(); await btn(c.page, "History").click(); await c.settle(); await btn(c.page, "Edit run").first().click(); await c.settle(); } },
  { name: "15-stretch-cooldown", run: async (c) => { await btn(c.page, /^Stretching/).first().click(); await c.settle(); await btn(c.page, /^Cool-down/).click(); await c.page.getByRole("group", { name: "Versions" }).waitFor(); await c.settle(); } },
  { name: "16-settings-training", tall: true, run: settingsPage("Training") },
  { name: "17-settings-help", tall: true, run: settingsPage("Help") },
  { name: "18-settings-public-name", tall: true, run: async (c) => { await settingsPage("Account")(c); await btn(c.page, /^Public name/).click(); await c.settle(); } },
  { name: "40-run-detail", tall: true, run: async (c) => { await tab(c.page, "Progress").click(); await btn(c.page, "History").click(); await c.settle(); await c.page.getByText(/ km · /).first().click(); await c.page.getByText("Time in heart-rate zones").waitFor(); } },
  { name: "41-run-edit-details", tall: true, run: async (c) => { await tab(c.page, "Progress").click(); await btn(c.page, "History").click(); await c.settle(); await btn(c.page, "Edit run").first().click(); await c.page.getByLabel("Distance (km)").fill(""); await btn(c.page, "Save changes").click(); await c.settle(); } },
  { name: "42-log-errors", fullPage: true, run: async (c) => { await btn(c.page, "Add a run").click(); await c.page.getByText("Enter it manually").click(); await btn(c.page, "Save run").click(); await c.settle(); } },
  { name: "43-race-form", tall: true, run: async (c) => { await tab(c.page, "Races").click(); await c.settle(); await btn(c.page, /^Find/).first().click(); await c.settle(); await btn(c.page, /^Add it to the catalogue/).first().click(); await c.page.getByText("Add a race", { exact: true }).waitFor(); } },
  { name: "44-indoor-review", tall: true, run: indoorReview },
].map((s) => ({ ...s, after: resetHome }));

const signedOut = [
  { name: "20-marketing-top", signedOut: true, run: async ({ page, base }) => { await page.goto(base); await page.getByRole("button", { name: "Log in" }).waitFor({ timeout: 15000 }); } },
  { name: "21-login", signedOut: true, run: async ({ page, settle }) => { await btn(page, "Log in").first().click(); await page.getByRole("textbox").first().waitFor(); await settle(); } },
];

// The design-system gallery (`?ds`): every primitive variant, so a token or ui/ change shows up here first.
const gallery = async ({ page, base }) => { await page.goto(`${base}/?ds`); await page.getByRole("heading", { name: "Design system" }).waitFor({ timeout: 15000 }); };
const overlay = (name) => async (c) => { await gallery(c); await btn(c.page, name, { exact: true }).click(); await c.settle(); };
const ds = [
  { name: "30-ds-gallery", fullPage: true, run: gallery },
  { name: "31-ds-sheet", run: overlay("Sheet") },
  { name: "32-ds-modal", run: overlay("Modal") },
  { name: "33-ds-page", run: overlay("Page") },
  { name: "34-ds-panel", run: overlay("Panel") },
].map((s) => ({ ...s, signedOut: true }));

// Each group's starting point, run before its first screen so `--only` can pick any one of them.
export const groupStart = { signedIn: home, signedOut: null };
export const screens = [...signedIn, ...signedOut, ...ds];
