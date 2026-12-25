import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
// @ts-expect-error Build script ESM has no TypeScript declaration file.
import * as watchPage from "../../scripts/watch-page.mjs";
import copy from "./copy.json";

const { watchPageHtml } = watchPage as { watchPageHtml: (html: string, c: typeof copy) => string };

// watch.html is what chat apps (which never run JS) read for a /watch/ link.
const index = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
const html = watchPageHtml(index, copy);
const meta = (attr: string, key: string) =>
  html.match(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`))?.[1];

describe("watch.html", () => {
  it("previews a run link as a live run, not as the homepage", () => {
    expect(html).toContain(`<title>${copy.ogWatchTitle} · ${copy.brand}</title>`);
    expect(meta("property", "og:title")).toBe(`${copy.ogWatchTitle} · ${copy.brand}`);
    expect(meta("property", "og:description")).toBe(copy.ogWatchDescription);
    expect(meta("property", "og:image")).toBe("https://run.camboulive.solutions/og-watch.png");
    expect(meta("name", "twitter:image")).toBe("https://run.camboulive.solutions/og-watch.png");
    // A canonical or og:url would send crawlers back to the homepage card.
    expect(html).not.toMatch(/rel="canonical"|property="og:url"/);
  });

  it("keeps run pages out of search and the token out of referrers without JS", () => {
    expect(meta("name", "robots")).toBe("noindex, nofollow");
    expect(meta("name", "referrer")).toBe("no-referrer");
    expect(html).not.toContain('<script type="application/ld+json">');
  });

  it("serves the same app as the homepage", () => {
    const scripts = (h: string) => h.match(/<script type="module"[^>]*>/g) ?? [];
    expect(scripts(html)).toEqual(scripts(index));
    expect(html).toContain('<div id="root">');
  });

  it("fails the build instead of shipping a half-swapped page", () => {
    expect(() => watchPageHtml(index.replace(/<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/, ""), copy))
      .toThrow(/og:image/);
  });
});

// The CloudFront Function that routes run links to watch.html (infra/site.tf).
// Evaluated from its real source: the edge runtime has no module system.
const edgeSource = readFileSync(resolve(__dirname, "../../infra/functions/watch-page.js"), "utf8");
const edgeContext: Record<string, unknown> = {};
runInNewContext(edgeSource, edgeContext);
const handler = edgeContext.handler as
  (e: { request: { uri: string; querystring?: object; cookies?: Record<string, unknown> }; context?: { eventType: string }; response?: Resp }) =>
    { uri: string; cookies?: Record<string, unknown> } & Resp;
type Resp = { statusCode?: number; headers: Record<string, { value: string }> };

describe("watch-page CloudFront Function", () => {
  it("serves every run link the one cached watch.html", () => {
    expect(handler({ request: { uri: "/watch/abcdefghijklmnopqrstuv" } }).uri).toBe("/watch.html");
    expect(handler({ request: { uri: "/watch/x/y" } }).uri).toBe("/watch.html");
  });

  it("never forwards this domain's cookies to the QR redirect's origin", () => {
    const cookies = { ph_key_posthog: { value: "user-id" }, other: { value: "x" } };
    expect(handler({ request: { uri: "/get", cookies } }).cookies).toEqual({});
    expect(handler({ request: { uri: "/", cookies: { a: { value: "1" } } } }).cookies).toEqual({ a: { value: "1" } });
  });

  it("leaves every other path alone", () => {
    for (const uri of ["/", "/index.html", "/assets/index-abc.js", "/watchlist", "/pr/259/watch/abc"]) {
      expect(handler({ request: { uri } }).uri).toBe(uri);
    }
  });
});

describe("watch-page CloudFront Function, viewer response on /c/*", () => {
  const respond = (uri: string, headers: Resp["headers"]) =>
    handler({ request: { uri }, context: { eventType: "viewer-response" }, response: { statusCode: 200, headers } }) as unknown as Resp;

  it("restores text/html on a marked card page and drops the marker", () => {
    const out = respond("/c/AAAAAAAAAAAAAAAAAAAAAA", {
      "content-type": { value: "text/plain" }, "x-rc-html": { value: "1" }, "cache-control": { value: "public, s-maxage=60" },
    });
    expect(out.headers["content-type"]!.value).toBe("text/html; charset=utf-8");
    expect(out.headers["x-rc-html"]).toBeUndefined();
    expect(out.headers["cache-control"]!.value).toBe("public, s-maxage=60");
  });

  it("leaves an unmarked response (the png, a gone answer) untouched", () => {
    const headers = { "content-type": { value: "image/png" } };
    expect(respond("/c/AAAAAAAAAAAAAAAAAAAAAA.png", headers).headers).toEqual({ "content-type": { value: "image/png" } });
  });

  it("never rewrites a marked response outside /c/", () => {
    const out = respond("/get", { "content-type": { value: "text/plain" }, "x-rc-html": { value: "1" } });
    expect(out.headers["content-type"]!.value).toBe("text/plain");
  });
});

describe("watch-page CloudFront Function, request behaviour unchanged by the response branch", () => {
  const req = (uri: string, ctx?: { eventType: string }) => handler({ request: { uri, cookies: { a: { value: "1" } } }, ...(ctx && { context: ctx }) });

  it("keeps /watch/* rewritten with and without a viewer-request context", () => {
    for (const ctx of [undefined, { eventType: "viewer-request" }]) {
      const out = req("/watch/abcdefghijklmnopqrstuv", ctx);
      expect(out.uri).toBe("/watch.html");
      expect(out.cookies).toEqual({ a: { value: "1" } });
    }
  });

  it("keeps /get cookie-stripped and unrewritten with and without a context", () => {
    for (const ctx of [undefined, { eventType: "viewer-request" }]) {
      const out = req("/get", ctx);
      expect(out.uri).toBe("/get");
      expect(out.cookies).toEqual({});
    }
  });

  it("does not rewrite /c/ requests (the origin serves them)", () => {
    expect(req("/c/AAAAAAAAAAAAAAAAAAAAAA", { eventType: "viewer-request" }).uri).toBe("/c/AAAAAAAAAAAAAAAAAAAAAA");
  });
});
