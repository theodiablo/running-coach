// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  LANDING_INTENT_KEY, LANDING_INTENT_TTL_MS, adoptLandingFromUrl, captureJoinIntent, capturePlanIntent, clearLandingIntent,
  consumeJoinIntent, consumePlanIntent, peekJoinIntent, peekLandingAuth, peekPlanIntent,
} from "./landingIntent";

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

describe("landingIntent: the plan intent", () => {
  it("round-trips, is consumed once and expires like a join", () => {
    expect(peekPlanIntent(T0)).toBeNull();
    expect(capturePlanIntent(T0)).toBe(true);
    expect(peekPlanIntent(T0 + 1)).toEqual({ auth: "signup" });
    expect(peekLandingAuth(T0 + 1)).toBe("signup");
    expect(consumePlanIntent(T0 + 2)).toEqual({ auth: "signup" });
    expect(consumePlanIntent(T0 + 3)).toBeNull();
    capturePlanIntent(T0);
    expect(peekPlanIntent(T0 + LANDING_INTENT_TTL_MS)).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("shares one stash with a join: the latest tap wins and each reader sees only its own", () => {
    captureJoinIntent(intent, T0);
    capturePlanIntent(T0 + 1);
    expect(peekJoinIntent(T0 + 2)).toBeNull();
    expect(peekPlanIntent(T0 + 2)).not.toBeNull();
    captureJoinIntent({ ...intent, auth: "signin" }, T0 + 3);
    expect(peekPlanIntent(T0 + 4)).toBeNull();
    expect(peekJoinIntent(T0 + 4)).toEqual({ ...intent, auth: "signin" });
    expect(peekLandingAuth(T0 + 4)).toBe("signin");
  });

  it("consuming one kind leaves the other's stash alone", () => {
    capturePlanIntent(T0);
    expect(consumeJoinIntent(T0 + 1)).toBeNull();
    expect(peekPlanIntent(T0 + 1)).not.toBeNull();
  });

  it("is cleared with the rest on sign-out, and a plan stash with a bad auth is junk", () => {
    capturePlanIntent(T0);
    clearLandingIntent();
    expect(peekPlanIntent(T0 + 1)).toBeNull();
    localStorage.setItem(LANDING_INTENT_KEY, JSON.stringify({ v: 1, start: "plan", auth: "signin", at: T0 }));
    expect(peekPlanIntent(T0 + 1)).toBeNull();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });
});

describe("landingIntent: adoptLandingFromUrl", () => {
  it("stashes start=plan and strips only that param, keeping the UTMs", () => {
    const r = adoptLandingFromUrl("?utm_source=live_share&utm_content=ended&start=plan", T0);
    expect(r).toEqual({ adopted: true, search: "?utm_source=live_share&utm_content=ended" });
    expect(peekPlanIntent(T0 + 1)).not.toBeNull();
  });

  it("leaves a URL without it untouched and stores nothing", () => {
    expect(adoptLandingFromUrl("?utm_source=x", T0)).toEqual({ adopted: false, search: "?utm_source=x" });
    expect(adoptLandingFromUrl("", T0)).toEqual({ adopted: false, search: "" });
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("rejects any other value but still removes the param", () => {
    for (const v of ["", "PLAN", "plan2", "race"]) {
      expect(adoptLandingFromUrl(`?start=${v}&a=1`, T0)).toEqual({ adopted: false, search: "?a=1" });
    }
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
    expect(adoptLandingFromUrl("?start=plan", T0).search).toBe("");
  });

  it("does not throw when storage is blocked, and reports it was not adopted", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(adoptLandingFromUrl("?start=plan", T0)).toEqual({ adopted: false, search: "" });
  });
});
