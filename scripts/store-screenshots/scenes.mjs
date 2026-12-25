// The store listing's screens, in listing order. Each scene drives the real app by its translated labels, so one script serves every locale.
import { FIXED_ISO } from "../ui-snapshots/fixtures.mjs";
import { streetRoute } from "./map.mjs";

const reply = (body) => (route) => route.request().method() === "OPTIONS" ? route.fallback()
  : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
const btn = (page, name, opts = {}) => page.getByRole("button", { name, ...opts });
const pick = (page, name) => ["tab", "radio"].reduce((l, role) => l.or(page.getByRole(role, { name, exact: true })), btn(page, name, { exact: true })).first();
const tab = (c, key) => btn(c.page, c.t("nav", key)).last().click();
const home = async (c) => { await c.page.goto(c.base); await c.page.getByText(c.t("dashboard", "Up next"), { exact: false }).first().waitFor({ timeout: 15000 }); };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A label with a {{placeholder}} in it, matched up to the placeholder.
const stem = (s) => new RegExp("^" + esc(s.split("{{")[0].trim()));

const ROUTE = streetRoute({ km: 6.4 });
const routeRow = { id: "00000000-0000-4000-8000-0000000000a1", points: ROUTE.points, stats: { km: 6.4, durationSec: 2272, elevation: 30, hrSamples: ROUTE.hrSamples } };
const useRoute = (c) => c.page.route(/\/rest\/v1\/run_routes/, (route) => route.request().method() === "GET" ? reply(route.request().headers().accept?.includes("pgrst.object") ? routeRow : [routeRow])(route) : route.fallback());

const history = async (c) => { await tab(c, "progress"); await pick(c.page, c.t("progress", "History")).click(); await c.settle(); };
const runDetail = async (c) => {
  await useRoute(c); await home(c); await history(c);
  await c.page.locator("main, body").getByText(/\d[.,]\d km · /).first().click();
  await c.page.getByText(c.t("progress", "Time in heart-rate zones")).waitFor();
};
// Nudges the map's box so it frames the whole route again (its first fit ran before the layout settled).
const refit = async (c) => { const v = c.page.viewportSize(); await c.page.setViewportSize({ ...v, width: v.width + 2 }); await c.settle(); await c.page.setViewportSize(v); await c.settle(); };
const scrollTo = (locator, top) => locator.evaluate((el, y) => {
  let box = el.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  (box ?? document.scrollingElement).scrollBy(0, el.getBoundingClientRect().top - y);
}, top);

const coach = async (c) => {
  await home(c);
  const plan = await c.page.evaluate(async () => (await import("/src/db.ts")).db.get("rc_plan"));
  const today = FIXED_ISO.slice(0, 10), upcoming = plan.weeks.flatMap((w) => w.sessions).filter((s) => s.date > today);
  const tempo = upcoming.find((s) => s.type === "TEMPO"), long = upcoming.find((s) => s.type === "LONG");
  if (tempo) Object.assign(tempo, { type: "EASY", km: 5 });
  long.km = Math.round((long.km - 3) * 10) / 10;
  const propose = { status: "proposed", changed: true, trajectoryId: "00000000-0000-4000-8000-0000000000c1", roundIndex: 0, proposedPlan: plan, rationale: c.copy.coachReply, memorySuggestions: [] };
  await c.page.route("**/functions/v1/coach-agent", (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback();
    const { action } = route.request().postDataJSON();
    return reply(action === "usage" ? { used: 1, limit: 10 } : action === "propose" ? propose : {})(route);
  });
  await home(c);
  await btn(c.page, c.t("app", "Coach"), { exact: true }).click();
  const box = c.page.getByLabel(c.t("coach", "Message to coach"));
  await box.fill(c.copy.coachAsk);
  await btn(c.page, c.t("coach", "Send"), { exact: true }).click();
  await c.page.getByText(c.t("coach", "Coach is thinking…")).waitFor({ state: "detached" });
};

// A run already under way: the recorder restores it from its own recovery buffer.
const recording = async (c) => {
  const part = streetRoute({ km: 4.2 }), now = Date.parse(FIXED_ISO);
  const points = part.points.map(([lat, lng, t, alt]) => [lat, lng, now - part.durationSec * 1000 + t, alt]);
  await home(c);
  await c.page.context().grantPermissions(["geolocation"]);
  const [lat, lng] = points.at(-1);
  await c.page.context().setGeolocation({ latitude: lat, longitude: lng, accuracy: 6 });
  await c.page.evaluate((buf) => localStorage.setItem("rc_live_run", JSON.stringify(buf)), { points, accSec: part.durationSec, savedAt: now, startedAt: now - part.durationSec * 1000, hrSamples: [], state: "paused" });
  await btn(c.page, c.t("nav", "record")).click(); await c.page.getByText(c.t("log", "Track a run live")).click();
  // Restored runs come back paused, with the whole route framed and the average pace filled in.
  await btn(c.page, c.t("tracker", "Resume"), { exact: true }).first().click(); await c.settle();
  // The browser build's note about locked screens; the store apps record with the screen off.
  await c.page.getByText(c.t("tracker", "keepScreenOn")).evaluate((el) => { el.style.display = "none"; }).catch(() => {});
};
const leaveRecorder = async (c) => {
  await c.page.context().clearPermissions();
  await c.page.reload();
  await c.page.evaluate(() => localStorage.removeItem("rc_live_run"));
};

const watching = async (c) => {
  const part = streetRoute({ km: 5.4 }), ago = (sec) => new Date(Date.parse(FIXED_ISO) - sec * 1000).toISOString();
  const run = { status: "live", started_at: ago(part.durationSec), updated_at: ago(8), points: part.points, accepts_cheers: true,
    stats: { km: part.km, durationSec: part.durationSec, avgPace: Math.round(part.durationSec / part.km), curPace: 338, elevation: 42 } };
  await c.page.route(/\/functions\/v1\/live-watch/, reply({ live: true, run }));
  await c.page.goto(`${c.base}/watch/AAAAAAAAAAAAAAAAAAAAAA`);
  await c.page.locator("header").first().waitFor({ timeout: 15000 });
  await c.settle();
  // The page's own install prompts have no place in a store screenshot (App Review 2.3.10).
  const promo = ["public.getApp", "public.rowBody", "public.rowCta"].map((key) => c.page.getByText(c.t("liveShare", key), { exact: true }));
  for (const el of promo) await el.evaluateAll((els) => els.forEach((e) => { (e.closest("div.border-t, div.rounded-2xl, a, button") ?? e).style.display = "none"; }));
  for (const el of promo) if (await el.first().isVisible().catch(() => false)) throw new Error("the watch page still shows an install prompt");
  for (let i = 0; i < 2; i++) { await c.page.locator(".leaflet-control-zoom-out").click(); await c.page.waitForTimeout(400); }
};

export const scenes = [
  { name: "home", group: "signedIn", run: home },
  { name: "coach", group: "signedIn", run: coach },
  { name: "plan", group: "signedIn", run: async (c) => {
    await home(c); await tab(c, "plan"); await c.settle();
    const open = c.page.getByText(c.t("plan", "How to run it")).first();
    await open.click(); await c.settle();
    await scrollTo(open, 230);
  } },
  { name: "record", group: "recorder", run: recording, after: leaveRecorder },
  { name: "live", group: "signedIn", run: watching },
  { name: "run", group: "signedIn", run: async (c) => { await runDetail(c); await scrollTo(c.page.locator(".leaflet-container").first(), 78); await refit(c); } },
  { name: "progress", group: "signedIn", run: async (c) => {
    await home(c); await tab(c, "progress"); await pick(c.page, c.t("progress", "Stats")).click(); await c.settle();
    await scrollTo(c.page.getByText(c.t("progress", "Race predictions")).first(), 330);
  } },
  { name: "races", group: "racing", run: async (c) => {
    await home(c); await tab(c, "races"); await c.settle(); await pick(c.page, c.t("races", "Find a race")).click(); await c.page.getByText("Ridge Trail").waitFor();
  } },
  { name: "share", group: "signedIn", run: async (c) => {
    await runDetail(c); await btn(c.page, c.t("shareCard", "open"), { exact: true }).last().click(); await c.settle(); await c.page.waitForTimeout(1500);
  } },
  { name: "stretch", group: "stretched", run: async (c) => {
    await home(c); await btn(c.page, stem(c.t("stretch", "Recovery mobility · {{min}} min"))).click();
    await c.page.getByRole("group", { name: c.t("stretch", "Versions") }).waitFor(); await c.settle();
    // Home's own Start sits under the sheet: take the one drawn lowest, the sheet's.
    const starts = await btn(c.page, c.t("stretch", "Start"), { exact: true }).all(), tops = await Promise.all(starts.map(async (b) => (await b.boundingBox())?.y ?? -1));
    await starts[tops.indexOf(Math.max(...tops))].click(); await c.page.getByRole("timer").waitFor();
  } },
];

// Headline per scene: [eyebrow, headline]. *Stars* mark the words set in the accent colour.
export const copy = {
  en: {
    coachAsk: "My knee is a bit sore since Sunday. Can we ease off this week?",
    coachReply: "Sorry about the knee. Let's keep this week gentle: an easy 5 km instead of the tempo, and a shorter long run on Sunday. Your race build stays on track.",
    captions: {
      home: ["Your race, your plan", "Train for the race, *not just the run*"],
      coach: ["AI coach", "Life happens. *Your coach adapts.*"],
      plan: ["No black box", "Every session tells you *how to run it*"],
      record: ["GPS tracking", "Track every run, *screen on or off*"],
      live: ["Live sharing", "Friends follow you live *and cheer you on*"],
      run: ["Run analysis", "Pace, elevation and *heart-rate zones*"],
      progress: ["Progress", "See what you could run *on race day*"],
      races: ["Races", "Find your next race, *plan around it*"],
      share: ["Share", "Turn a good run into *a card worth sharing*"],
      stretch: ["Stretching", "Guided stretching, *made for runners*"],
    },
    feature: ["Train for the race,", "not just the run"],
    featureSub: "Race plans · AI coach · GPS tracking",
  },
  fr: {
    coachAsk: "J'ai le genou un peu sensible depuis dimanche. On peut lever le pied cette semaine ?",
    coachReply: "Désolé pour ton genou. On garde une semaine douce : 5 km faciles à la place du tempo et une sortie longue plus courte dimanche. Ta préparation reste sur les rails.",
    captions: {
      home: ["Ta course, ton plan", "Prépare ta course, *pas juste ta sortie*"],
      coach: ["Coach IA", "Un imprévu ? *Ton coach s'adapte.*"],
      plan: ["Pas de boîte noire", "Chaque séance, *expliquée pas à pas*"],
      record: ["Suivi GPS", "Suis chaque sortie, *même écran éteint*"],
      live: ["Partage en direct", "Tes proches te suivent *et t'encouragent*"],
      run: ["Analyse de sortie", "Allure, dénivelé et *zones cardiaques*"],
      progress: ["Progression", "Ton chrono possible *le jour de la course*"],
      races: ["Courses", "Trouve ta course, *ton plan suit*"],
      share: ["Partage", "Une belle sortie, *une carte à partager*"],
      stretch: ["Étirements", "Étirements guidés, *pensés pour courir*"],
    },
    feature: ["Prépare ta course,", "pas juste ta sortie"],
    featureSub: "Plans d'entraînement · Coach IA · Suivi GPS",
  },
  es: {
    coachAsk: "Me molesta un poco la rodilla desde el domingo. ¿Podemos bajar el ritmo esta semana?",
    coachReply: "Siento lo de la rodilla. Dejemos una semana suave: 5 km fáciles en lugar del tempo y una tirada larga más corta el domingo. Tu preparación sigue en marcha.",
    captions: {
      home: ["Tu carrera, tu plan", "Entrena para la carrera, *no solo para correr*"],
      coach: ["Entrenador con IA", "¿Un imprevisto? *Tu entrenador se adapta.*"],
      plan: ["Sin cajas negras", "Cada sesión, *explicada paso a paso*"],
      record: ["Seguimiento GPS", "Sigue cada kilómetro, *con la pantalla apagada*"],
      live: ["En directo", "Tus amigos te siguen *y te animan*"],
      run: ["Análisis", "Ritmo, desnivel y *zonas cardíacas*"],
      progress: ["Progreso", "Tu tiempo posible *el día de la carrera*"],
      races: ["Carreras", "Encuentra tu carrera, *tu plan se adapta*"],
      share: ["Compartir", "Comparte tus logros *en una tarjeta*"],
      stretch: ["Estiramientos", "Estiramientos guiados *para corredores*"],
    },
    feature: ["Entrena para la carrera,", "no solo para correr"],
    featureSub: "Planes de entrenamiento · Entrenador con IA · GPS",
  },
};
