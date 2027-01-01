import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
// @ts-expect-error Build script ESM has no TypeScript declaration file.
import * as mod from "../scripts/store-listing.mjs";

type Fields = Record<string, string>;
interface Listing { play: Fields; appStore: Fields }
const { parseListing, listingProblems, localesFor } = mod as {
  parseListing: (md: string) => Listing;
  listingProblems: (l: Listing) => string[];
  localesFor: (lang: string, existing: string[]) => string[];
};

const read = (lang: string) => parseListing(fs.readFileSync(path.resolve(import.meta.dirname, `../store-assets/listing/${lang}.md`), "utf8"));

describe.each(["en", "fr", "es"])("store listing %s", (lang) => {
  const l = read(lang);
  it("has every store field, inside its limit", () => {
    expect(Object.keys(l.play)).toEqual(["title", "short", "full"]);
    expect(Object.keys(l.appStore)).toEqual(["name", "subtitle", "promo", "keywords", "description", "whatsNew"]);
    expect(listingProblems(l)).toEqual([]);
  });
  it("names no other platform in the App Store text", () => {
    expect(Object.values(l.appStore).join("\n")).not.toMatch(/android|google|health connect/i);
  });
});

describe("listingProblems", () => {
  it("counts keywords in bytes and the rest in characters", () => {
    const l = read("fr");
    const bad = { play: { ...l.play, title: "x".repeat(31) }, appStore: { ...l.appStore, keywords: "é".repeat(51) } };
    expect(listingProblems(bad)).toEqual(["play Title is 31 characters, limit 30", "appStore Keywords is 102 bytes, limit 100"]);
  });
});

describe("App Store emoji", () => {
  it("is refused, since App Store Connect rejects it", () => {
    const l = read("en");
    expect(listingProblems({ ...l, appStore: { ...l.appStore, description: "🔒 Your data" } })).toEqual(["appStore Description contains an emoji"]);
  });
});

describe("parseListing", () => {
  it("refuses a file missing a block", () => {
    expect(() => parseListing("## Google Play\n\n### Title\n\n```\nA\n```\n")).toThrow(/Short description/);
  });
});

describe("localesFor", () => {
  it("feeds every existing locale of the language, else the default", () => {
    expect(localesFor("es", ["en-US", "es-ES", "es-419"])).toEqual(["es-ES", "es-419"]);
    expect(localesFor("fr", ["en-US"])).toEqual(["fr-FR"]);
  });
});
