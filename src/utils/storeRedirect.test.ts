import { describe, it, expect } from "vitest";
import { PLAY_STORE_URL, TESTFLIGHT_BETA_URL, APP_STORE_URL } from "../constants";
import { playStoreLink, planLink, iosBetaLink } from "../watch/storeLinks";
import {
  PLAY_STORE_URL as SHARED_PLAY,
  IOS_URL,
  classifyDevice,
  isBot,
  normalizeSrc,
  routeScan,
  linkTypeForSrc,
  // @ts-expect-error — plain ESM module shared with the get edge function.
} from "../../supabase/functions/_shared/storeRedirect.mjs";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
const IPADOS_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

describe("store targets", () => {
  it("match the app's own store links", () => {
    expect(SHARED_PLAY).toBe(PLAY_STORE_URL);
    expect(IOS_URL).toBe(APP_STORE_URL || TESTFLIGHT_BETA_URL);
  });
});

describe("classifyDevice", () => {
  it.each([
    [IPHONE, "ios"],
    [ANDROID, "android"],
    [IPADOS_DESKTOP, "other"],
    [WINDOWS, "other"],
    [null, "other"],
  ])("%s → %s", (ua, platform) => {
    expect(classifyDevice(ua)).toBe(platform);
  });
});

describe("isBot", () => {
  it("drops preview fetchers and empty agents, keeps browsers", () => {
    expect(isBot("WhatsApp/2.23.20 A")).toBe(true);
    expect(isBot("facebookexternalhit/1.1")).toBe(true);
    expect(isBot("curl/8.5.0")).toBe(true);
    expect(isBot("")).toBe(true);
    expect(isBot(IPHONE)).toBe(false);
    expect(isBot(ANDROID)).toBe(false);
    expect(isBot("Mozilla/5.0 (Linux; Android 13; CUBOT_X30) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36")).toBe(false);
    expect(isBot("Mozilla/5.0 (Linux; Android 12; CUBOT P50) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36")).toBe(false);
    expect(isBot("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")).toBe(true);
  });
});

describe("normalizeSrc", () => {
  it("keeps a bounded slug and nothing else", () => {
    expect(normalizeSrc("Gym-Oct_26")).toBe("gym-oct_26");
    expect(normalizeSrc("<script>")).toBe("script");
    expect(normalizeSrc("x".repeat(60))).toHaveLength(40);
    expect(normalizeSrc(null)).toBe("none");
    expect(normalizeSrc("!!!")).toBe("none");
  });
});

describe("routeScan", () => {
  it("sends Android to Play with the campaign as install referrer", () => {
    const r = routeScan({ method: "GET", userAgent: ANDROID, src: "gym" });
    expect(r).toMatchObject({ platform: "android", src: "gym", count: true });
    expect(r.location).toBe(`${PLAY_STORE_URL}&referrer=utm_source%3Dgym%26utm_medium%3Dqr`);
  });

  it("sends iPhone to TestFlight while there is no App Store listing", () => {
    expect(routeScan({ method: "GET", userAgent: IPHONE, src: "gym" }).location).toBe(TESTFLIGHT_BETA_URL);
  });

  it("sends everything else to the web app with utm tags", () => {
    expect(routeScan({ method: "GET", userAgent: WINDOWS, src: null }).location).toBe(
      "https://run.camboulive.solutions/?utm_source=none&utm_medium=qr",
    );
  });

  it("redirects but does not count HEAD requests or bots", () => {
    expect(routeScan({ method: "HEAD", userAgent: IPHONE, src: "" }).count).toBe(false);
    const bot = routeScan({ method: "GET", userAgent: "Slackbot-LinkExpanding 1.0", src: "" });
    expect(bot.count).toBe(false);
    expect(bot.location).toContain("run.camboulive.solutions");
  });
});

describe("routeScan: the printed flyers are unchanged", () => {
  it.each([
    [ANDROID, "gym", `${PLAY_STORE_URL}&referrer=utm_source%3Dgym%26utm_medium%3Dqr`],
    [IPHONE, "gym", TESTFLIGHT_BETA_URL],
    [WINDOWS, "gym", "https://run.camboulive.solutions/?utm_source=gym&utm_medium=qr"],
    [WINDOWS, null, "https://run.camboulive.solutions/?utm_source=none&utm_medium=qr"],
  ])("%s %s with no new param", (ua, src, location) => {
    expect(routeScan({ method: "GET", userAgent: ua, src }).location).toBe(location);
  });

  it("ignores to and start on a flyer unless they are explicit and valid", () => {
    const r = (extra: object) => routeScan({ method: "GET", userAgent: ANDROID, src: "gym", ...extra }).location;
    expect(r({ to: "bogus", start: "plan" })).toBe(r({}));
    expect(r({ to: "" })).toBe(r({}));
    expect(r({ start: "plan" })).toBe(r({}));
  });
});

describe("routeScan: explicit targets", () => {
  it("sends each to= where it says, whatever the device, and keeps the device in the count", () => {
    const r = (ua: string, to: string) => routeScan({ method: "GET", userAgent: ua, src: "gym", to });
    expect(r(WINDOWS, "play")).toMatchObject({ platform: "other", location: `${PLAY_STORE_URL}&referrer=utm_source%3Dgym%26utm_medium%3Dqr` });
    expect(r(WINDOWS, "ios").location).toBe(TESTFLIGHT_BETA_URL);
    expect(r(ANDROID, "web").location).toBe("https://run.camboulive.solutions/?utm_source=gym&utm_medium=qr");
    expect(r(ANDROID, "web").platform).toBe("android");
  });

  it("lets to outrank the target named in a watch slug", () => {
    const r = routeScan({ method: "GET", userAgent: WINDOWS, src: "watch-ended-play", to: "web" });
    expect(r.location.startsWith("https://run.camboulive.solutions/?")).toBe(true);
  });
});

describe("routeScan: the watch page profile", () => {
  const go = (src: string, to: string, ua = ANDROID, extra: object = {}) => routeScan({ method: "GET", userAgent: ua, src, to, ...extra });

  it("builds the Play target as the page's own direct link plus the referrer the app reads back", () => {
    for (const p of ["idle", "live", "ended", "sheet", "footer"] as const) {
      expect(go(`watch-${p}-play`, "play").location).toBe(
        `${playStoreLink(p)}&referrer=utm_source%3Dwatch-${p}-play%26utm_medium%3Dwatch_page`);
    }
  });

  it("builds the web target as the page's own direct plan link", () => {
    for (const p of ["idle", "live", "ended", "sheet", "footer"] as const) {
      expect(go(`watch-${p}-web`, "web", WINDOWS, { start: "plan" }).location).toBe(`https://run.camboulive.solutions${planLink(p)}`);
    }
  });

  it("sends iPhone to TestFlight, which takes no tags", () => {
    expect(go("watch-ended-ios", "ios", IPHONE).location).toBe(iosBetaLink());
  });

  it("counts the tap under the slug and the visitor's own device", () => {
    expect(go("watch-ended-web", "web", IPHONE, { start: "plan" })).toMatchObject({ platform: "ios", src: "watch-ended-web", count: true });
  });

  it("omits utm_content for a placement it does not know", () => {
    const u = new URL(go("watch-bogus-web", "web").location);
    expect(u.searchParams.get("utm_content")).toBeNull();
    expect(u.searchParams.get("utm_source")).toBe("live_share");
  });
});

describe("routeScan: web pass-through is whitelisted", () => {
  const web = (extra: object) => routeScan({ method: "GET", userAgent: WINDOWS, src: "watch-ended-web", to: "web", ...extra }).location;

  it("appends start=plan to the web target only", () => {
    expect(web({ start: "plan" })).toMatch(/&start=plan$/);
    const r = (to: string) => routeScan({ method: "GET", userAgent: ANDROID, src: "watch-ended-play", to, start: "plan" }).location;
    expect(r("play")).not.toContain("start=");
    expect(r("ios")).not.toContain("start=");
  });

  it("passes start=plan for watch sources only, never a share card or flyer", () => {
    for (const src of ["share-card", "share-x", "gym", "invite-abc", "none"]) {
      const l = routeScan({ method: "GET", userAgent: WINDOWS, src, to: "web", start: "plan" }).location;
      expect(l).not.toContain("start=");
      expect(l).toBe(routeScan({ method: "GET", userAgent: WINDOWS, src, to: "web" }).location);
    }
  });

  it("drops any other value, extra param and host-looking input", () => {
    for (const start of ["PLAN", "plan&x=1", "//evil.example", "1", "", null]) {
      expect(web({ start })).not.toContain("start=");
    }
    expect(web({ start: "plan", redirect: "https://evil.example", race: "x" })).not.toMatch(/evil|[?&]race=/);
    expect(new URL(web({ start: "plan" })).host).toBe("run.camboulive.solutions");
  });
});

describe("linkTypeForSrc", () => {
  it.each([
    ["share-route", "share_card"],
    ["share-number", "share_card"],
    ["watch-ended-play", "live"],
    ["watch-idle-web", "live"],
    ["invite-group", "invite"],
    ["none", "other"],
    [null, "other"],
    ["", "other"],
    ["!!!", "other"],
    ["gym", "flyer"],
    ["Gym-Oct_26", "flyer"],
    ["sharecard", "flyer"],
    ["<script>", "flyer"],
  ])("%s -> %s", (src, link) => {
    expect(linkTypeForSrc(src)).toBe(link);
  });

  it("agrees with what /get puts in the Play referrer for every src family", () => {
    for (const src of ["share-route", "watch-live-play", "gym", "none"]) {
      const loc = routeScan({ method: "GET", userAgent: ANDROID, src, to: "play" }).location;
      expect(new URL(loc).searchParams.get("referrer")).toContain(`utm_source=${src}`);
    }
  });
});
