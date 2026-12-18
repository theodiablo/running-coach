import { describe, it, expect } from "vitest";
// @ts-expect-error -- plain ESM module shared with the revenuecat-webhook edge function.
import { parseEvent, entitlementFromSubscriber, premiumWrite, FAR_FUTURE_MS, isLiveEvent, syncEventId, SYNC_WINDOW_MS } from "../../supabase/functions/_shared/revenuecat.mjs";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const T = 1_800_000_000_000;

const raw = (over: Record<string, unknown> = {}) => ({
  id: "evt-1",
  type: "RENEWAL",
  app_user_id: U1,
  event_timestamp_ms: T,
  expiration_at_ms: T + 30 * 86_400_000,
  entitlement_ids: ["premium"],
  product_id: "annual",
  store: "app_store",
  period_type: "normal",
  environment: "production",
  ...over,
});
const ev = (over: Record<string, unknown> = {}) => parseEvent({ api_version: "1.0", event: raw(over) })!;

describe("parseEvent", () => {
  it("normalises the wrapped and the bare shape identically", () => {
    expect(parseEvent(raw())).toEqual(parseEvent({ api_version: "1.0", event: raw() }));
    const e = ev();
    expect(e).toMatchObject({ eventId: "evt-1", type: "RENEWAL", appUserId: U1, store: "APP_STORE", periodType: "NORMAL", environment: "PRODUCTION", eventAtMs: T });
  });
  it("keeps only UUID-shaped candidates, deduped, in order", () => {
    const e = ev({ app_user_id: U1, original_app_user_id: "$RCAnonymousID:abc", aliases: ["$RCAnonymousID:abc", U2, U1, 5] });
    expect(e.candidateUserIds).toEqual([U1, U2]);
  });
  it("accepts the singular entitlement_id and reports absence as null", () => {
    expect(ev({ entitlement_ids: undefined, entitlement_id: "premium" }).entitlementIds).toEqual(["premium"]);
    expect(ev({ entitlement_ids: undefined }).entitlementIds).toBeNull();
  });
  it("tolerates missing optional fields", () => {
    const e = parseEvent({ id: "x", type: "TEST", event_timestamp_ms: T })!;
    expect(e).toMatchObject({ appUserId: null, candidateUserIds: [], expirationAtMs: null, gracePeriodExpirationAtMs: null, transferredFrom: [], transferredTo: [] });
  });
  it("reads transfer arrays as UUIDs only", () => {
    const e = ev({ type: "TRANSFER", transferred_from: [U1, "$RCAnonymousID:z"], transferred_to: [U2] });
    expect(e.transferredFrom).toEqual([U1]);
    expect(e.transferredTo).toEqual([U2]);
  });
  it.each([null, undefined, "x", 5, [], {}, { event: {} }, raw({ id: "" }), raw({ type: undefined }), raw({ event_timestamp_ms: "soon" })])(
    "rejects malformed input %#", (b) => expect(parseEvent(b)).toBeNull());
});

const DAY = 86_400_000;
const iso = (m: number) => new Date(m).toISOString();
const sub = (ents: unknown) => ({ subscriber: { entitlements: ents } });

describe("entitlementFromSubscriber", () => {
  it("reads a running subscription", () => {
    const r = entitlementFromSubscriber(sub({ premium: { expires_date: iso(T + DAY), grace_period_expires_date: null, product_identifier: "annual" } }), "premium", T);
    expect(r).toEqual({ status: "present", untilMs: T + DAY, lifetime: false, active: true });
  });
  it("keeps an expired entitlement as present, inactive, with its own date", () => {
    const r = entitlementFromSubscriber(sub({ premium: { expires_date: iso(T - DAY) } }), "premium", T);
    expect(r).toMatchObject({ status: "present", untilMs: T - DAY, active: false });
  });
  it("takes the later of expiry and grace", () => {
    expect(entitlementFromSubscriber(sub({ premium: { expires_date: iso(T - DAY), grace_period_expires_date: iso(T + DAY) } }), "premium", T))
      .toMatchObject({ untilMs: T + DAY, active: true });
    expect(entitlementFromSubscriber(sub({ premium: { expires_date: iso(T + DAY), grace_period_expires_date: iso(T) } }), "premium", T))
      .toMatchObject({ untilMs: T + DAY });
  });
  it("null expiry is a lifetime grant, the far-future date", () => {
    const r = entitlementFromSubscriber(sub({ premium: { expires_date: null } }), "premium", T);
    expect(r).toEqual({ status: "present", untilMs: FAR_FUTURE_MS, lifetime: true, active: true });
  });
  it("absent entitlement, empty or only another one", () => {
    expect(entitlementFromSubscriber(sub({}), "premium", T)).toEqual({ status: "absent" });
    expect(entitlementFromSubscriber(sub({ pro: { expires_date: iso(T + DAY) } }), "premium", T)).toEqual({ status: "absent" });
  });
  it.each([null, undefined, "x", 5, [], {}, { subscriber: null }, { subscriber: {} }, { subscriber: { entitlements: [] } },
    sub({ premium: null }), sub({ premium: {} }), sub({ premium: { expires_date: "soon" } }), sub({ premium: { expires_date: 5 } }),
    sub({ premium: { expires_date: iso(T), grace_period_expires_date: "nope" } }), sub({ premium: { expires_date: null, grace_period_expires_date: iso(T) } }),
  ])("malformed body %#", (b) => expect(entitlementFromSubscriber(b, "premium", T)).toEqual({ status: "malformed" }));
  it("defaults the entitlement id to premium", () =>
    expect(entitlementFromSubscriber(sub({ premium: { expires_date: iso(T + DAY) } })).status).toBe("present"));
});

describe("premiumWrite", () => {
  const present = (untilMs: number) => ({ status: "present", untilMs, lifetime: false, active: untilMs > T });
  const absent = { status: "absent" };
  it("annual with an expiring monthly elsewhere keeps the annual (the read already merges them)", () => {
    const w = premiumWrite({ premiumUntilMs: T + 300 * DAY, premiumSince: "2026-01-01" }, present(T + 300 * DAY), T);
    expect(w).toBeNull();
  });
  it("writes the user's whole state, even a shorter one", () => {
    expect(premiumWrite({ premiumUntilMs: T + 300 * DAY, premiumSince: "x" }, present(T + 10 * DAY), T)).toEqual({ premiumUntilMs: T + 10 * DAY, setSince: false });
  });
  it("a comp and a renewal both count: the read's later date wins", () => {
    expect(premiumWrite({ premiumUntilMs: T + 5 * DAY, premiumSince: "x" }, present(T + 90 * DAY), T)).toEqual({ premiumUntilMs: T + 90 * DAY, setSince: false });
  });
  it("absent entitlement ends a future premium at now", () => {
    expect(premiumWrite({ premiumUntilMs: T + 30 * DAY, premiumSince: "x" }, absent, T)).toEqual({ premiumUntilMs: T, setSince: false });
  });
  it("absent entitlement leaves an already-past or empty premium alone", () => {
    expect(premiumWrite({ premiumUntilMs: T - DAY, premiumSince: "x" }, absent, T)).toBeNull();
    expect(premiumWrite({ premiumUntilMs: null, premiumSince: null }, absent, T)).toBeNull();
  });
  it("premium_since is set only when granting a future date and none exists", () => {
    expect(premiumWrite({ premiumUntilMs: null, premiumSince: null }, present(T + DAY), T)).toEqual({ premiumUntilMs: T + DAY, setSince: true });
    expect(premiumWrite({ premiumUntilMs: null, premiumSince: "2025-01-01" }, present(T + DAY), T)).toEqual({ premiumUntilMs: T + DAY, setSince: false });
    expect(premiumWrite({ premiumUntilMs: null, premiumSince: null }, present(T - DAY), T)).toEqual({ premiumUntilMs: T - DAY, setSince: false });
  });
  it("stamps premium_since even when the date is unchanged but the stamp is missing", () => {
    expect(premiumWrite({ premiumUntilMs: T + DAY, premiumSince: null }, present(T + DAY), T)).toEqual({ premiumUntilMs: T + DAY, setSince: true });
  });
  it("a lifetime grant writes the far-future date", () => {
    expect(premiumWrite({ premiumUntilMs: null, premiumSince: null }, entitlementFromSubscriber(sub({ premium: { expires_date: null } }), "premium", T), T))
      .toEqual({ premiumUntilMs: FAR_FUTURE_MS, setSince: true });
  });
  it("never writes on malformed or missing state", () => {
    expect(premiumWrite({ premiumUntilMs: T + DAY, premiumSince: "x" }, { status: "malformed" }, T)).toBeNull();
    expect(premiumWrite({ premiumUntilMs: T + DAY, premiumSince: "x" }, null, T)).toBeNull();
  });
});

describe("parseEvent affectedIds", () => {
  it("unions every UUID from user, alias and transfer fields", () => {
    const e = ev({ type: "TRANSFER", app_user_id: "$RCAnonymousID:a", aliases: [U2], transferred_from: [U1], transferred_to: [U2] });
    expect(e.affectedIds).toEqual([U2, U1]);
  });
});

describe("hardening after the docs check", () => {
  const base = { id: "e1", type: "RENEWAL", event_timestamp_ms: 1_700_000_000_000, environment: "PRODUCTION" };

  it("rejects a timestamp no Date can hold", () => {
    expect(parseEvent({ event: { ...base, event_timestamp_ms: 1e20 } })).toBeNull();
    expect(parseEvent({ event: { ...base, expiration_at_ms: 1e20 } })?.expirationAtMs).toBeNull();
  });

  it("acts on production, on sandbox only when allowed, never on TEST", () => {
    expect(isLiveEvent(parseEvent({ event: base }))).toBe(true);
    expect(isLiveEvent(parseEvent({ event: { ...base, environment: "SANDBOX" } }))).toBe(false);
    expect(isLiveEvent(parseEvent({ event: { ...base, environment: "SANDBOX" } }), true)).toBe(true);
    expect(isLiveEvent(parseEvent({ event: { ...base, type: "TEST" } }))).toBe(false);
    expect(isLiveEvent(parseEvent({ event: { ...base, environment: undefined } }))).toBe(false);
  });

  it("acts on a TRANSFER that omits its environment", () => {
    const noEnv = { id: base.id, type: base.type, event_timestamp_ms: base.event_timestamp_ms };
    expect(isLiveEvent(parseEvent({ event: { ...noEnv, type: "TRANSFER" } }))).toBe(true);
    expect(isLiveEvent(parseEvent({ event: { ...noEnv, type: "TRANSFER", environment: "STAGING" } }))).toBe(false);
  });

  it("reads a sandbox-backed entitlement as absent unless sandbox is allowed", () => {
    const now = Date.UTC(2026, 11, 18);
    const sub = (isSandbox: boolean) => ({ subscriber: {
      entitlements: { premium: { expires_date: "2027-01-18T00:00:00Z", grace_period_expires_date: null, product_identifier: "premium_monthly" } },
      subscriptions: { premium_monthly: { is_sandbox: isSandbox } },
    } });
    expect(entitlementFromSubscriber(sub(true), "premium", now)).toEqual({ status: "absent" });
    expect(entitlementFromSubscriber(sub(true), "premium", now, true).status).toBe("present");
    expect(entitlementFromSubscriber(sub(false), "premium", now).status).toBe("present");
    const play = sub(true);
    play.subscriber.entitlements.premium.product_identifier = "premium_monthly:base";
    expect(entitlementFromSubscriber(play, "premium", now)).toEqual({ status: "absent" });
  });

  it("gives one sync id per user per window", () => {
    const u = "11111111-1111-4111-8111-111111111111";
    expect(syncEventId(u, 0)).toBe(syncEventId(u, SYNC_WINDOW_MS - 1));
    expect(syncEventId(u, 0)).not.toBe(syncEventId(u, SYNC_WINDOW_MS));
  });
});
