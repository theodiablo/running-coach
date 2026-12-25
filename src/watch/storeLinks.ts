// Where the public watch page sends a visitor who wants the app. Pure, so the
// platform sniff and the tracking contract are pinned by tests.
import { PLAY_STORE_URL, TESTFLIGHT_BETA_URL, WEB_APP_ORIGIN } from "../constants";

export type VisitorPlatform = "android" | "ios" | "desktop";

// Which placement a click came from, carried as utm_content.
export type PromoPlacement = "idle" | "live" | "ended" | "sheet" | "footer";

// iPadOS reports a Mac user agent, so a Mac with a touchscreen is an iPad.
export function visitorPlatform(ua: string, maxTouchPoints = 0): VisitorPlatform {
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/macintosh/i.test(ua) && maxTouchPoints > 1) return "ios";
  return "desktop";
}

// Never the share token: it is the only thing guarding the run, and UTMs end up
// in store consoles and analytics.
const utm = (placement: PromoPlacement) =>
  `utm_source=live_share&utm_medium=watch_page&utm_campaign=race_link&utm_content=${placement}`;

export const playStoreLink = (placement: PromoPlacement) => `${PLAY_STORE_URL}&${utm(placement)}`;

// TestFlight ignores query parameters, so there is nothing to tag.
export const iosBetaLink = () => TESTFLIGHT_BETA_URL;

export const siteLink = (placement: PromoPlacement) => `/?${utm(placement)}`;

export type LinkTarget = "play" | "ios" | "web";

// The app's own landing with the one intent flag: where "Start my plan" opens the sign-up form.
export const planLink = (placement: PromoPlacement) => `${siteLink(placement)}&start=plan`;

// Every store and plan button goes through /get, which counts the tap with no cookie, IP or user
// agent kept (docs/store-redirect.md), then redirects to exactly the direct link. /get is a
// CloudFront behaviour on the production origin only, so a preview or local origin links direct.
// The slug names the placement and target, never anything about the run.
export function getLink(placement: PromoPlacement, to: LinkTarget, origin = typeof window === "undefined" ? "" : window.location.origin): string {
  if (origin === WEB_APP_ORIGIN) {
    return `/get?src=watch-${placement}-${to}&to=${to}${to === "web" ? "&start=plan" : ""}`;
  }
  return to === "play" ? playStoreLink(placement) : to === "ios" ? iosBetaLink() : planLink(placement);
}
