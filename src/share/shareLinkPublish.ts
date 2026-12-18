// The app's side of a card's public page (docs/share-link.md, "Level B"): publish, upload the preview,
// hand the link to the OS, and stop sharing. Never throws: every failure is a status the sheet words.
import { supabase } from "../supabase";
import { isNative } from "../native";
import { shareOrigin } from "../live/shareLink";
import { shareText } from "./shareLinkText";
import type { ShareTextResult } from "./shareLinkText";
import { fmt, ymd } from "../utils/format";
import { validatePublicCard } from "./publicCard";
import type { PublicCard } from "./publicCard";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as sharedCard from "../../supabase/functions/_shared/shareCard.mjs";

export const { CREATED_PER_DAY, LIVE_PER_USER } = sharedCard as { CREATED_PER_DAY: number; LIVE_PER_USER: number };

export type LimitWhich = "day" | "total" | "global";
export type PublishResult =
  | { status: "ok"; token: string }
  | { status: "limit"; which: LimitWhich }
  | { status: "invalid" | "off" | "unavailable" };

// Native waits this long for the upload after the token before opening the sheet (a late preview is the generic one).
export const NATIVE_UPLOAD_WAIT_MS = 1500;
const CALL_TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 1000;
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

export const cardUrl = (token: string, origin: string = shareOrigin()) => `${origin}/c/${token}`;

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

type Reply = { status?: unknown; token?: unknown; which?: unknown };

// null = the server or the connection failed. 400 and 413 are the function's own "invalid".
async function call(body: Blob | Record<string, unknown>, headers?: Record<string, string>): Promise<Reply | null> {
  try {
    const { data, error } = await supabase.functions.invoke("share-card-publish", { body, headers, timeout: CALL_TIMEOUT_MS });
    if (error) {
      const code = (error as { context?: { status?: number } }).context?.status;
      return code === 400 || code === 413 ? { status: "invalid" } : null;
    }
    return data && typeof data === "object" && typeof (data as Reply).status === "string" ? data as Reply : null;
  } catch {
    return null;
  }
}

export async function publishCard(runId: string, card: PublicCard): Promise<PublishResult> {
  const v = validatePublicCard(card);
  if (!v.ok) return { status: "invalid" };
  const r = await call({ action: "publish", runId, card: v.card });
  if (!r) return { status: "unavailable" };
  if (r.status === "ok") return typeof r.token === "string" && TOKEN_RE.test(r.token) ? { status: "ok", token: r.token } : { status: "unavailable" };
  if (r.status === "limit") return { status: "limit", which: r.which === "total" || r.which === "global" ? r.which : "day" };
  if (r.status === "invalid" || r.status === "off") return { status: r.status };
  return { status: "unavailable" };
}

// One retry, only for a failure that may pass; the page lives on with the generic preview if it doesn't.
export async function uploadCardImage(token: string, png: Blob): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await call(png, { "x-card-token": token });
    if (r?.status === "ok") return true;
    if (r) return false;
    await sleep(RETRY_DELAY_MS);
  }
  return false;
}

export type LinkShare =
  | { status: "published"; token: string; url: string; share: ShareTextResult }
  | { status: "limit"; which: LimitWhich }
  | { status: "invalid" | "off" | "unavailable" };

// Publish, then the OS sheet with the URL. Native opens it when the upload lands or NATIVE_UPLOAD_WAIT_MS after
// the token. The web never awaits the upload (Safari's tap activation would expire): a refused share is
// "blocked" and the sheet offers the second tap, `shareText` again on a live tap.
export async function shareCardLink({ runId, card, image }: { runId: string; card: PublicCard; image: Blob }): Promise<LinkShare> {
  const published = await publishCard(runId, card);
  if (published.status !== "ok") return published;
  const url = cardUrl(published.token);
  const upload = uploadCardImage(published.token, image);
  if (isNative) await Promise.race([upload, sleep(NATIVE_UPLOAD_WAIT_MS)]);
  const shared = await shareText({ text: url, url });
  // On the web a failed copy after an await is the lost activation too.
  const share = !isNative && shared === "failed" ? "blocked" : shared;
  return { status: "published", token: published.token, url, share };
}

// ── What the runner has shared ──

export type StoredCard = { token: string; runId: string | null; style: string; createdAt: string };

export const cardWhen = (c: StoredCard) => fmt.date(ymd(new Date(c.createdAt)));

// null = the read failed (never "nothing shared").
export async function listMyCards(): Promise<StoredCard[] | null> {
  try {
    const { data, error } = await supabase.from("share_cards").select("token, run_id, style, created_at").is("revoked_at", null)
      .order("created_at", { ascending: false }).limit(LIVE_PER_USER);
    if (error || !data) return null;
    return data.map(r => ({ token: String(r.token), runId: typeof r.run_id === "string" ? r.run_id : null, style: String(r.style), createdAt: String(r.created_at) }));
  } catch {
    return null;
  }
}

const done = async (body: Record<string, unknown>) => (await call(body))?.status === "ok";
export const removeCard = (token: string) => done({ action: "remove", token });
export const removeAllCards = () => done({ action: "remove_all" });

// The run's cards go with it: best effort, retried a few times; the sweep below is the net.
export async function removeRunCards(runId: string, delaysMs: number[] = [2000, 8000]): Promise<boolean> {
  for (let i = 0; ; i++) {
    if (await done({ action: "remove_run", runId })) return true;
    if (i >= delaysMs.length) return false;
    await sleep(delaysMs[i]);
  }
}

export const SWEEP_MIN_AGE_MS = 24 * 3600 * 1000;

// Run ids whose cards outlive the run: older than a day (another device may not have synced the run yet).
export function orphanedRunIds(cards: StoredCard[], runIds: ReadonlySet<string>, now: number): string[] {
  const out = new Set<string>();
  for (const c of cards) {
    if (c.runId && !runIds.has(c.runId) && now - Date.parse(c.createdAt) > SWEEP_MIN_AGE_MS) out.add(c.runId);
  }
  return [...out];
}

// Only after the store is reconciled (a half-loaded log would orphan everything). True when nothing is left to retry.
export async function sweepOrphanedCards(runIds: ReadonlySet<string>, now = Date.now()): Promise<boolean> {
  const cards = await listMyCards();
  if (!cards) return false;
  let clean = true;
  for (const id of orphanedRunIds(cards, runIds, now)) if (!(await removeRunCards(id, []))) clean = false;
  return clean;
}

// ── The switch ──

let switchRead: { at: number; on: boolean } | null = null;
const SWITCH_TTL_MS = 5 * 60 * 1000;

// app_config.share_links; a failed read (or a project without the column yet) is off, so the button never shows.
export async function shareLinksOn(): Promise<boolean> {
  if (switchRead && Date.now() - switchRead.at < SWITCH_TTL_MS) return switchRead.on;
  try {
    const { data, error } = await supabase.from("app_config").select("share_links").eq("id", 1).maybeSingle();
    if (error) return false;
    switchRead = { at: Date.now(), on: data?.share_links === true };
    return switchRead.on;
  } catch {
    return false;
  }
}

export const resetShareLinksSwitch = () => { switchRead = null; };
