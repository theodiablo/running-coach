import { describe, it, expect } from "vitest";
// @ts-expect-error — plain ESM module shared with the admin-metrics edge function.
import { estimateCost, formatDigest, isAdminCaller, safeEqual } from "../../supabase/functions/_shared/adminMetrics.mjs";

const b64url = (obj: unknown) =>
  btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (claims: Record<string, unknown>) => `${b64url({ alg: "ES256" })}.${b64url(claims)}.sig`;

const ADMIN = "11111111-1111-1111-1111-111111111111";

const METRICS = {
  generated_at: "2026-10-19T06:20:00+00:00",
  users: { total: 62, new_7d: 2, new_prev7d: 11, new_30d: 25, onboarded: 50, premium: 1 },
  active: { "7d": 6, prev7d: 9, "30d": 31 },
  runs: { total: 264, "7d": 9, prev7d: 14, runners_7d: 4, gps_7d: 5, cross_training_7d: 0, km_7d: 63.7 },
  plans: { total: 43, upcoming_race: 32, by_style: { balanced: 14, lowfreq: 12, hansons: 2 } },
  coach: {
    conversations_total: 70,
    conversations_7d: 7,
    conversations_prev7d: 11,
    users_7d: 2,
    accepted_7d: 5,
    tokens: {
      "7d": { "claude-sonnet-5-5": { rounds: 12, input: 1_000_000, output: 100_000 } },
      "30d": {},
      all: {
        "claude-sonnet-5-5": { rounds: 12, input: 1_000_000, output: 100_000 },
        "mistral-large-latest": { rounds: 15, input: 172_120, output: 6_535 },
      },
    },
  },
  feedback: { beta_7d: 0, beta_total: 0, coach_flags_7d: 1, coach_flags_total: 2 },
  integrations: { suunto: 2, polar: 1 },
};

describe("estimateCost", () => {
  it("prices known models at list price and names the rest instead of guessing", () => {
    expect(estimateCost(METRICS.coach.tokens.all)).toEqual({ usd: 3, unpriced: ["mistral-large-latest"] });
  });

  it("is zero for no usage", () => {
    expect(estimateCost({})).toEqual({ usd: 0, unpriced: [] });
    expect(estimateCost(undefined)).toEqual({ usd: 0, unpriced: [] });
  });
});

describe("safeEqual", () => {
  it("matches only the exact secret", () => {
    expect(safeEqual("s3cret-value", "s3cret-value")).toBe(true);
    expect(safeEqual("s3cret-valuf", "s3cret-value")).toBe(false);
    expect(safeEqual("s3cret", "s3cret-value")).toBe(false);
    expect(safeEqual(null, "s3cret-value")).toBe(false);
  });

  it("never matches an empty secret, so an unset env var can't open the door", () => {
    expect(safeEqual("", "")).toBe(false);
  });
});

describe("isAdminCaller", () => {
  it("admits the admin's MFA-verified session", () => {
    expect(isAdminCaller({ userId: ADMIN, jwt: jwt({ sub: ADMIN, aal: "aal2" }) }, ADMIN)).toBe(true);
  });

  it("refuses the admin on a password-only session", () => {
    expect(isAdminCaller({ userId: ADMIN, jwt: jwt({ sub: ADMIN, aal: "aal1" }) }, ADMIN)).toBe(false);
  });

  it("refuses any other user, and everyone when no admin is configured", () => {
    const other = "22222222-2222-2222-2222-222222222222";
    expect(isAdminCaller({ userId: other, jwt: jwt({ sub: other, aal: "aal2" }) }, ADMIN)).toBe(false);
    expect(isAdminCaller({ userId: ADMIN, jwt: jwt({ sub: ADMIN, aal: "aal2" }) }, "")).toBe(false);
    expect(isAdminCaller({ userId: undefined, jwt: "garbage" }, ADMIN)).toBe(false);
  });
});

describe("formatDigest", () => {
  const { subject, text } = formatDigest(METRICS);

  it("dates the subject from the snapshot", () => {
    expect(subject).toBe("Running Coach - weekly metrics (2026-10-19)");
  });

  it("shows week-over-week figures, spend, and snapshots apart from the week", () => {
    expect(text).toContain("Total             62 (50 onboarded, 1 premium)");
    expect(text).toContain("New this week     2 (prev 11)");
    expect(text).toContain("This week         9 by 4 runners (prev 14)");
    expect(text).toContain("Of which          5 GPS-recorded, 0 cross-training");
    expect(text).toContain("Est. spend        $3.00 this week, $0.00 last 30 days");
    expect(text).toContain("Beta feedback     0");
    expect(text).toContain("Coach flags       1");
    expect(text).toContain("By style          balanced 14, lowfreq 12, hansons 2");
    expect(text).toContain("Integrations      suunto 2, polar 1");
  });

  it("leaves all-time totals out of a weekly mail", () => {
    expect(text).not.toMatch(/all time/i);
    expect(text).not.toContain("Not in spend");
  });

  it("flags an unpriced model used lately, never one only in the past", () => {
    const mistral = { rounds: 2, input: 10, output: 10 };
    const tokens = { "7d": { "mistral-large-latest": mistral }, "30d": { "mistral-large-latest": mistral }, all: { "mistral-large-latest": mistral } };
    const { text } = formatDigest({ ...METRICS, coach: { ...METRICS.coach, tokens } });
    expect(text).toContain("Not in spend      mistral-large-latest, 2 turns this week");
    const older = { "7d": {}, "30d": { "mistral-large-latest": mistral }, all: { "mistral-large-latest": mistral } };
    expect(formatDigest({ ...METRICS, coach: { ...METRICS.coach, tokens: older } }).text).toContain(
      "Not in spend      mistral-large-latest, 2 turns in the last 30 days",
    );
  });

  it("follows this week's signups, and tolerates the shape before the migration", () => {
    const users = { ...METRICS.users, signups_7d: { by_provider: { google: 1, apple: 1 }, onboarded: 2, planned: 1, ran: 0 } };
    const { text } = formatDigest({ ...METRICS, users });
    expect(text).toContain("New this week     2 (prev 11): apple 1, google 1");
    expect(text).toContain("Since signing up  2 onboarded, 1 built a plan, 0 logged a run");
    expect(formatDigest(METRICS).text).not.toContain("Since signing up");
    const quiet = { ...users, new_7d: 0, signups_7d: { by_provider: {}, onboarded: 0, planned: 0, ran: 0 } };
    expect(formatDigest({ ...METRICS, users: quiet }).text).toContain("New this week     0 (prev 11)\n");
  });

  it("reports this week's store link scans by platform and source, and omits the section before the migration", () => {
    const qr = { "7d": 5, prev7d: 1, by_platform_7d: { ios: 3, android: 2 }, by_src_7d: { "share-week": 4, "gym-oct": 1 } };
    const { text } = formatDigest({ ...METRICS, qr });
    expect(text).toContain("This week         5 (prev 1): ios 3, android 2");
    expect(text).toContain("By source         share-week 4, gym-oct 1");
    expect(formatDigest({ ...METRICS, qr: { ...qr, by_src_7d: undefined } }).text).not.toContain("By source");
    expect(formatDigest(METRICS).text).not.toContain("Store link scans");
  });

  it("adds a crash section only when PostHog is configured", () => {
    expect(formatDigest(METRICS).text).not.toContain("Crashes");
    const rows = [{ message: '["Boom"]', events: 3, people: 2, versions: ["1.21.8", ""], is_new: 1 }];
    const { text } = formatDigest(METRICS, { crashes: rows });
    expect(text).toContain("Crashes (opt-in reports)");
    expect(text).toContain("NEW Boom");
    expect(text).toContain("3 reports from 2 people; builds 1.21.8, web");
    expect(formatDigest(METRICS, { crashes: new Error("down") }).text).toContain("Couldn't read PostHog");
  });

  it("reports live sharing, and omits the section before the migration", () => {
    const live = {
      since: "2026-11-09T20:00:00+00:00", runs_7d: 4, runs_prev7d: 1, runners_7d: 3, public_7d: 3,
      watched_7d: 2, watched_prev7d: 0, page_loads_7d: 7, runs_total: 5, watched_total: 2, runners_with_link: 6,
    };
    const { text } = formatDigest({ ...METRICS, live });
    expect(text).toContain("This week         4 runs by 3 runners (prev 1)");
    expect(text).toContain("Public            3 shared, 2 watched (prev 0), 7 page loads");
    expect(text).toContain("Share links       6 runners hold one");
    expect(formatDigest(METRICS).text).not.toContain("Live sharing");
  });

  it("adds the cheers line under live sharing, and omits it when the fields are absent", () => {
    const live = {
      since: "2026-11-09T20:00:00+00:00", runs_7d: 4, runs_prev7d: 1, runners_7d: 3, public_7d: 3,
      watched_7d: 2, watched_prev7d: 0, page_loads_7d: 7, runs_total: 5, watched_total: 2, runners_with_link: 6,
    };
    const withCheers = { ...live, cheered_7d: 4, cheered_prev7d: 2, cheers_7d: 37, cheers_prev7d: 11, cheers_total: 90 };
    expect(formatDigest({ ...METRICS, live: withCheers }).text).toContain("Cheered           4 runs, 37 cheers (prev 2, 11)");
    expect(formatDigest({ ...METRICS, live }).text).not.toContain("Cheered");
  });

  it("reports share moments per active style, nothing when quiet, and tolerates the block being absent", () => {
    const week = { badge: { opened: 4, shared: 2, saved: 1 }, year: { opened: 0, shared: 0, saved: 0 }, stats: { opened: 2, shared: 0, saved: 0 } };
    const { text } = formatDigest({ ...METRICS, share_moments: { "7d": week, total: week } });
    expect(text).toContain("Share moments (7 full days, approximate)");
    expect(text).toContain("badge             4 opened, 2 shared, 1 downloaded");
    expect(text).toContain("stats             2 opened, 0 shared, 0 downloaded");
    expect(text).not.toContain("year in review");
    expect(formatDigest({ ...METRICS, share_moments: { "7d": {}, total: {} } }).text).not.toContain("Share moments");
    expect(formatDigest({ ...METRICS, share_moments: {} }).text).not.toContain("Share moments");
    expect(formatDigest(METRICS).text).not.toContain("Share moments");
  });

  it("reports the share card, its kept-vs-changed share rates, and omits the section before the migration", () => {
    const week = {
      opened: { finish: 6, detail: 2 }, opened_by_platform: { android: 5, web: 3 }, shared: 5, saved: 1,
      kept: { shared: 3, closed: 1 }, changed: { shared: 1, closed: 2 }, handoffs: { "route>route": 4, "route>week": 2 },
    };
    const none = { ...week, kept: { shared: 0, closed: 0 } };
    const share_card = { since: "2026-11-28T09:00:00+00:00", "7d": week, total: { ...week, opened: { finish: 10, detail: 4 }, shared: 8 } };
    const { text } = formatDigest({ ...METRICS, share_card });
    expect(text).toContain("Share card (7 full days, approximate)");
    expect(text).toContain("Opened            6 finish, 2 detail (android 5, web 3)");
    expect(text).toContain("Handed off        5 shared, 1 downloaded");
    expect(text).toContain("Kept the pick     75% of 4");
    expect(text).toContain("Changed it        33% of 3");
    expect(text).toContain("Pick > shared     route>route 4, route>week 2");
    expect(formatDigest({ ...METRICS, share_card: { ...share_card, "7d": none } }).text).toContain("Kept the pick     no visits");
    expect(formatDigest(METRICS).text).not.toContain("Share card");
  });

  it("reports how new runners found the app per month, with the skipped question as the denominator", () => {
    const signup_source = { since: "2026-12", month: { friend: 2, shared_run: 1, unanswered: 1 }, prev_month: {},
      total: { friend: 5, flyer: 2, shared_run: 1, unanswered: 4 } };
    const { text } = formatDigest({ ...METRICS, signup_source });
    expect(text).toContain("How new runners found the app (calendar months, approximate)");
    expect(text).toContain("This month        3 of 4 answered: friend 2, shared_run 1");
    expect(text).toContain("Last month        nobody asked yet");
    expect(text).toContain("Since 2026-12     8 of 12 answered: friend 5, flyer 2, shared_run 1");
    expect(formatDigest({ ...METRICS, signup_source: { since: null, month: { unanswered: 2 } } }).text)
      .toContain("This month        0 of 2 answered: none");
    expect(formatDigest(METRICS).text).not.toContain("found the app");
  });

  it("reports which link brought new runners, and omits it when the function predates the migration", () => {
    const signup_link = { since: "2026-12", month: { share_card: 3, live: 1, invite: 2, none: 11 }, prev_month: {},
      total: { share_card: 3, flyer: 1, none: 11 } };
    const { text } = formatDigest({ ...METRICS, signup_link });
    expect(text).toContain("Which link brought new runners (Android and web, calendar months, approximate)");
    expect(text).toContain("This month        share card 3 \u00b7 live 1 \u00b7 invite 2 \u00b7 flyer 0 \u00b7 other 0 \u00b7 none 11");
    expect(text).toContain("Last month        none measured yet");
    expect(text).toContain("Since 2026-12     share card 3 \u00b7 live 0 \u00b7 invite 0 \u00b7 flyer 1 \u00b7 other 0 \u00b7 none 11");
    expect(formatDigest(METRICS).text).not.toContain("Which link");
  });

  it("reports running it together, and omits it when the function predates the migration", () => {
    const race_groups = { created_7d: 3, joins_7d: 5, new_runner_joins_7d: 2, active: 4, opens_last_week: { ok: 6, full: 1, gone: 2 } };
    const { text } = formatDigest({ ...METRICS, race_groups });
    expect(text).toContain("Running it together");
    expect(text).toContain("This week         3 groups started, 5 joined by link (2 new runners)");
    expect(text).toContain("Invite page       last full week: 9 opened (1 full, 2 dead links)");
    expect(text).toContain("Upcoming groups   4 of 2+");
    expect(formatDigest({ ...METRICS, race_groups: { ...race_groups, opens_last_week: {} } }).text).toContain("last full week: 0 opened");
    expect(formatDigest(METRICS).text).not.toContain("Running it together");
  });

  it("reports shared card pages, and omits them when the function predates the migration", () => {
    const share_page = { created_7d: { route: 2, number: 1, week: 0 }, live: 9, removed: 4, live_images: 3, opens_last_week: { ok: 7, gone: 2 } };
    const { text } = formatDigest({ ...METRICS, share_page });
    expect(text).toContain("Shared card pages");
    expect(text).toContain("Created           3 this week (route 2, number 1, week 0)");
    expect(text).toContain("Now               9 live, 4 removed, 3 with a preview image");
    expect(text).toContain("Page opens        last full week: 9 opened (2 dead links)");
    expect(formatDigest({ ...METRICS, share_page: { ...share_page, created_7d: {}, opens_last_week: {} } }).text).toContain("Created           0 this week (none)");
    expect(formatDigest(METRICS).text).not.toContain("Shared card pages");
  });

  it("says none rather than leaving a tally blank", () => {
    expect(formatDigest({ ...METRICS, integrations: {} }).text).toContain("Integrations      none");
  });
});
