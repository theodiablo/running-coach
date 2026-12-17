// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { LANDING_INTENT_KEY, LANDING_INTENT_TTL_MS, captureJoinIntent, clearLandingIntent, consumeJoinIntent, peekJoinIntent } from "./landingIntent";

const TOKEN = "0123456789abcdef0123456789abcdef";
const intent = { token: TOKEN, editionId: "bilbao-half-2027-04-11", auth: "signup" as const };
const T0 = 1_800_000_000_000;

beforeEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe("landingIntent", () => {
  it("stores nothing until captured, and round-trips on capture", () => {
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
    expect(captureJoinIntent(intent, T0)).toBe(true);
    expect(peekJoinIntent(T0 + 1000)).toEqual(intent);
    expect(peekJoinIntent(T0 + 2000)).toEqual(intent);
  });

  it("is consumed once", () => {
    captureJoinIntent(intent, T0);
    expect(consumeJoinIntent(T0 + 1)).toEqual(intent);
    expect(consumeJoinIntent(T0 + 2)).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("expires after 24 hours and removes the stale entry", () => {
    captureJoinIntent(intent, T0);
    expect(peekJoinIntent(T0 + LANDING_INTENT_TTL_MS - 1)).toEqual(intent);
    expect(peekJoinIntent(T0 + LANDING_INTENT_TTL_MS)).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("clears on sign-out", () => {
    captureJoinIntent(intent, T0);
    clearLandingIntent();
    expect(peekJoinIntent(T0 + 1)).toBeNull();
  });

  it("refuses to write a malformed token or edition, and ignores a junk stash", () => {
    expect(captureJoinIntent({ ...intent, token: "nope" }, T0)).toBe(false);
    expect(captureJoinIntent({ ...intent, editionId: "Has Spaces" }, T0)).toBe(false);
    for (const raw of ["junk", "{}", JSON.stringify({ v: 2, join: TOKEN, editionId: "a", auth: "signup", at: T0 }),
      JSON.stringify({ v: 1, join: TOKEN, editionId: "a", auth: "other", at: T0 }),
      JSON.stringify({ v: 1, join: "x", editionId: "a", auth: "signin", at: T0 })]) {
      localStorage.setItem(LANDING_INTENT_KEY, raw);
      expect(peekJoinIntent(T0 + 1)).toBeNull();
      expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
    }
  });

  it("degrades quietly when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(captureJoinIntent(intent, T0)).toBe(false);
    expect(peekJoinIntent(T0)).toBeNull();
    expect(consumeJoinIntent(T0)).toBeNull();
    expect(() => clearLandingIntent()).not.toThrow();
  });
});
