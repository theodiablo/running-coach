// live-watch: public read side of live run sharing, callable WITHOUT a JWT (the share token IS the capability). Not a token-scoped
// RLS policy: live_runs is keyed by user_id (an anon read would leak the account UUID) and RLS can't see a query parameter. Every
// "not live" case answers an identical `{ live: false }`. Detail: docs/live-sharing.md.
// The token is DURABLE (v4, `live_share_tokens`): a retired token is terminal and must never fall through to the legacy per-run column.

import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { isValidShareToken } from "../_shared/liveShare.mjs";
import {
  answerEntry, BATCH_MAX_BODY, HEAD_COLUMNS, optionalColumn, parseBatchBody, parseBatchViewer, validTokens, validViewer, wantsFull,
} from "../_shared/liveWatchBatch.mjs";

// Mirrors RESUME_MAX_AGE_MS / useLiveRun's MAX_AGE_MS. Enforced HERE too: a row left by a phone that never reopens the app is
// swept by nothing (docs/live-sharing.md "Known limits"), so past this window the link goes dark on its own.
const MAX_AGE_MS = 6 * 3600 * 1000;

// Per-IP request budget. Defence in depth only — the token's entropy is the
// real control — so this is deliberately generous: a watcher polls every 30s,
// and several people watching the same run from one household NAT share an IP.
const RATE_WINDOW_MS = 60000;
const RATE_MAX = Number(Deno.env.get("LIVE_WATCH_RATE_MAX") ?? 60);
// Bound the bookkeeping so a spray of unique IPs can't grow the map unchecked.
const RATE_MAX_KEYS = 5000;

// `*` on purpose, matching route-suggest. Locking this to our own origin would
// protect nothing: the token is the capability, and anyone holding one can read
// the run from curl, where CORS does not apply. What actually limits abuse is
// the rate limit above and the fact that a token buys exactly one run.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  // Every read is preflighted (it carries apikey headers); without this the
  // browser re-asks every poll. Chrome caps it at 2h.
  "Access-Control-Max-Age": "7200",
};

// no-store by default: a shared cache keyed on a ?t= URL would keep serving a run after its broadcast ended. The one
// cacheable shape is the path-token read CloudFront fronts (EDGE_CACHE), bounded to seconds. docs/live-sharing.md.
const EDGE_CACHE = "public, max-age=0, s-maxage=10";
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });

// The one response for everything that is not a live run. Kept as a function so
// no branch below can accidentally give a probing client something to compare.
const notLive = () => json({ live: false });

const hits = new Map<string, { count: number; resetAt: number }>();

// `weight` is how many runs the request reads: a batch spends one per token.
function rateLimited(req: Request, weight = 1): boolean {
  // Supabase sits behind a proxy, so the socket address is useless; the first
  // hop in x-forwarded-for is the client. Spoofable, which is fine — this is a
  // courtesy limit, not an authorization boundary.
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now >= entry.resetAt) {
    if (hits.size >= RATE_MAX_KEYS) {
      for (const [key, v] of hits) if (now >= v.resetAt) hits.delete(key);
      if (hits.size >= RATE_MAX_KEYS) hits.clear(); // still full: start over rather than leak
    }
    hits.set(ip, { count: weight, resetAt: now + RATE_WINDOW_MS });
    return weight > RATE_MAX;
  }
  entry.count += weight;
  return entry.count > RATE_MAX;
}

// The token may arrive in the path (/live-watch/<token>, the edge-cached read), as ?t= (the page's first poll, carrying
// the viewer id) or in a JSON body.
async function readToken(req: Request): Promise<{ token: string | null; viewer: string | null; fromPath: boolean }> {
  const url = new URL(req.url);
  const inPath = /\/live-watch\/([^/]+)$/.exec(url.pathname)?.[1];
  if (inPath) {
    let token: string | null = null;
    try { token = decodeURIComponent(inPath); } catch { /* malformed escape: the uniform miss */ }
    return { token, viewer: null, fromPath: true };
  }
  const params = url.searchParams;
  const fromQuery = params.get("t");
  if (fromQuery) return { token: fromQuery, viewer: validViewer(params.get("v")), fromPath: false };
  if (req.method !== "POST") return { token: null, viewer: null, fromPath: false };
  const body = await req.json().catch(() => null) as { token?: unknown; v?: unknown } | null;
  return { token: typeof body?.token === "string" ? body.token : null, viewer: validViewer(body?.v), fromPath: false };
}

// PostgREST answers a missing table from its schema cache (PGRST205) and the
// database answers 42P01 — both mean the migration hasn't been applied.
const isMissingRelation = (err: { code?: string | null } | null) =>
  err?.code === "PGRST205" || err?.code === "42P01";

// Service role: live_runs and live_share_tokens have no anon-readable policy
// at all, by design. Built through a factory so `Admin` is inferred from the
// real call rather than createClient's default generics, which don't match it.
const makeAdmin = () => createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
type Admin = ReturnType<typeof makeAdmin>;

// Metrics only (docs/product-metrics.md): records that this page load saw this broadcast live. Never
// fails or delays a read beyond one RPC per (broadcast, page load) per isolate.
const noted = new Set<string>();
const NOTED_MAX = 10000;
let viewsUnavailable = false;

// The ledger path also asks for `accepts_cheers`, which may not be migrated yet: the select retries without it (docs/cheers.md).
const cheersColumn = optionalColumn("accepts_cheers");

async function noteView(admin: Admin, userId: string, startedAt: unknown, viewer: string | null): Promise<void> {
  if (!viewer || viewsUnavailable || typeof startedAt !== "string") return;
  const key = `${userId}|${startedAt}|${viewer}`;
  if (noted.has(key)) return;
  try {
    const { error } = await admin.rpc("live_broadcast_note_view", {
      p_user_id: userId, p_started_at: startedAt, p_viewer: viewer,
    });
    if (error?.code === "PGRST202") {
      viewsUnavailable = true;
      console.error("live-watch: live_broadcast_note_view missing — apply the live_broadcasts migration");
      return;
    }
    if (error) { console.error("live-watch: view not recorded", error.message); return; }
    if (noted.size >= NOTED_MAX) noted.clear();
    noted.add(key);
  } catch (err) {
    console.error("live-watch: view not recorded", err);
  }
}

// The one place a row becomes a response. Note the select list: user_id is NOT
// in it. Nothing that identifies the account may cross this boundary, and
// `share_public` is read to decide and then dropped.
async function serveRun(
  admin: Admin,
  by: { userId: string } | { legacyToken: string },
  viewer: string | null,
): Promise<Response> {
  // `share_public` is asked for ONLY on the ledger path. The legacy path must
  // not name it: in the deploy-before-migration window the column doesn't
  // exist, and a select that names it fails for BOTH branches — taking down
  // exactly the pre-v4 links this fallback exists to keep serving.
  const columns = "status, started_at, updated_at, points, stats";
  const { data, error } = await ("userId" in by
    ? cheersColumn.select(`${columns}, share_public`, (cols: string) =>
      admin.from("live_runs").select(cols).eq("user_id", by.userId).maybeSingle())
    : admin.from("live_runs").select(columns).eq("share_token", by.legacyToken).maybeSingle()
  );

  // 42703 = undefined_column: share_public (on the ledger path) or share_token
  // (on the legacy one) hasn't been migrated yet. Closed direction, as above.
  if (error?.code === "42703") {
    console.error("live-watch: live_runs column missing — apply the pending live-sharing migration");
    return notLive();
  }
  if (error) throw error;
  if (!data) return notLive();

  const { share_public, ...run } = data as Record<string, unknown>;
  // The per-run opt-in. A row opened by a pre-v4 client leaves it false, so an
  // older bundle's broadcast can never light up a link it knew nothing about.
  // The legacy path carries its own opt-in: the token is ON that row.
  if ("userId" in by && share_public !== true) return notLive();

  // Server-side expiry. `updated_at` is trigger-stamped, so this is real
  // server time on both sides of the comparison.
  const updated = Date.parse(String(run.updated_at));
  if (!Number.isFinite(updated) || Date.now() - updated > MAX_AGE_MS) return notLive();

  if ("userId" in by) await noteView(admin, by.userId, run.started_at, viewer);

  // An `ended` run IS returned, deliberately: someone watching the finish
  // should see "this run has ended" rather than the page blinking into
  // "nothing here". The row is deleted moments later and the link goes dark on
  // the next poll anyway.
  return json({ live: true, run });
}

// The body, or null past `max` bytes — counted as it streams, since a chunked
// request carries no Content-Length to check first.
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

type Row = Record<string, unknown>;
type Entry = { t: string; full: boolean; since: string | null };

// The batch read: several tokens, one request, one uniform answer per entry in request order. Summaries carry the head, not
// the trace (full only for wantsFull). Any failure fails the whole batch: one runner's error must never read as "not live".
// Detail: docs/live-sharing.md ("Following several runners").
async function serveBatch(admin: Admin, entries: Entry[], viewer: string | null): Promise<Response> {
  const tokens = validTokens(entries) as string[];
  const gate = { now: Date.now(), maxAgeMs: MAX_AGE_MS };
  const answers = () => entries.map(() => ({ live: false }));
  if (!tokens.length) return json({ runs: answers() });

  const claims = await admin.from("live_share_tokens").select("token, user_id, revoked_at").in("token", tokens);
  if (isMissingRelation(claims.error)) {
    console.error("live-watch: live_share_tokens missing — apply the standing-link migration");
    return json({ runs: answers() });
  }
  if (claims.error) throw claims.error;
  const claimed = new Map((claims.data ?? []).map(c => [String(c.token), c]));
  // Ledger rows decide existence: retired or orphaned is terminal, never legacy.
  const userOf = new Map<string, string>();
  for (const [token, c] of claimed) if (!c.revoked_at && c.user_id) userOf.set(token, String(c.user_id));
  const legacy = tokens.filter(t => !claimed.has(t));
  const userIds = [...new Set(userOf.values())];

  // Widened to string: supabase-js's select parser can't read `->-1`.
  const summary: string = "status, started_at, updated_at, stats, " + HEAD_COLUMNS;
  const rows = (data: unknown) => (data ?? []) as Row[];
  const byUser = new Map<string, Row>();
  if (userIds.length) {
    const { data, error } = await cheersColumn.select(`user_id, share_public, ${summary}`, (cols: string) =>
      admin.from("live_runs").select(cols).in("user_id", userIds));
    if (error) throw error;
    for (const r of rows(data)) byUser.set(String(r.user_id), r);
  }
  // Legacy path never names share_public (see serveRun).
  const byLegacy = new Map<string, Row>();
  if (legacy.length) {
    const { data, error } = await admin.from("live_runs").select(`share_token, ${summary}`).in("share_token", legacy);
    if (error) throw error;
    for (const r of rows(data)) byLegacy.set(String(r.share_token), r);
  }
  const rowFor = (t: string) => userOf.has(t) ? byUser.get(userOf.get(t)!) : byLegacy.get(t);

  // Second read, points only where an entry is owed a trace it doesn't have.
  const fullUsers = new Set<string>(), fullLegacy = new Set<string>();
  for (const e of entries) {
    const row = rowFor(e.t);
    if (!row || !wantsFull(e, row) || (e.since !== null && e.since === row.updated_at)) continue;
    if (userOf.has(e.t)) fullUsers.add(userOf.get(e.t)!); else fullLegacy.add(e.t);
  }
  const full = "status, started_at, updated_at, stats, points";
  const fullByUser = new Map<string, Row>(), fullByLegacy = new Map<string, Row>();
  if (fullUsers.size) {
    const { data, error } = await cheersColumn.select(`user_id, share_public, ${full}`, (cols: string) =>
      admin.from("live_runs").select(cols).in("user_id", [...fullUsers]));
    if (error) throw error;
    for (const r of rows(data)) fullByUser.set(String(r.user_id), r);
  }
  if (fullLegacy.size) {
    const { data, error } = await admin.from("live_runs").select(`share_token, ${full}`).in("share_token", [...fullLegacy]);
    if (error) throw error;
    for (const r of rows(data)) fullByLegacy.set(String(r.share_token), r);
  }

  const runs = entries.map(e => {
    if (!isValidShareToken(e.t)) return { live: false };
    const ledger = userOf.has(e.t);
    if (!ledger && claimed.has(e.t)) return { live: false };
    const row = rowFor(e.t);
    const fullRow = ledger ? fullByUser.get(userOf.get(e.t)!) : fullByLegacy.get(e.t);
    // share_public is read to decide and then dropped: answerEntry copies only
    // whitelisted fields, never user_id or share_token.
    return answerEntry(e, row, fullRow, { ...gate, requireShare: ledger });
  });
  const seen = new Map<string, unknown>();
  entries.forEach((e, i) => {
    const userId = userOf.get(e.t);
    if (userId && runs[i].live) seen.set(userId, byUser.get(userId)?.started_at);
  });
  await Promise.all([...seen].map(([userId, startedAt]) => noteView(admin, userId, startedAt, viewer)));
  return json({ runs });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    // A refusal here is the one response that is NOT uniform, and it must not
    // be: a viewer whose household hit the limit needs to know to wait rather
    // than believe the run ended.
    const limited = () => json({ error: "too many requests", code: "RATE_LIMIT" }, 429,
      { "Retry-After": String(Math.ceil(RATE_WINDOW_MS / 1000)) });

    // A batch is a POST whose body names `tokens`. The body is read as text
    // under a hard cap first: this endpoint takes anonymous POSTs.
    if (req.method === "POST") {
      const text = await readCapped(req, BATCH_MAX_BODY);
      if (text === null) return json({ error: "bad request" }, 400);
      if (text.includes('"tokens"')) {
        const entries = parseBatchBody(text) as Entry[] | null;
        if (!entries) return json({ error: "bad request" }, 400);
        // Budgeted per statement load, not per token: the token's entropy is the
        // control, and a race-day page on a shared NAT must not trip it.
        if (rateLimited(req, Math.max(1, Math.ceil(validTokens(entries).length / 5)))) return limited();
        return await serveBatch(makeAdmin(), entries, parseBatchViewer(text));
      }
      req = new Request(req.url, { method: "POST", headers: req.headers, body: text });
    }

    if (rateLimited(req)) return limited();

    const { token, viewer, fromPath } = await readToken(req);
    const res = await serveSingle(token, viewer);
    // Only a uniform 200 is shared: an error or a 429 must never be replayed to every spectator of the run.
    if (fromPath && res.status === 200) res.headers.set("Cache-Control", EDGE_CACHE);
    return res;
  } catch (err) {
    console.error("live-watch error", err);
    // Never leak the failure shape to an anonymous caller. The page treats a
    // 500 as "couldn't reach it" and keeps polling, which is the right
    // behaviour for a transient DB hiccup mid-run.
    return json({ error: "unavailable" }, 500);
  }
});

async function serveSingle(token: string | null, viewer: string | null): Promise<Response> {
  // Reject a malformed token before touching the database — a crawler walking
  // short strings costs us a regex, not a query. Same response as everything
  // else, so it stays indistinguishable from a well-formed miss.
  if (!isValidShareToken(token)) return notLive();

  const admin = makeAdmin();

  const claim = await admin
    .from("live_share_tokens")
    .select("user_id, revoked_at")
    .eq("token", token)
    .maybeSingle();

  // The ledger table may not exist yet (functions and migrations deploy separately on merge): answer "nothing live", not a
  // 500, which the page retries forever and leaves every shared link stuck in an error state.
  if (isMissingRelation(claim.error)) {
    console.error("live-watch: live_share_tokens missing — apply the standing-link migration");
    return notLive();
  }
  if (claim.error) throw claim.error;

  if (claim.data) {
    // Retired, or an account since deleted: terminal. NOT a fall-through to
    // the legacy column — see the header.
    if (claim.data.revoked_at || !claim.data.user_id) return notLive();
    return await serveRun(admin, { userId: String(claim.data.user_id) }, viewer);
  }

  // No ledger row at all: a link minted by a pre-v4 bundle, still within its
  // own run. Retire this branch (and revoke the column's write) once
  // min_supported_version clears the last bundle that mints one.
  return await serveRun(admin, { legacyToken: token! }, null);
}
