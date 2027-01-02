// admin-metrics, pure half: who may read the metrics, what the coach cost, and
// the weekly digest's text. Vitest covers it
// (src/utils/adminMetrics.test.ts). docs/product-metrics.md.

import { adminIds } from "./adminPanel.ts";
import { jwtClaims } from "./appleAuth.ts";
import { formatCrashSection, type CrashRow } from "./crashes.ts";

type Counts = Record<string, number>;
type SignupsWeek = { onboarded: number; planned: number; ran: number; by_provider?: Counts };
type LiveMetrics = {
  runs_7d: number; runners_7d: number; runs_prev7d: number; public_7d: number; watched_7d: number;
  watched_prev7d: number; page_loads_7d: number; runners_with_link: number;
  cheered_7d?: number | null; cheers_7d?: number | null; cheered_prev7d?: number | null; cheers_prev7d?: number | null;
};
type QrMetrics = { "7d": number; prev7d: number; by_platform_7d?: Counts; by_src_7d?: Counts | null | undefined };
type ShareKept = { shared: number; closed: number };
type ShareCardMetrics = {
  "7d": {
    opened: { finish: number; detail: number };
    opened_by_platform?: Counts;
    shared: number;
    saved: number;
    kept: ShareKept;
    changed: ShareKept;
    handoffs?: Counts;
  };
};
type MomentCounts = { opened?: number; shared?: number; saved?: number };
type ShareMomentsMetrics = { "7d"?: Record<string, MomentCounts | undefined>; total?: Record<string, MomentCounts | undefined> };
type SignupSourceMetrics = { month?: Counts; prev_month?: Counts; total?: Counts; since?: string | null };
type SignupLinkMetrics = SignupSourceMetrics;
type RaceGroupMetrics = {
  opens_last_week?: { ok?: number; full?: number; gone?: number };
  created_7d: number; joins_7d: number; new_runner_joins_7d: number; active: number;
};
type SharePageMetrics = {
  created_7d?: { route?: number; number?: number; week?: number } & Counts;
  opens_last_week?: { ok?: number; gone?: number };
  live: number; removed: number; live_images: number;
};

// The admin_metrics() RPC's JSON, as far as the digest reads it; later sections are absent before their migration.
export type Metrics = {
  generated_at: string;
  users: {
    total: number; new_7d: number; new_prev7d: number; onboarded: number; premium: number;
    new_30d?: number; signups_7d?: SignupsWeek | null;
  };
  active: { "7d": number; prev7d: number; "30d": number };
  runs: {
    "7d": number; prev7d: number; runners_7d: number; gps_7d: number; cross_training_7d: number; km_7d: number;
    total?: number;
  };
  plans: { total: number; upcoming_race: number; by_style: Counts };
  coach: {
    conversations_7d: number; conversations_prev7d: number; users_7d: number; accepted_7d: number;
    conversations_total?: number;
    tokens?: Record<string, TokensByModel | undefined>;
  };
  feedback: { beta_7d: number; coach_flags_7d: number; beta_total?: number; coach_flags_total?: number };
  integrations: Counts;
  signup_source?: SignupSourceMetrics | null;
  signup_link?: SignupLinkMetrics | null;
  race_groups?: RaceGroupMetrics | null;
  share_page?: SharePageMetrics | null;
  qr?: QrMetrics | null;
  share_card?: ShareCardMetrics | null;
  share_moments?: ShareMomentsMetrics | null;
  // Platform -> "state" or "state/line" -> taps.
  widget_taps?: Record<string, Counts> | null;
  live?: LiveMetrics | null;
};

// USD per million tokens, Anthropic list price. Ignores prompt caching, so the
// figure is an estimate; a model missing here is reported as unpriced, never
// guessed.
export type ModelPrice = { input: number; output: number };
export type ModelTokens = { input?: number; output?: number; rounds?: number };
export type TokensByModel = Record<string, ModelTokens>;

export const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};

export function estimateCost(byModel: unknown): { usd: number; unpriced: string[] } {
  let usd = 0;
  const unpriced: string[] = [];
  for (const [model, t] of Object.entries((byModel ?? {}) as TokensByModel)) {
    const price = MODEL_PRICES[model];
    if (!price) {
      unpriced.push(model);
      continue;
    }
    usd += ((t.input ?? 0) * price.input + (t.output ?? 0) * price.output) / 1e6;
  }
  return { usd, unpriced: unpriced.sort() };
}

// Constant-time over the longer input, so neither content nor length leaks.
export function safeEqual(a: unknown, b: unknown): boolean {
  const x = new TextEncoder().encode(String(a ?? ""));
  const y = new TextEncoder().encode(String(b ?? ""));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && x.length > 0;
}

// `jwt` must already be verified (auth.getUser succeeded on it): this only
// reads its claims. A password alone is not enough to read company metrics.
export function isAdminCaller({ userId, jwt }: { userId?: string | null | undefined; jwt: unknown }, adminUserId: string | null | undefined): boolean {
  if (!userId || !adminIds(adminUserId).includes(userId)) return false;
  return jwtClaims(jwt)?.aal === "aal2";
}

const usd = (n: number): string => `$${n.toFixed(2)}`;
const prev = (n: unknown): string => `(prev ${n})`;
const tally = (obj: Record<string, number> | null | undefined): string =>
  Object.entries(obj ?? {})
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, n]) => `${k} ${n}`)
    .join(", ") || "none";
const row = (label: string, value: unknown): string => `  ${label.padEnd(18)}${value}`;

// Says which window an unpriced model touched.
function unpricedNote(tokens: Metrics["coach"]["tokens"], model: string): string {
  const w = tokens?.["7d"]?.[model] ? "7d" : "30d";
  return `${model}, ${tokens?.[w]?.[model]?.rounds ?? 0} turns ${w === "7d" ? "this week" : "in the last 30 days"}`;
}

const signupsLine = (s: SignupsWeek): string => `${s.onboarded} onboarded, ${s.planned} built a plan, ${s.ran} logged a run`;

// "Watched" = at least one public watch-page load saw the run live; page loads are not people.
function liveSection(l: LiveMetrics): string[] {
  return [
    "",
    "Live sharing (by run start)",
    row("This week", `${l.runs_7d} runs by ${l.runners_7d} runners ${prev(l.runs_prev7d)}`),
    row("Public", `${l.public_7d} shared, ${l.watched_7d} watched ${prev(l.watched_prev7d)}, ${l.page_loads_7d} page loads`),
    row("Share links", `${l.runners_with_link} runners hold one`),
    // Absent before the cheers migration; "taps, not people" (docs/cheers.md).
    ...(l.cheered_7d != null && l.cheers_7d != null
      ? [row("Cheered", `${l.cheered_7d} runs, ${l.cheers_7d} cheers (prev ${l.cheered_prev7d ?? 0}, ${l.cheers_prev7d ?? 0})`)] : []),
  ];
}

// `src` is the printed slug: flyers, social profiles, and share-<style> from share cards.
function storeLinkSection(q: QrMetrics): string[] {
  return [
    "",
    "Store link scans (/get)",
    row("This week", `${q["7d"]} ${prev(q.prev7d)}: ${tally(q.by_platform_7d)}`),
    ...(q.by_src_7d ? [row("By source", tally(q.by_src_7d))] : []),
  ];
}

// Share rate per visit: first hand-offs / (first hand-offs + visits closed unshared).
const shareRate = (g: ShareKept): string => {
  const visits = g.shared + g.closed;
  return visits ? `${Math.round((100 * g.shared) / visits)}% of ${visits}` : "no visits";
};

// Approximate: inserts are best-effort, and any signed-in client can add rows.
function shareCardSection(s: ShareCardMetrics): string[] {
  const week = s["7d"];
  return [
    "",
    "Share card (7 full days, approximate)",
    row("Opened", `${week.opened.finish} finish, ${week.opened.detail} detail (${tally(week.opened_by_platform)})`),
    row("Handed off", `${week.shared} shared, ${week.saved} downloaded`),
    row("Kept the pick", shareRate(week.kept)),
    row("Changed it", shareRate(week.changed)),
    row("Pick > shared", tally(week.handoffs)),
  ];
}

// The cards that are not a run's, one line per style with any activity; absent before the migration.
const MOMENT_STYLES: [string, string][] = [["badge", "badge"], ["badges", "badges progress"], ["stats", "stats"], ["year", "year in review"]];

function shareMomentsSection(s: ShareMomentsMetrics): string[] {
  const week: Record<string, MomentCounts | undefined> = s["7d"] ?? {};
  const lines = MOMENT_STYLES.flatMap(([key, label]) => {
    const m = week[key];
    if (!m || !(m.opened || m.shared || m.saved)) return [];
    return [row(label, `${m.opened} opened, ${m.shared} shared, ${m.saved} downloaded`)];
  });
  return lines.length ? ["", "Share moments (7 full days, approximate)", ...lines] : [];
}

// The onboarding question, counted per calendar month for runners who were shown it and
// finished onboarding. A skipped question is `unanswered`.
const sourceLine = ({ unanswered = 0, ...answers }: Record<string, number>): string => {
  const answered = Object.values(answers).reduce((a, n) => a + n, 0);
  return answered + unanswered ? `${answered} of ${answered + unanswered} answered: ${tally(answers)}` : "nobody asked yet";
};

function signupSourceSection(s: SignupSourceMetrics): string[] {
  return [
    "",
    "How new runners found the app (calendar months, approximate)",
    row("This month", sourceLine(s.month ?? {})),
    row("Last month", sourceLine(s.prev_month ?? {})),
    row(`Since ${s.since ?? "the start"}`, sourceLine(s.total ?? {})),
  ];
}

// Which kind of link brought each new runner, Android and web only (iPhone is unmeasured), so it is not
// comparable row by row with the question above: different denominators. Fixed order, zeros kept.
const LINK_ORDER: [string, string][] = [["share_card", "share card"], ["live", "live"], ["invite", "invite"], ["flyer", "flyer"], ["other", "other"], ["none", "none"]];
const linkLine = (w: Record<string, number>): string =>
  LINK_ORDER.some(([k]) => w[k]) ? LINK_ORDER.map(([k, label]) => `${label} ${w[k] ?? 0}`).join(" \u00b7 ") : "none measured yet";

function signupLinkSection(s: SignupLinkMetrics): string[] {
  return [
    "",
    "Which link brought new runners (Android and web, calendar months, approximate)",
    row("This month", linkLine(s.month ?? {})),
    row("Last month", linkLine(s.prev_month ?? {})),
    row(`Since ${s.since ?? "the start"}`, linkLine(s.total ?? {})),
  ];
}

// Counted from member rows; opens are last full week's invite-page totals (an anonymous weekly counter).
function raceGroupsSection(g: RaceGroupMetrics): string[] {
  const o = g.opens_last_week ?? {};
  const opened = (o.ok ?? 0) + (o.full ?? 0) + (o.gone ?? 0);
  const odd = [o.full ? `${o.full} full` : null, o.gone ? `${o.gone} dead links` : null].filter(Boolean).join(", ");
  return [
    "",
    "Running it together",
    row("This week", `${g.created_7d} groups started, ${g.joins_7d} joined by link (${g.new_runner_joins_7d} new runners)`),
    row("Invite page", `last full week: ${opened} opened${odd ? ` (${odd})` : ""}`),
    row("Upcoming groups", `${g.active} of 2+`),
  ];
}

// Counted from share_cards rows; opens are last full week's page totals (an anonymous weekly counter).
function sharePageSection(p: SharePageMetrics): string[] {
  const created = p.created_7d ?? {};
  const o = p.opens_last_week ?? {};
  const total = (created.route ?? 0) + (created.number ?? 0) + (created.week ?? 0);
  return [
    "",
    "Shared card pages",
    row("Created", `${total} this week (${tally(created)})`),
    row("Now", `${p.live} live, ${p.removed} removed, ${p.live_images} with a preview image`),
    row("Page opens", `last full week: ${(o.ok ?? 0) + (o.gone ?? 0)} opened${o.gone ? ` (${o.gone} dead links)` : ""}`),
  ];
}

// An anonymous weekly counter; absent before the migration, silent until someone taps.
function widgetTapsSection(t: Record<string, Counts>): string[] {
  const platforms = Object.keys(t).sort();
  return platforms.length ? ["", "Widget taps (4 full weeks, approximate)", ...platforms.map((p) => row(p, tally(t[p])))] : [];
}

export function formatDigest(
  m: Metrics,
  { crashes = null }: { crashes?: CrashRow[] | Error | null } = {},
): { subject: string; text: string } {
  const day = String(m.generated_at).slice(0, 10);
  const cost = Object.fromEntries(["7d", "30d"].map((w) => [w, estimateCost(m.coach.tokens?.[w])])) as Record<"7d" | "30d", ReturnType<typeof estimateCost>>;
  // Only models used lately: an old provider's all-time turns aren't news every week.
  const unpriced = [...new Set(Object.values(cost).flatMap((c) => c.unpriced))].sort();
  const signups = m.users.signups_7d;

  const lines = [
    `Running Coach - weekly metrics (${day})`,
    "Last 7 days unless noted; (prev N) is the 7 days before.",
    "",
    "Users",
    row("Total", `${m.users.total} (${m.users.onboarded} onboarded, ${m.users.premium} premium)`),
    row(
      "New this week",
      `${m.users.new_7d} ${prev(m.users.new_prev7d)}${signups && m.users.new_7d ? `: ${tally(signups.by_provider)}` : ""}`,
    ),
    ...(signups && m.users.new_7d ? [row("Since signing up", signupsLine(signups))] : []),
    "",
    "Active accounts (saved data)",
    row("This week", `${m.active["7d"]} ${prev(m.active.prev7d)}`),
    row("Last 30 days", m.active["30d"]),
    "",
    "Runs (by run date)",
    row("This week", `${m.runs["7d"]} by ${m.runs.runners_7d} runners ${prev(m.runs.prev7d)}`),
    row("Distance", `${m.runs.km_7d} km`),
    row("Of which", `${m.runs.gps_7d} GPS-recorded, ${m.runs.cross_training_7d} cross-training`),
    "",
    "AI coach",
    row(
      "This week",
      `${m.coach.conversations_7d} conversations by ${m.coach.users_7d} users ${prev(m.coach.conversations_prev7d)}, ${m.coach.accepted_7d} accepted`,
    ),
    row("Est. spend", `${usd(cost["7d"].usd)} this week, ${usd(cost["30d"].usd)} last 30 days`),
    ...unpriced.map((model) => row("Not in spend", unpricedNote(m.coach.tokens, model))),
    "",
    "Feedback this week",
    row("Beta feedback", m.feedback.beta_7d),
    row("Coach flags", m.feedback.coach_flags_7d),
    ...(m.signup_source ? signupSourceSection(m.signup_source) : []),
    ...(m.signup_link ? signupLinkSection(m.signup_link) : []),
    ...(m.race_groups ? raceGroupsSection(m.race_groups) : []),
    ...(m.share_page ? sharePageSection(m.share_page) : []),
    ...(m.qr ? storeLinkSection(m.qr) : []),
    ...(m.share_card ? shareCardSection(m.share_card) : []),
    ...(m.share_moments ? shareMomentsSection(m.share_moments) : []),
    ...(m.widget_taps ? widgetTapsSection(m.widget_taps) : []),
    ...(m.live ? liveSection(m.live) : []),
    ...formatCrashSection(crashes),
    "",
    "Right now",
    row("Plans", `${m.plans.total} (${m.plans.upcoming_race} with a race ahead)`),
    row("By style", tally(m.plans.by_style)),
    row("Integrations", tally(m.integrations)),
  ];
  return { subject: `Running Coach - weekly metrics (${day})`, text: lines.join("\n") + "\n" };
}
