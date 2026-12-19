// The invite page's side of running it together (docs/race-group.md). A standalone leaf like
// src/live/shareLink.ts: it must never import src/supabase.ts, so the public chunk stays small and
// reads no session. The read is a plain POST with the anon key, the token in the body.

import type { TFunction } from "i18next";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config";
import { shareOrigin } from "./live/shareLink";
import { fmt } from "./utils/format";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as sharedRaceGroup from "../supabase/functions/_shared/raceGroup.mjs";

export const isGroupToken = (sharedRaceGroup as { isGroupToken: (v: unknown) => boolean }).isGroupToken;

export const JOIN_PATH_PREFIX = "/join/";

export type InviteRace = { name: string; date: string; distanceKm: number | null; city: string | null };
export type InvitePreview = { state: "ok" | "full"; editionId: string; race: InviteRace; inviter: string; count: number };

export type InviteResult =
  | { kind: "preview"; preview: InvitePreview }
  | { kind: "gone" }
  // The server or the connection failed: never a dead link (a different message to the visitor).
  | { kind: "error"; retryAfterMs?: number | undefined };

export const inviteUrl = (token: string, origin: string = shareOrigin()): string =>
  `${origin}${JOIN_PATH_PREFIX}${token}`;

// The token for a /join/<token> path (a trailing slash and a shouted token are tolerated), null for anything else, so main.tsx can branch before App mounts.
export function parseJoinToken(pathname: string): string | null {
  if (!pathname.startsWith(JOIN_PATH_PREFIX)) return null;
  const token = pathname.slice(JOIN_PATH_PREFIX.length).replace(/\/$/, "").toLowerCase();
  return isGroupToken(token) ? token : null;
}

function readPreview(raw: unknown): InviteResult {
  if (!raw || typeof raw !== "object") return { kind: "error" };
  const r = raw as Record<string, unknown>;
  if (r.state === "gone") return { kind: "gone" };
  const race = r.race as Record<string, unknown> | undefined;
  if ((r.state !== "ok" && r.state !== "full") || !race || typeof race.name !== "string" || typeof race.date !== "string"
    || typeof r.editionId !== "string" || typeof r.inviter !== "string" || typeof r.count !== "number") return { kind: "error" };
  return {
    kind: "preview",
    preview: {
      state: r.state, editionId: r.editionId, inviter: r.inviter, count: r.count,
      race: {
        name: race.name, date: race.date,
        distanceKm: typeof race.distanceKm === "number" ? race.distanceKm : null,
        city: typeof race.city === "string" ? race.city : null,
      },
    },
  };
}

// `open` only on the public page's first read: it is what the weekly opens counter counts.
export async function fetchInvitePreview(token: string, { open = false, signal }: { open?: boolean; signal?: AbortSignal | undefined } = {}): Promise<InviteResult> {
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/group-invite`, {
      method: "POST", ...(signal && { signal }),
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ t: token, ...(open ? { open: true } : {}) }),
    });
  } catch {
    return { kind: "error" };
  }
  if (res.status === 429) {
    const secs = Number(res.headers.get("Retry-After"));
    return { kind: "error", retryAfterMs: Number.isFinite(secs) && secs > 0 ? secs * 1000 : undefined };
  }
  // Not JSON is the SPA fallback answering for a missing origin: an outage, never a dead link.
  if (!res.ok || !res.headers.get("Content-Type")?.includes("json")) return { kind: "error" };
  return readPreview(await res.json().catch(() => null));
}

export const inviteMessage = (t: TFunction, race: { name: string; date: string }, url: string): string =>
  t("races.group.invite.message", { race: race.name, date: fmt.date(race.date), url });
