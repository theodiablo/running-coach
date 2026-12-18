// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { LINK_SENT_EVENT, emitLinkSent, linkSentPatch, shouldOpenShareFlow, showNotSentTag } from "./linkSent";

describe("shouldOpenShareFlow", () => {
  it.each([
    [true, false, undefined, true],
    [true, true, false, true],
    [true, true, true, false],
    [true, true, undefined, false],
    [false, false, undefined, false],
    [false, true, false, false],
  ])("on=%s hasLink=%s sent=%s -> %s", (on, hasLink, linkSent, want) => {
    expect(shouldOpenShareFlow(on, { hasLink, linkSent })).toBe(want);
  });
});

describe("showNotSentTag", () => {
  it("shows when sharing and the link is unsent or missing", () => {
    expect(showNotSentTag(true, { hasLink: true, linkSent: false })).toBe(true);
    expect(showNotSentTag(true, { hasLink: false, linkSent: undefined })).toBe(true);
  });
  it("stays quiet when sent, unknown (absent), or sharing is off", () => {
    expect(showNotSentTag(true, { hasLink: true, linkSent: true })).toBe(false);
    expect(showNotSentTag(true, { hasLink: true, linkSent: undefined })).toBe(false);
    expect(showNotSentTag(false, { hasLink: true, linkSent: false })).toBe(false);
  });
});

describe("linkSentPatch", () => {
  it("writes only a change, and never invents a value on read", () => {
    expect(linkSentPatch(undefined, true)).toEqual({ liveLinkSent: true });
    expect(linkSentPatch(undefined, false)).toEqual({ liveLinkSent: false });
    expect(linkSentPatch(true, false)).toEqual({ liveLinkSent: false });
    expect(linkSentPatch(true, true)).toBeNull();
  });
});

describe("emitLinkSent", () => {
  afterEach(() => vi.restoreAllMocks());
  it("carries the new state on the event", () => {
    const seen: boolean[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent<boolean>).detail);
    window.addEventListener(LINK_SENT_EVENT, on);
    emitLinkSent(false); emitLinkSent(true);
    window.removeEventListener(LINK_SENT_EVENT, on);
    expect(seen).toEqual([false, true]);
  });
});
