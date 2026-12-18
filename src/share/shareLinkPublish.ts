// The app's side of a card's public page (docs/share-link.md, "Level B"): publish, upload the preview,
// hand the link to the OS, and stop sharing. Never throws: every failure is a status the sheet words.
import { supabase } from "../supabase";
import { currentUserId } from "../db";
import { hasFeature } from "../features";
import { fetchGlobalFeatures, readPremiumState } from "../premium";
import { isNative } from "../native";
import { readPending, writePending } from "./pendingRemovals";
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

// null = the read failed (never "nothing shared"). `runId` reads only that run's cards.
export async function listMyCards(runId?: string): Promise<StoredCard[] | null> {
  try {
    let q = supabase.from("share_cards").select("token, run_id, style, created_at").is("revoked_at", null);
    if (runId) q = q.eq("run_id", runId);
    const { data, error } = await q.order("created_at", { ascending: false }).limit(LIVE_PER_USER);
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

// ── Removals that failed, kept on the device until they land (pendingRemovals.ts) ──

// A deleted run's pages: removed now, or remembered (for the sweep, which waits for no age) when that fails.
export async function removeRunCardsOrQueue(userId: string, runId: string): Promise<void> {
  if (await removeRunCards(runId)) return;
  const ids = readPending(userId);
  if (!ids.includes(runId)) writePending(userId, [...ids, runId]);
}

async function drainPending(userId: string): Promise<boolean> {
  const ids = readPending(userId);
  if (!ids.length) return true;
  const left: string[] = [];
  for (const id of ids) if (!(await removeRunCards(id, []))) left.push(id);
  // Re-read: a deletion made while this ran must not be overwritten.
  const added = readPending(userId).filter(id => !ids.includes(id));
  writePending(userId, [...left, ...added]);
  return left.length === 0;
}

export const SWEEP_MIN_AGE_MS = 24 * 3600 * 1000;

// Run ids whose cards outlive the run. The floor is the CARD's age (a day, so another device that has not synced
// the run yet is not mistaken for a deleted one); it does not know how long a run stayed unsynced.
export function orphanedRunIds(cards: StoredCard[], runIds: ReadonlySet<string>, now: number): string[] {
  const out = new Set<string>();
  for (const c of cards) {
    if (c.runId && !runIds.has(c.runId) && now - Date.parse(c.createdAt) > SWEEP_MIN_AGE_MS) out.add(c.runId);
  }
  return [...out];
}

// Only after the store is reconciled, with ids from the store cache (a half-loaded log would orphan everything).
// Pending removals first, no floor. True when nothing is left to retry.
export async function sweepOrphanedCards(runIds: ReadonlySet<string>, now = Date.now()): Promise<boolean> {
  const uid = currentUserId();
  let clean = uid ? await drainPending(uid) : true;
  const cards = await listMyCards();
  if (!cards) return false;
  for (const id of orphanedRunIds(cards, runIds, now)) if (!(await removeRunCards(id, []))) clean = false;
  return clean;
}

// ── The switch ──

let switchRead: { at: number; on: boolean } | null = null;
const SWITCH_TTL_MS = 5 * 60 * 1000;

// The global switch (app_config.share_links), or this account's `share_links` flag (profiles.features, or the
// global list) for the staged rollout. A failed read (or a project without the column yet) is off: the button never shows.
export async function shareLinksOn(): Promise<boolean> {
  if (switchRead && Date.now() - switchRead.at < SWITCH_TTL_MS) return switchRead.on;
  try {
    const { data, error } = await supabase.from("app_config").select("share_links").eq("id", 1).maybeSingle();
    let on = !error && data?.share_links === true;
    if (!on) {
      const uid = currentUserId();
      const [state, globalFeatures] = uid ? await Promise.all([readPremiumState(uid), fetchGlobalFeatures()]) : [null, []];
      on = hasFeature("share_links", { userFeatures: state?.features, globalFeatures });
    }
    if (!error) switchRead = { at: Date.now(), on };
    return on;
  } catch {
    return false;
  }
}

export const resetShareLinksSwitch = () => { switchRead = null; };
