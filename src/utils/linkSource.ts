// Which kind of link brought a new runner, counted once as an anonymous monthly total when
// onboarding completes. Computed in memory, nothing kept on the device: docs/link-source.md.
import { Capacitor, registerPlugin } from "@capacitor/core";
import { supabase } from "../supabase";
import { isAndroid, isNative } from "../native";
import { peekJoinIntent, peekPlanIntent } from "./landingIntent";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import { linkTypeForSrc } from "../../supabase/functions/_shared/storeRedirect.mjs";

// A new link type is a migration: the table's check lists these.
export const LINK_TYPES = ["invite", "live", "share_card", "flyer", "other", "none"] as const;
export type LinkType = (typeof LINK_TYPES)[number];

// Play keeps the referrer 90 days and shows it to every account on the phone.
export const LINK_MAX_AGE_SEC = 30 * 24 * 3600;
export const REFERRER_READ_CAP_MS = 5000;
const MAX_REFERRER = 512;

export function linkFromReferrer(referrer: unknown, installBeginSec: unknown, nowMs = Date.now()): LinkType {
  if (typeof referrer !== "string" || typeof installBeginSec !== "number" || !Number.isFinite(installBeginSec)) return "none";
  if (nowMs / 1000 - installBeginSec > LINK_MAX_AGE_SEC) return "none";
  if (!referrer.trim()) return "none";
  let params: URLSearchParams;
  try { params = new URLSearchParams(referrer.slice(0, MAX_REFERRER)); } catch { return "other"; }
  const source = params.get("utm_source") ?? "";
  const medium = params.get("utm_medium") ?? "";
  if (medium === "organic" || source === "google-play") return "none";
  if (medium === "watch_page") return "live";
  if (medium === "qr") return linkTypeForSrc(source) as LinkType;
  return "other";
}

type InstallReferrerNative = { read: () => Promise<{ referrer?: string; installBeginSec?: number }> };
const InstallReferrer = registerPlugin<InstallReferrerNative>("InstallReferrer");

// Null when it can't be measured (not Android, a shell without the plugin, no Play, a timeout).
export async function readAndroidLink(): Promise<LinkType | null> {
  if (!isAndroid || !Capacitor.isPluginAvailable("InstallReferrer")) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const cap = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), REFERRER_READ_CAP_MS); });
    const r = await Promise.race([InstallReferrer.read(), cap]);
    return r ? linkFromReferrer(r.referrer, r.installBeginSec) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Web: the stash the visitor made by tapping a button on a public page, read and never written.
export function landingLinkType(): LinkType {
  if (peekJoinIntent()) return "invite";
  if (peekPlanIntent()) return "live";
  return "none";
}

// Best-effort: a failed count is dropped, never retried or surfaced.
export function countLinkSource(link: LinkType) {
  try {
    void supabase.rpc("signup_link_count", { p_link: link })
      .then(({ error }) => { if (error) console.warn("signup_link_count failed", error.message); }, () => {});
  } catch {
    /* counting must never break onboarding */
  }
}

// Never awaited by the caller: Android's read finishes after the wizard has gone. iPhone is unmeasured.
export function countSignupLink(webLink: LinkType | null) {
  try {
    if (isAndroid) void readAndroidLink().then((l) => { if (l) countLinkSource(l); }, () => {});
    else if (!isNative && webLink) countLinkSource(webLink);
  } catch {
    /* counting must never break onboarding */
  }
}
