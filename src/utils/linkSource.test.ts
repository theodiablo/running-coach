// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  isAndroid: true,
  isNative: true,
  available: true,
  read: vi.fn(),
  rpc: vi.fn(() => Promise.resolve({ error: null })),
}));
vi.mock("../native", () => ({
  get isAndroid() { return h.isAndroid; },
  get isNative() { return h.isNative; },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isPluginAvailable: () => h.available },
  // A proxy, as the real one: it answers `then`, so it must never be resolved from a promise.
  registerPlugin: () => new Proxy({}, { get: (_t, k) => (k === "read" ? h.read : undefined) }),
}));
vi.mock("../supabase", () => ({ supabase: { rpc: h.rpc } }));

import {
  linkFromReferrer, readAndroidLink, landingLinkType, countSignupLink, REFERRER_READ_CAP_MS, LINK_MAX_AGE_SEC,
} from "./linkSource";
import { captureJoinIntent, capturePlanIntent } from "./landingIntent";

const NOW = Date.UTC(2026, 11, 18, 12) ;
const fresh = NOW / 1000 - 3600;

describe("linkFromReferrer", () => {
  it.each([
    ["utm_source=share-route&utm_medium=qr", "share_card"],
    ["utm_source=gym&utm_medium=qr", "flyer"],
    ["utm_source=none&utm_medium=qr", "other"],
    ["utm_source=watch-ended-play&utm_medium=watch_page", "live"],
    ["utm_source=invite-group&utm_medium=qr", "invite"],
    ["utm_source=share%2Droute&utm_medium=qr", "share_card"],
    ["utm_source=google-play&utm_medium=organic", "none"],
    ["utm_medium=organic", "none"],
    ["", "none"],
    ["utm_source=newsletter&utm_medium=email", "other"],
    ["gclid=abc", "other"],
    ["%%%%", "other"],
  ])("%s -> %s", (referrer, link) => {
    expect(linkFromReferrer(referrer, fresh, NOW)).toBe(link);
  });

  it("counts nothing for a missing or malformed read", () => {
    expect(linkFromReferrer(undefined, fresh, NOW)).toBe("none");
    expect(linkFromReferrer(null, fresh, NOW)).toBe("none");
    expect(linkFromReferrer("utm_source=gym&utm_medium=qr", undefined, NOW)).toBe("none");
    expect(linkFromReferrer("utm_source=gym&utm_medium=qr", NaN, NOW)).toBe("none");
  });

  it("counts an old install as no link", () => {
    const ref = "utm_source=share-route&utm_medium=qr";
    expect(linkFromReferrer(ref, NOW / 1000 - LINK_MAX_AGE_SEC + 60, NOW)).toBe("share_card");
    expect(linkFromReferrer(ref, NOW / 1000 - 31 * 24 * 3600, NOW)).toBe("none");
  });

  it("only reads the first 512 characters", () => {
    const pad = "x=".padEnd(600, "y");
    expect(linkFromReferrer(`${pad}&utm_source=share-route&utm_medium=qr`, fresh, NOW)).toBe("other");
    expect(linkFromReferrer(`utm_source=share-route&utm_medium=qr&${pad}`, fresh, NOW)).toBe("share_card");
  });
});

describe("readAndroidLink", () => {
  beforeEach(() => {
    h.isAndroid = true; h.isNative = true; h.available = true;
    h.read.mockReset();
  });
  afterEach(() => { vi.useRealTimers(); });

  it("maps a read to the enum, without resolving the plugin itself", async () => {
    h.read.mockResolvedValue({ referrer: "utm_source=share-route&utm_medium=qr", installBeginSec: Date.now() / 1000 - 60 });
    await expect(readAndroidLink()).resolves.toBe("share_card");
  });

  it("is null off Android, on a shell without the plugin, and on a rejection", async () => {
    h.isAndroid = false;
    expect(await readAndroidLink()).toBeNull();
    h.isAndroid = true; h.available = false;
    expect(await readAndroidLink()).toBeNull();
    expect(h.read).not.toHaveBeenCalled();
    h.available = true;
    h.read.mockRejectedValue(new Error("not_supported"));
    expect(await readAndroidLink()).toBeNull();
    h.read.mockImplementation(() => { throw new Error("sync"); });
    expect(await readAndroidLink()).toBeNull();
  });

  it("gives up when the plugin never answers", async () => {
    vi.useFakeTimers();
    h.read.mockReturnValue(new Promise(() => {}));
    const p = readAndroidLink();
    await vi.advanceTimersByTimeAsync(REFERRER_READ_CAP_MS + 1);
    await expect(p).resolves.toBeNull();
  });
});

describe("landingLinkType", () => {
  beforeEach(() => localStorage.clear());
  const TOKEN = "0123456789abcdef0123456789abcdef";

  it("derives the type from the stash and writes nothing", () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    expect(landingLinkType()).toBe("none");
    set.mockClear();
    captureJoinIntent({ token: TOKEN, editionId: "bilbao-half-2027-04-11", auth: "signup" });
    capturePlanIntent();
    set.mockClear();
    const remove = vi.spyOn(Storage.prototype, "removeItem");
    expect(landingLinkType()).toBe("live");
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    set.mockRestore(); remove.mockRestore();
  });

  it("reads a join as an invite and leaves the stash for the app to spend", () => {
    captureJoinIntent({ token: TOKEN, editionId: "bilbao-half-2027-04-11", auth: "signup" });
    expect(landingLinkType()).toBe("invite");
    expect(landingLinkType()).toBe("invite");
  });
});

describe("countSignupLink", () => {
  beforeEach(() => {
    h.isAndroid = false; h.isNative = false; h.available = true;
    h.rpc.mockClear(); h.read.mockReset();
  });

  it("web: counts the stash's type, and nothing without one", () => {
    countSignupLink("invite");
    expect(h.rpc.mock.calls).toEqual([["signup_link_count", { p_link: "invite" }]]);
    h.rpc.mockClear();
    countSignupLink(null);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("iPhone: unmeasured, nothing is written", () => {
    h.isNative = true;
    countSignupLink("none");
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("Android: counts the referrer's type after the read, and nothing when it can't be read", async () => {
    h.isAndroid = true; h.isNative = true;
    h.read.mockResolvedValue({ referrer: "utm_source=gym&utm_medium=qr", installBeginSec: Date.now() / 1000 });
    countSignupLink(null);
    await vi.waitFor(() => expect(h.rpc.mock.calls).toEqual([["signup_link_count", { p_link: "flyer" }]]));
    h.rpc.mockClear();
    h.read.mockRejectedValue(new Error("unavailable"));
    countSignupLink(null);
    await new Promise((r) => setTimeout(r, 20));
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("Android: a read that is still pending returns at once", () => {
    h.isAndroid = true; h.isNative = true;
    h.read.mockReturnValue(new Promise(() => {}));
    expect(countSignupLink(null)).toBeUndefined();
  });

  it("never throws when the count itself fails", () => {
    h.rpc.mockImplementationOnce(() => { throw new Error("boom"); });
    expect(() => countSignupLink("invite")).not.toThrow();
  });
});
