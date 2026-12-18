import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
// @ts-expect-error Build script ESM has no TypeScript declaration file.
import * as cardPage from "../../scripts/card-page.mjs";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as shared from "../../supabase/functions/_shared/shareCard.mjs";
import copy from "./copy.json";

const { cardPageHtml } = cardPage as { cardPageHtml: (html: string, c: typeof copy) => string };
const S = shared as { cardPageHtml: (t: string, token: string | null) => string; CARD_PAGE_SENTINEL: string };

const index = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
const html = cardPageHtml(index, copy);
const meta = (h: string, attr: string, key: string) => h.match(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`))?.[1];

describe("card.html", () => {
  it("is a generic, unlisted page carrying the sentinel `c` looks for", () => {
    expect(html).toContain(S.CARD_PAGE_SENTINEL);
    expect(html).toContain(`<title>${copy.ogCardTitle} · ${copy.brand}</title>`);
    expect(meta(html, "name", "robots")).toBe("noindex, nofollow");
    expect(meta(html, "name", "referrer")).toBe("no-referrer");
    expect(html).not.toMatch(/rel="canonical"|property="og:url"/);
    expect(html).not.toContain('<script type="application/ld+json">');
  });

  it("has exactly one og:image and twitter:image for `c` to swap per card", () => {
    const token = "AbC123_-xAbC123_-xAbC1";
    const served = S.cardPageHtml(html, token);
    expect(served).not.toBe(html);
    expect(meta(served, "property", "og:image")).toBe(`https://run.camboulive.solutions/c/${token}.png`);
    expect(meta(served, "name", "twitter:image")).toBe(`https://run.camboulive.solutions/c/${token}.png`);
    expect(S.cardPageHtml(html, "x")).toBe(html);
  });

  it("serves the same app as the homepage", () => {
    const scripts = (h: string) => h.match(/<script type="module"[^>]*>/g) ?? [];
    expect(scripts(html)).toEqual(scripts(index));
    expect(html).toContain('<div id="root">');
  });

  it("fails the build instead of shipping a half-swapped page", () => {
    expect(() => cardPageHtml(index.replace(/<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/, ""), copy)).toThrow(/og:image/);
  });
});
