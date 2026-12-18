// The /unsubscribe/<token> page's side of the news email opt-out (docs/email.md). A standalone leaf like
// src/raceGroupInvite.ts: no src/supabase.ts and no session; a plain POST with the anon key, the token in the body.

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as shared from "../../supabase/functions/_shared/emailPrefs.mjs";

export const isUnsubToken = (shared as { isUnsubToken: (v: unknown) => boolean }).isUnsubToken;

export const UNSUBSCRIBE_PATH_PREFIX = "/unsubscribe/";

export type UnsubAction = "status" | "unsubscribe" | "resubscribe";
// `error`: the server or the connection failed, never a dead link (a different message to the visitor).
export type UnsubState = "subscribed" | "unsubscribed" | "gone" | "error";

// The token for an /unsubscribe/<token> path (a trailing slash and a shouted token are tolerated), null otherwise.
export function parseUnsubscribeToken(pathname: string): string | null {
  if (!pathname.startsWith(UNSUBSCRIBE_PATH_PREFIX)) return null;
  const token = pathname.slice(UNSUBSCRIBE_PATH_PREFIX.length).replace(/\/$/, "").toLowerCase();
  return isUnsubToken(token) ? token : null;
}

export async function postUnsubscribe(token: string, action: UnsubAction): Promise<UnsubState> {
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/email-unsubscribe`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ t: token, action }),
    });
  } catch {
    return "error";
  }
  // Not JSON is the SPA fallback answering for a missing origin: an outage, never a dead link.
  if (!res.ok || !res.headers.get("Content-Type")?.includes("json")) return "error";
  const body = await res.json().catch(() => null) as { state?: unknown } | null;
  const state = body?.state;
  return state === "subscribed" || state === "unsubscribed" || state === "gone" ? state : "error";
}
