// get, pure half: which store a scanning device goes to, and whether the hit is
// counted. Vitest covers it (src/utils/storeRedirect.test.ts,
// which also pins these URLs to src/constants.ts). docs/store-redirect.md.

export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=solutions.camboulive.run";
// TestFlight until the App Store listing exists; then the listing, and set
// APP_STORE_PROVIDER_TOKEN so App Store Connect attributes each campaign.
export const IOS_URL = "https://testflight.apple.com/join/T73yu15A";
export const APP_STORE_PROVIDER_TOKEN = "";
export const WEB_URL = "https://run.camboulive.solutions/";

// iPadOS 13+ Safari claims to be a Mac, so those iPads land on the web page.
export function classifyDevice(ua: unknown): "android" | "ios" | "other" {
  const s = String(ua ?? "");
  if (/android/i.test(s)) return "android";
  if (/iphone|ipad|ipod/i.test(s)) return "ios";
  return "other";
}

// Link-preview fetchers and scripts get redirected like anyone but never counted.
export function isBot(ua: unknown): boolean {
  const s = String(ua ?? "").replace(/cubot/gi, ""); // a phone brand, not a crawler
  return !s || /bot\b|crawl|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|curl|wget|python|headless/i.test(s);
}

export function normalizeSrc(src: unknown): string {
  return String(src ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) || "none";
}

// The watch page's buttons send src=watch-<placement>-<play|ios|web> and an explicit "to";
// "to" decides the target, the slug's target is only a label. docs/watch-cta.md.
export const WATCH_PREFIX = "watch-";
export const WATCH_PLACEMENTS = ["idle", "live", "ended", "sheet", "footer"];
// What each explicit "to" builds; the visitor's own device stays in the count.
const TARGETS: Record<string, "android" | "ios" | "other"> = { play: "android", ios: "ios", web: "other" };
const watchUtm = (placement: string | null): string =>
  `utm_source=live_share&utm_medium=watch_page&utm_campaign=race_link${placement ? `&utm_content=${placement}` : ""}`;

// auto (anything unknown too) routes by the visitor's device, as the printed flyers always have.
export function normalizeTo(to: unknown): string {
  const v = String(to ?? "").toLowerCase();
  return Object.hasOwn(TARGETS, v) ? v : "auto";
}

export function parseWatchSlug(src: string): { placement: string } | null {
  const m = /^watch-([a-z]+)-(play|ios|web)$/.exec(src);
  return m && WATCH_PLACEMENTS.includes(m[1]!) ? { placement: m[1]! } : null;
}

// Only this one value ever rides on to the web target.
export const normalizeStart = (start: unknown): "plan" | null => (String(start ?? "") === "plan" ? "plan" : null);

export function targetFor(platform: string, src: string, opts: { start?: boolean } = {}): string {
  const watch = src.startsWith(WATCH_PREFIX);
  const slug = watch ? parseWatchSlug(src) : null;
  const campaign = `utm_source=${src}&utm_medium=qr`;
  const tags = watchUtm(slug?.placement ?? null);
  const startQs = opts.start ? "&start=plan" : "";
  if (platform === "android") {
    // The watch tags stay on the listing URL (the series Play Console holds); referrer= is what the app reads back.
    return watch
      ? `${PLAY_STORE_URL}&${tags}&referrer=${encodeURIComponent(`utm_source=${src}&utm_medium=watch_page`)}`
      : `${PLAY_STORE_URL}&referrer=${encodeURIComponent(campaign)}`;
  }
  if (platform === "ios") {
    return APP_STORE_PROVIDER_TOKEN && IOS_URL.startsWith("https://apps.apple.com/")
      ? `${IOS_URL}${IOS_URL.includes("?") ? "&" : "?"}pt=${APP_STORE_PROVIDER_TOKEN}&ct=${src}&mt=8`
      : IOS_URL;
  }
  return `${WEB_URL}?${watch ? tags : campaign}${startQs}`;
}

export function routeScan({ method, userAgent, src, to, start }: {
  method?: string;
  userAgent?: unknown;
  src?: unknown;
  to?: unknown;
  start?: unknown;
}): { platform: string; src: string; location: string; count: boolean } {
  const device = classifyDevice(userAgent);
  const tag = normalizeSrc(src);
  const explicit = normalizeTo(to);
  const target = explicit === "auto" ? device : TARGETS[explicit]!;
  return {
    platform: device,
    src: tag,
    location: targetFor(target, tag, { start: target === "other" && tag.startsWith(WATCH_PREFIX) && normalizeStart(start) === "plan" }),
    count: method === "GET" && !isBot(userAgent),
  };
}

// Which kind of link a /get src is, as counted when a new runner finishes onboarding
// (docs/link-source.md). Flyers always carry their own slug; no src at all is an address typed off a card.
export function linkTypeForSrc(src: unknown): "share_card" | "live" | "invite" | "other" | "flyer" {
  const s = normalizeSrc(src);
  if (s.startsWith("share-")) return "share_card";
  if (s.startsWith(WATCH_PREFIX)) return "live";
  if (s.startsWith("invite-")) return "invite";
  return s === "none" ? "other" : "flyer";
}
