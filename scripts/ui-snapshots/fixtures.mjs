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
