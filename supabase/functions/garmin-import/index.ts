// garmin-import: server side of the Garmin Connect import (OAuth secret and tokens never reach the client). Actions: status,
// exchange, sync (one page of webhook-staged workouts), ack (drop saved ones), disconnect. Data arrives by PUSH into
// garmin-webhook, so nothing here lists activities. Dormant until GARMIN_CLIENT_ID/SECRET are set. docs/integrations-garmin.md.

import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";

const GARMIN_CLIENT_ID = Deno.env.get("GARMIN_CLIENT_ID");
const GARMIN_CLIENT_SECRET = Deno.env.get("GARMIN_CLIENT_SECRET");
const hasGarminCreds = Boolean(GARMIN_CLIENT_ID && GARMIN_CLIENT_SECRET);

// Garmin's OAuth2 PKCE specification.
const TOKEN_URL = Deno.env.get("GARMIN_TOKEN_URL") || "https://connectapi.garmin.com/di-oauth2-service/oauth/token";
const API = "https://apis.garmin.com/wellness-api/rest";
const USER_ID_URL = `${API}/user/id`;
const PERMISSIONS_URL = `${API}/user/permissions`;
const REGISTRATION_URL = `${API}/user/registration`;
// Enterprise access only; Starter answers it with a refusal, which is logged and ignored.
const BACKFILL_URL = `${API}/backfill/activityDetails`;
const BACKFILL_DAYS = Number(Deno.env.get("GARMIN_BACKFILL_DAYS") || 30);
const BACKFILL_CHUNK_DAYS = 30;

const DAY_MS = 24 * 3600_000;
// The spec asks for 600 s or more of slack before expiry.
const REFRESH_MARGIN_MS = 15 * 60_000;
// Detail payloads carry the whole trace, so pages stay small enough for the client's fetch timeout.
const PAGE_MAX = 10;
// A summary usually lands a little before its details; hold it so the run imports with its map.
const SUMMARY_GRACE_MS = 2 * 3600_000;
const STAGED_TTL_MS = 60 * DAY_MS;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type ConnectionRow = {
  external_user_id: string; // Garmin API userId
  access_token: string;
  refresh_token: string | null;
  expires_at: string | null;
  sync_state: Record<string, unknown> | null;
};
const ROW_COLS = "external_user_id, access_token, refresh_token, expires_at, sync_state";

type TokenBody = { access_token?: string; refresh_token?: string; expires_in?: number };

async function tokenRequest(params: Record<string, string>): Promise<TokenBody> {
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json" },
      body: new URLSearchParams({ client_id: GARMIN_CLIENT_ID!, client_secret: GARMIN_CLIENT_SECRET!, ...params }),
    });
  } catch {
    throw new Error("garmin token endpoint unreachable");
  }
  const body = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) {
    const code = typeof body.error === "string" ? body.error : "unknown";
    const err = new Error(`garmin token request failed: ${res.status} ${code}`);
    (err as Error & { oauthError?: string; status?: number }).oauthError = code;
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return body as TokenBody;
}

const expiresAt = (tok: TokenBody) => new Date(Date.now() + (Number(tok.expires_in) || 86400) * 1000).toISOString();

// Garmin rotates the refresh token on every refresh, so two concurrent refreshes race: the loser's invalid_grant is re-read
// before being treated as a revoked grant, and the write is a compare-and-swap on the token refreshed from (as suunto-import).
async function getFreshToken(
  admin: SupabaseClient, userId: string, row: ConnectionRow, force = false,
): Promise<{ token: string } | "reauth"> {
  if (!row.refresh_token || !row.expires_at) return { token: row.access_token };
  if (!force && Date.parse(row.expires_at) - Date.now() > REFRESH_MARGIN_MS) return { token: row.access_token };

  const attempted = row.refresh_token;
  let tok: TokenBody;
  try {
    tok = await tokenRequest({ grant_type: "refresh_token", refresh_token: attempted });
  } catch (err) {
    const e = err as Error & { oauthError?: string; status?: number };
    // A revoked grant flags the user; invalid_client (a bad secret) would otherwise flag everyone.
    if (e.oauthError !== "invalid_grant" && (e.status !== 400 || e.oauthError === "invalid_client")) throw err;
    const { data, error: connErr } = await admin.from("integration_connections")
      .select(ROW_COLS).eq("user_id", userId).eq("provider", "garmin").maybeSingle();
    if (connErr) throw connErr;
    const current = data as ConnectionRow | null;
    if (current?.refresh_token && current.refresh_token !== attempted) {
      return await getFreshToken(admin, userId, current, force);
    }
    // Compare-and-swap: a concurrent refresh that already rotated the token must not be flagged.
    const { error: flagErr } = await admin.from("integration_connections")
      .update({ sync_state: { ...(current?.sync_state || {}), needs_reauth: true }, updated_at: new Date().toISOString() })
      .eq("user_id", userId).eq("provider", "garmin").eq("refresh_token", attempted);
    if (flagErr) throw flagErr;
    return "reauth";
  }
  if (!tok.access_token) throw new Error("garmin refresh returned no access token");
  const { error: saveErr } = await admin.from("integration_connections").update({
    access_token: tok.access_token,
    refresh_token: tok.refresh_token || attempted,
    expires_at: expiresAt(tok),
    updated_at: new Date().toISOString(),
  }).eq("user_id", userId).eq("provider", "garmin").eq("refresh_token", attempted);
  // The token in hand still works for this call; a lost rotation surfaces later as a reauth.
  if (saveErr) console.error("garmin-import refresh save failed", saveErr.message);
  return { token: tok.access_token };
}

const bearer = (token: string, init: RequestInit = {}) =>
  ({ ...init, headers: { ...(init.headers || {}), "Authorization": `Bearer ${token}`, "Accept": "application/json" } });

// Request backfill windows, newest first; results arrive later through garmin-webhook like any push.
async function requestBackfill(token: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const floor = now - Math.max(0, BACKFILL_DAYS) * 86400;
  for (let end = now; end > floor; end -= BACKFILL_CHUNK_DAYS * 86400) {
    const start = Math.max(floor, end - BACKFILL_CHUNK_DAYS * 86400);
    const url = `${BACKFILL_URL}?summaryStartTimeInSeconds=${start}&summaryEndTimeInSeconds=${end}`;
    try {
      const res = await fetch(url, bearer(token));
      console.log("garmin-import backfill", res.status);
      // 403: no HISTORICAL_DATA_EXPORT or a Starter app; 409: already requested. Neither improves with more windows.
      if (res.status === 403 || res.status === 401) return;
    } catch {
      console.warn("garmin-import backfill unreachable");
      return;
    }
  }
}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const inBackground = (p: Promise<unknown>) => {
  const settled = p.catch(err => console.error("garmin-import background", (err as Error)?.message ?? String(err)));
  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(settled);
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const payload = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = typeof payload.action === "string" ? payload.action : "status";

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "unauthorized" }, 401);
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: auth } = await userClient.auth.getUser();
    const user = auth?.user;
    if (!user) return json({ error: "unauthorized" }, 401);

    if (!hasGarminCreds) return json({ skipped: "garmin not configured", connected: false });

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const loadRow = async (): Promise<ConnectionRow | null> => {
      const { data, error: connErr } = await admin.from("integration_connections")
        .select(ROW_COLS).eq("user_id", user.id).eq("provider", "garmin").maybeSingle();
      if (connErr) throw connErr;
      return data as ConnectionRow | null;
    };
    const dropAll = async () => {
      // Staged traces first: a failure after it still leaves the row to retry the disconnect from.
      const { error: stagedErr } = await admin.from("integration_staged_workouts").delete().eq("user_id", user.id).eq("provider", "garmin");
      if (stagedErr) throw stagedErr;
      const { error: connErr } = await admin.from("integration_connections").delete().eq("user_id", user.id).eq("provider", "garmin");
      if (connErr) throw connErr;
    };

    if (action === "status") {
      const row = await loadRow();
      return json({ connected: !!row && !row.sync_state?.needs_reauth });
    }

    if (action === "disconnect") {
      const row = await loadRow();
      // Garmin requires this call whenever the app offers its own disconnect.
      if (row) {
        try {
          const fresh = await getFreshToken(admin, user.id, row);
          if (fresh !== "reauth") {
            const res = await fetch(REGISTRATION_URL, bearer(fresh.token, { method: "DELETE" }));
            console.log("garmin-import deregister", res.status);
          }
        } catch { /* the local disconnect still proceeds */ }
      }
      await dropAll();
      return json({ ok: true });
    }

    if (action === "ack") {
      const stagedKeys = Array.isArray(payload.stagedKeys)
        ? (payload.stagedKeys as unknown[]).map(String).filter(Boolean).slice(0, 500) : [];
      if (stagedKeys.length) {
        const { error } = await admin.from("integration_staged_workouts").delete()
          .eq("user_id", user.id).eq("provider", "garmin").in("external_key", stagedKeys);
        if (error) throw error;
      }
      return json({ ok: true });
    }

    if (action === "exchange") {
      const code = typeof payload.code === "string" ? payload.code : "";
      const redirectUri = typeof payload.redirectUri === "string" ? payload.redirectUri : "";
      const codeVerifier = typeof payload.codeVerifier === "string" ? payload.codeVerifier : "";
      // PKCE is mandatory at Garmin: no verifier, no token.
      if (!code || !redirectUri || !codeVerifier) return json({ error: "code, redirectUri and codeVerifier are required" }, 400);
      const tok = await tokenRequest({
        grant_type: "authorization_code", code, code_verifier: codeVerifier, redirect_uri: redirectUri,
      });
      if (!tok.access_token) throw new Error("garmin exchange returned no access token");

      const idRes = await fetch(USER_ID_URL, bearer(tok.access_token));
      const idBody = await idRes.json().catch(() => ({})) as { userId?: unknown };
      const garminUserId = idBody.userId != null ? String(idBody.userId) : "";
      if (!idRes.ok || !garminUserId) throw new Error(`garmin user id failed: ${idRes.status}`);

      let permissions: string[] = [];
      try {
        const pRes = await fetch(PERMISSIONS_URL, bearer(tok.access_token));
        const pBody = await pRes.json().catch(() => null);
        if (Array.isArray(pBody)) permissions = pBody.map(String);
      } catch { /* unknown: assume granted and let the permissions webhook correct it */ }
      const canExport = !permissions.length || permissions.includes("ACTIVITY_EXPORT");
      console.log("garmin-import exchange permissions", permissions.join(",") || "unknown");

      const existing = await loadRow();
      if (existing && existing.external_user_id !== garminUserId) {
        const { error: ownErr } = await admin.from("integration_staged_workouts").delete().eq("user_id", user.id).eq("provider", "garmin");
        if (ownErr) throw ownErr;
      }
      // One Garmin account feeds one app account: the newest link wins, or every push would fan out to all of them.
      const { data: others, error: othersErr } = await admin.from("integration_connections").delete()
        .eq("provider", "garmin").eq("external_user_id", garminUserId).neq("user_id", user.id).select("user_id");
      if (othersErr) throw othersErr;
      const otherIds = (others || []).map((r: { user_id: string }) => r.user_id);
      if (otherIds.length) {
        // Logged, not thrown: the caller's link still completes, and the webhook's TTL sweep expires what's left.
        const { error: stagedErr } = await admin.from("integration_staged_workouts").delete()
          .eq("provider", "garmin").in("user_id", otherIds);
        if (stagedErr) console.error("garmin-import exchange staged cleanup failed", stagedErr.message);
        console.log(`garmin-import exchange unlinked ${otherIds.length} older link(s)`);
      }
      const { error } = await admin.from("integration_connections").upsert({
        user_id: user.id,
        provider: "garmin",
        external_user_id: garminUserId,
        access_token: tok.access_token,
        refresh_token: tok.refresh_token || null,
        expires_at: expiresAt(tok),
        sync_cursor: 0,
        sync_state: canExport ? { permissions } : { permissions, needs_reauth: true },
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      if (!canExport) return json({ connected: false, missingPermission: "ACTIVITY_EXPORT" });
      inBackground(requestBackfill(tok.access_token));
      return json({ connected: true });
    }

    if (action === "sync") {
      const row = await loadRow();
      if (!row) return json({ connected: false, workouts: [] });
      if (row.sync_state?.needs_reauth) return json({ connected: false, reauth: true, workouts: [] });
      // Keep the grant alive for deregistration and backfill: refresh tokens lapse after ~90 unused days.
      const after = typeof payload.after === "string" ? payload.after : "";
      // Once per scan (its first page), so a multi-page scan never races its own refresh.
      if (!after) inBackground(getFreshToken(admin, user.id, row));

      const knownKeys = new Set(Array.isArray(payload.knownKeys) ? (payload.knownKeys as unknown[]).map(String) : []);

      await admin.from("integration_staged_workouts").delete()
        .eq("user_id", user.id).eq("provider", "garmin")
        .lt("created_at", new Date(Date.now() - STAGED_TTL_MS).toISOString());

      // Keyset pagination: the client acks only after saving, so offset-free paging is what lets it read past a page.
      let q = admin.from("integration_staged_workouts")
        .select("external_key, payload, created_at")
        .eq("user_id", user.id).eq("provider", "garmin")
        .order("external_key", { ascending: true })
        .limit(PAGE_MAX + 1);
      if (after) q = q.gt("external_key", after);
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data || []) as { external_key: string; payload: Record<string, unknown> | null; created_at: string }[];
      const page = rows.slice(0, PAGE_MAX);

      const known: string[] = [];
      const workouts: Record<string, unknown>[] = [];
      let held = 0;
      for (const r of page) {
        if (knownKeys.has(r.external_key)) { known.push(r.external_key); continue; }
        if (!r.payload) { known.push(r.external_key); continue; }
        if (!r.payload.detail && Date.now() - Date.parse(r.created_at) < SUMMARY_GRACE_MS) { held++; continue; }
        workouts.push({ ...r.payload, key: r.external_key });
      }
      // Already in the user's log: nothing to confirm, drop them now.
      if (known.length) {
        await admin.from("integration_staged_workouts").delete()
          .eq("user_id", user.id).eq("provider", "garmin").in("external_key", known);
      }
      console.log(`garmin-import sync page=${page.length} offered=${workouts.length} held=${held} known=${known.length}`);
      return json({
        connected: true,
        workouts,
        next: page.length ? page[page.length - 1].external_key : after,
        hasMore: rows.length > PAGE_MAX,
      });
    }

    return json({ error: "unknown action" }, 400);
  } catch (err) {
    console.error("garmin-import error", (err as { message?: string } | null)?.message ?? String(err));
    return json({ error: "internal" }, 200);
  }
});
