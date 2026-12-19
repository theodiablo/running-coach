// The public card page's one read: POST /c with the anon key, the token in the body. A standalone leaf like
// src/raceGroupInvite.ts (this chunk imports no src/supabase.ts, no session). Detail: docs/share-link.md, "Level B".

import { PLAY_STORE_URL, TESTFLIGHT_BETA_URL, WEB_APP_ORIGIN } from "../constants";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../config";
import { validatePublicCard } from "../share/publicCard";
import type { PublicCard } from "../share/publicCard";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as sharedCard from "../../supabase/functions/_shared/shareCard.mjs";

const isCleanString = (sharedCard as { isCleanString: (s: unknown) => boolean }).isCleanString;

export type CardResult =
  | { kind: "card"; card: PublicCard }
  | { kind: "gone" }
  // The server, the connection or the data failed: never a dead link (a different message to the visitor).
  | { kind: "error" };

const TITLE_MAX = 160;

// `c` adds the verified race title the validator refuses in a stored card: take it off, validate, put it back clean.
export function readCard(raw: unknown): CardResult {
  if (!raw || typeof raw !== "object") return { kind: "error" };
  const r = raw as Record<string, unknown>;
  if (r.status === "gone") return { kind: "gone" };
  if (r.status !== "ok" || !r.card || typeof r.card !== "object") return { kind: "error" };
  const served = r.card as Record<string, unknown>;
  const model = served.model as { header?: { title?: unknown } } | undefined;
  const title = served.style === "week" ? model?.header?.title : undefined;
  let bare: unknown = served;
  if (title !== undefined && model?.header) {
    const header = { ...model.header };
    delete header.title;
    bare = { ...served, model: { ...model, header } };
  }
  const v = validatePublicCard(bare);
  if (!v.ok) return { kind: "error" };
  const card = v.card;
  if (typeof title === "string" && title && title.length <= TITLE_MAX && isCleanString(title) && card.style === "week" && card.model.header.kind === "race") {
    card.model.header.title = title;
  }
  return { kind: "card", card };
}

const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" };
const endpoint = () => `${SUPABASE_URL}/functions/v1/c`;

// `open` only on the first read: it is what the weekly opens counter counts.
export async function fetchCard(token: string, { open = false, signal }: { open?: boolean; signal?: AbortSignal | undefined } = {}): Promise<CardResult> {
  let res: Response;
  try {
    res = await fetch(endpoint(), { method: "POST", ...(signal && { signal }), headers, body: JSON.stringify({ t: token, ...(open ? { open: true } : {}) }) });
  } catch {
    return { kind: "error" };
  }
  // Not JSON is the SPA fallback answering for a missing origin: an outage, never a dead link.
  if (!res.ok || !res.headers.get("Content-Type")?.includes("json")) return { kind: "error" };
  return readCard(await res.json().catch(() => null));
}

// The answer is always 202 and says nothing about whether the card was live.
export async function reportCard(token: string): Promise<boolean> {
  try {
    const res = await fetch(endpoint(), { method: "POST", headers, body: JSON.stringify({ t: token, report: true }) });
    return res.status === 202;
  } catch {
    return false;
  }
}

export type CardTarget = "play" | "ios" | "web";

// Store and web buttons go through /get (an anonymous count; `share-*` files as share_card, docs/link-source.md),
// never carrying the token. /get exists on the production origin only; elsewhere the link goes direct.
export function cardGetLink(to: CardTarget, origin = typeof window === "undefined" ? "" : window.location.origin): string {
  if (origin === WEB_APP_ORIGIN) return `/get?src=share-page-${to}&to=${to}`;
  const utm = "utm_source=share_page&utm_medium=card_page";
  return to === "play" ? `${PLAY_STORE_URL}&${utm}` : to === "ios" ? TESTFLIGHT_BETA_URL : `/?${utm}`;
}
