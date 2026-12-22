// Deterministic signed-in fixtures: session, profile and an app_state blob built with the app's own buildPlan.
export const FIXED_ISO = "2026-10-14T10:00:00.000Z"; // a Wednesday
export const USER_ID = "00000000-0000-4000-8000-000000000001";
const ROUTE_ID = "00000000-0000-4000-8000-0000000000a1";
const DAY = 86400000;
const RACE_DATE = "2026-11-29";
const GOAL_SEC = 6600;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const ymd = (d) => d.toISOString().slice(0, 10);

// Runs `fn` with the global Date pinned to `iso` (buildPlan reads the real clock).
async function atDate(iso, fn) {
  const RealDate = Date, t = RealDate.parse(iso);
  class FixedDate extends RealDate {
    constructor(...a) { a.length ? super(...a) : super(t); }
    static now() { return t; }
  }
  globalThis.Date = FixedDate;
  try { return await fn(); } finally { globalThis.Date = RealDate; }
}

export function fakeSession(supabaseUrl) {
  const exp = Math.floor(Date.parse("2030-01-01T00:00:00Z") / 1000);
  const user = {
    id: USER_ID, aud: "authenticated", role: "authenticated", email: "alex.runner@example.com",
    email_confirmed_at: "2026-01-01T00:00:00Z", phone: "", app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: {}, identities: [], created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
  };
  const jwt = [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: USER_ID, role: "authenticated", aud: "authenticated", exp }), "c25hcHNob3Rz"].join(".");
  const session = { access_token: jwt, refresh_token: "snapshot-refresh", token_type: "bearer", expires_in: 3600 * 24 * 365, expires_at: exp, user };
  const key = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  return { key, session, user };
}

export async function buildAppState(vite) {
  const { buildPlan } = await vite.ssrLoadModule("/src/utils/plan.ts");
  const planSessions = [{ dayOffset: 1, minutes: 40 }, { dayOffset: 3, minutes: 45 }, { dayOffset: 6, minutes: 90 }];
  const style = "balanced";
  // Built 4 weeks before "today" so the first weeks have already elapsed.
  const buildIso = new Date(Date.parse(FIXED_ISO) - 28 * DAY).toISOString();
  const plan = await atDate(buildIso, () => buildPlan(RACE_DATE, GOAL_SEC, planSessions, 21.1, 120, { style, recovery: true }));

  const today = ymd(new Date(FIXED_ISO));
  const runs = [];
  const past = plan.weeks.flatMap((w) => w.sessions).filter((s) => s.date < today && s.type !== "OTHER");
  past.forEach((s, i) => {
    if (i % 5 === 4) { s.skipped = true; return; }
    const km = Math.round(Number(s.km) * 10) / 10;
    const id = `snap-run-${i + 1}`;
    const pace = (s.pace || 360) + (i % 3) * 4;
    runs.push({
      id, date: s.date, type: s.type, km, durationSec: Math.round(km * pace), hr: 148 + (i % 4) * 3, hrMax: 171 + (i % 3) * 2,
      elevation: 20 + i * 7, effort: 3 + (i % 3), notes: i === 0 ? "Felt smooth, legs were fresh." : "", wNum: undefined,
    });
    s.done = true; s.runId = id;
  });
  // A couple of unplanned runs between plan days.
  [[-9, 5.2, "EASY"], [-2, 6.4, "EASY"]].forEach(([off, km, type], i) => {
    const date = ymd(new Date(Date.parse(FIXED_ISO) + off * DAY));
    if (runs.some((r) => r.date === date)) return;
    runs.push({ id: `snap-extra-${i + 1}`, date, type, km, durationSec: Math.round(km * 355), hr: 146, hrMax: 168, elevation: 30, effort: 3, notes: "" });
  });
  runs.sort((a, b) => (a.date < b.date ? 1 : -1));
  runs.forEach((r) => { for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k]; });

  runs[0].routeId = ROUTE_ID;

  const settings = {
    raceDate: RACE_DATE, goalSec: GOAL_SEC, distanceKm: 21.1, raceElevation: 120, name: "Alex",
    birthYear: 1988, age: 38, maxHR: 190, restHR: 55, onboarded: true, onboardStep: 0, intent: "race",
    healthAck: { v: 1, at: "2026-09-01T09:00:00.000Z" }, hrMethod: "off", hrOptOut: false,
    planSessions, planStyle: style, language: "en", availabilityMode: "custom", trainingLevel: "regular",
    coachIntroSeen: true, coachOverdueIntroSeen: true, raceFieldIntroSeen: true, feedbackIntroSeen: true,
    feedbackSent: true, guidanceTourSeen: true, stretchSuggest: false, reviewPrompt: { done: "never" },
  };
  return { settings, plan, runs, races: { participations: [], seenBadges: [] }, stretch: [] };
}

const edition = (slug, date, distance_km, elevation = 0, verified = true) => ({ id: `${slug}-${date}-${distance_km}`, race_slug: slug, date, distance_km, elevation, verified, created_by: null });
const race = (slug, name, city, country, editions, more = {}) => ({
  slug, name, city, country, lat: null, lng: null, distances: editions.map((e) => e.distance_km), url: `https://example.com/${slug}`,
  verified: true, created_by: null, terrain: "road", editions, ...more,
});

// The shared catalogue as the server answers it: every state a race row and a race page can show.
export const CATALOGUE = [
  race("river-half", "River Half Marathon", "Lyon", "FR", [edition("river-half", RACE_DATE, 21.1, 120), edition("river-half", RACE_DATE, 10), edition("river-half", "2025-11-30", 21.1, 120)]),
  race("harbour-10k", "Harbour 10K", "Bristol", "GB", [edition("harbour-10k", "2026-11-01", 10)]),
  race("old-town-run", "Old Town Night Run and Festival of Lights", "Valencia", "ES", [edition("old-town-run", "2026-11-15", 10)]),
  race("ridge-trail", "Ridge Trail", "Annecy", "FR", [edition("ridge-trail", "2027-05-16", 28, 1400), edition("ridge-trail", "2027-05-16", 14, 600)], { terrain: "trail" }),
  race("village-5k", "Village 5K", "Leuven", "BE", [edition("village-5k", "2026-12-06", 5, 0, false)], { verified: false }),
  race("lake-classic", "Lake Classic", "Geneva", "CH", [edition("lake-classic", "2026-09-20", 15)]),
];

// The same runner with races on their list (the target, two before it, one unanswered, two finished) and premium.
export function withRaces(state) {
  const part = (slug, label, raceDate, distanceKm, more = {}) => ({
    editionId: `${slug}-${raceDate}-${distanceKm}`, raceId: slug, label, raceDate, distanceKm, status: "wishlist", timeSec: null, runId: null, source: "manual", notes: "", ...more,
  });
  return {
    ...state,
    settings: { ...state.settings, targetEditionId: `river-half-${RACE_DATE}-21.1` },
    races: { seenBadges: [], participations: [
      part("river-half", "River Half Marathon", RACE_DATE, 21.1),
      part("harbour-10k", "Harbour 10K", "2026-11-01", 10, { goalSec: 2940 }),
      part("old-town-run", "Old Town Night Run and Festival of Lights", "2026-11-15", 10, { inPlan: true }),
      part("lake-classic", "Lake Classic", "2026-09-20", 15),
      part("spring-10k", "Spring 10K", "2026-04-12", 10, { status: "done", timeSec: 3015, notes: "Windy, negative split." }),
      part("winter-10k", "Winter 10K", "2025-12-07", 10, { status: "done", timeSec: 3180 }),
    ] },
  };
}

// The Home and Plan states one account cannot show at once. Each is the base runner with one thing changed.
export async function homeStates(vite, base) {
  const { buildPlan } = await vite.ssrLoadModule("/src/utils/plan.ts");
  const today = ymd(new Date(FIXED_ISO));
  const day = (off) => ymd(new Date(Date.parse(FIXED_ISO) + off * DAY));
  const copy = () => structuredClone(base);
  const builtAgo = (days, ...args) => atDate(new Date(Date.parse(FIXED_ISO) - days * DAY).toISOString(), () => buildPlan(...args));
  const ps = base.settings.planSessions;
  // Everything before today ticked off, bar the sessions `leave` names.
  const settle = (plan, leave = () => false) => { for (const s of plan.weeks.flatMap((w) => w.sessions)) if (s.date < today && !leave(s)) s.done = true; return plan; };

  // Four sessions never got to, one of them run a day off its date.
  const overdue = copy();
  overdue.plan.weeks.flatMap((w) => w.sessions).filter((s) => s.date < today && s.date >= day(-13)).slice(-4).forEach((s) => { delete s.done; delete s.skipped; delete s.runId; });
  overdue.settings.coachOverdueIntroSeen = false;

  const fresh = copy();
  Object.assign(fresh, { plan: null, runs: [] });
  Object.assign(fresh.settings, { raceDate: "", goalSec: "", distanceKm: "", raceElevation: "", maxHR: "" });

  const raceDay = copy();
  Object.assign(raceDay, { plan: null, runs: [], races: { seenBadges: [], participations: [{ editionId: null, raceId: null, label: "River Half Marathon", raceDate: day(9), distanceKm: 21.1, status: "wishlist", timeSec: null, runId: null, source: "raceDay", notes: "" }] } });
  Object.assign(raceDay.settings, { raceDate: "", goalSec: "", distanceKm: "", liveFirst: true, liveLinkSent: false });

  // The race was `ago` days back; `done` settles it with a run, which `felt` says how hard it was.
  const raced = async (ago, { done, felt } = {}) => {
    const s = copy(), date = day(-ago);
    s.settings.raceDate = date;
    s.plan = settle(await builtAgo(84, date, GOAL_SEC, ps, 21.1, 120, { style: "balanced", recovery: true }), (x) => x.type === "RACE");
    if (done) {
      const r = s.plan.weeks.flatMap((w) => w.sessions).find((x) => x.type === "RACE");
      Object.assign(r, { done: true, runId: "snap-race" });
      s.runs.unshift({ id: "snap-race", date, type: "RACE", km: 21.1, durationSec: GOAL_SEC + 95, hr: 168, hrMax: 182, elevation: 120, effort: felt ? 8 : null, notes: "" });
      s.runs.sort((a, b) => (a.date < b.date ? 1 : -1));
    }
    s.settings.whatsNextFor = `@${date}`; s.settings.autoStartFor = `@${date}`;
    return s;
  };

  const open = copy();
  open.plan = settle(await builtAgo(35, "", "", ps, 10, 0, { goal: { kind: "open", target: "faster", light: false }, style: "balanced" }));
  Object.assign(open.settings, { raceDate: "", goalSec: "", distanceKm: 10, goalKind: "open", openTarget: "faster" });

  // Two days a week and a race that is close: the build-up is steep, and a third day would clear it.
  const steep = copy(), two = [{ dayOffset: 2, minutes: 45 }, { dayOffset: 6, minutes: 90 }];
  Object.assign(steep.settings, { planSessions: two, goalSec: 6000, raceDate: day(25) });
  steep.plan = await builtAgo(0, day(25), 6000, two, 21.1, 120, { style: "balanced", recovery: true });
  steep.runs = [];

  // One-time cards that take Home's attention slot.
  const watch = copy();
  Object.assign(watch.settings, { watchBrand: "garmin", runsWith: "watch", watchConnectSeen: false });
  const raceWeek = copy();
  raceWeek.settings.raceDate = day(4);
  raceWeek.plan = settle(await builtAgo(70, day(4), GOAL_SEC, ps, 21.1, 120, { style: "balanced", recovery: true }));

  // A brand-new account, and the two other branches resumed where they part from the race one.
  const onboarding = (more = {}) => { const s = copy(); Object.assign(s, { plan: null, runs: [] }); s.settings = { language: "en", planSessions: [], onboarded: false, onboardStep: 0, coachIntroSeen: true, ...more }; return s; };

  // A long run yesterday (Home suggests stretching) and two weeks of stretch log.
  const stretched = copy();
  stretched.settings.stretchSuggest = true;
  stretched.runs.unshift({ id: "snap-long", date: day(-1), type: "LONG", km: 16.2, durationSec: 5900, hr: 150, hrMax: 172, elevation: 90, effort: 4, notes: "" });
  stretched.runs.sort((a, b) => (a.date < b.date ? 1 : -1));
  stretched.stretch = [[-1, "cooldown", 420], [-3, "recovery", 660], [-9, "cooldown", 380]].map(([off, routine, sec]) => ({ date: day(off), at: Date.parse(FIXED_ISO) + off * DAY, routine, variant: "a", sec }));

  return { stretched, newRace: onboarding(), newFit: onboarding({ name: "Alex", intent: "fitness", onboardStep: 3 }), newLive: onboarding({ name: "Alex", intent: "live", onboardStep: 3 }), watch, raceWeek, overdue, fresh, raceDay, debrief: await raced(2), result: await raced(1, { done: true }), recovering: await raced(4, { done: true, felt: true }), choosing: await raced(40, { done: true, felt: true }), open, steep };
}

// A 6 km out-and-back-ish loop with hills and a heart-rate stream, so run details render the chart, zones and splits.
export function buildRoute() {
  const points = [], hrSamples = [], n = 240, stepSec = 9;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    points.push([48.85 + 0.0086 * Math.sin(a), 2.35 + 0.013 * Math.cos(a), i * stepSec * 1000, Math.round(60 + 25 * Math.sin(a * 2))]);
    hrSamples.push({ t: i * stepSec * 1000, bpm: Math.round(132 + 40 * (i / n) + 6 * Math.sin(a * 5)) });
  }
  return { id: ROUTE_ID, points, stats: { km: 6, durationSec: n * stepSec, elevation: 50, hrSamples } };
}
