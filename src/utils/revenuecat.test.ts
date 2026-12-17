import { describe, it, expect } from "vitest";
// @ts-expect-error -- plain ESM module shared with the revenuecat-webhook edge function.
import { parseEvent, entitlementChange, FAR_FUTURE_MS } from "../../supabase/functions/_shared/revenuecat.mjs";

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
const change = (over: Record<string, unknown> = {}, id = "premium") => entitlementChange(ev(over), { entitlementId: id });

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

describe("entitlementChange", () => {
  const exp = T + 30 * 86_400_000;
  it.each(["INITIAL_PURCHASE", "RENEWAL", "PRODUCT_CHANGE", "UNCANCELLATION", "NON_RENEWING_PURCHASE", "SUBSCRIPTION_EXTENDED", "TEMPORARY_ENTITLEMENT_GRANT"])(
    "%s grants until the expiration", (type) => expect(change({ type })).toEqual({ premiumUntilMs: exp }));
  it("takes the later of expiration and grace period", () => {
    expect(change({ grace_period_expiration_at_ms: exp + 5 })).toEqual({ premiumUntilMs: exp + 5 });
    expect(change({ grace_period_expiration_at_ms: exp - 5 })).toEqual({ premiumUntilMs: exp });
  });
  it("ignores a different or absent entitlement", () => {
    expect(change({ entitlement_ids: ["other"] })).toBeNull();
    expect(change({ entitlement_ids: undefined })).toBeNull();
    expect(change({}, "pro")).toBeNull();
  });
  it("gives a lifetime one-off a concrete far-future date, but never a subscription without expiry", () => {
    expect(change({ type: "NON_RENEWING_PURCHASE", expiration_at_ms: null })).toEqual({ premiumUntilMs: FAR_FUTURE_MS });
    expect(Number.isFinite(FAR_FUTURE_MS)).toBe(true);
    expect(change({ type: "INITIAL_PURCHASE", expiration_at_ms: null })).toBeNull();
    expect(change({ type: "RENEWAL", expiration_at_ms: null })).toBeNull();
  });
  it("BILLING_ISSUE uses the grace period only", () => {
    expect(change({ type: "BILLING_ISSUE", grace_period_expiration_at_ms: exp + 9 })).toEqual({ premiumUntilMs: exp + 9 });
    expect(change({ type: "BILLING_ISSUE" })).toBeNull();
  });
  it("CANCELLATION runs to expiry, except a refund", () => {
    expect(change({ type: "CANCELLATION", cancel_reason: "UNSUBSCRIBE" })).toBeNull();
    expect(change({ type: "CANCELLATION" })).toBeNull();
    expect(change({ type: "CANCELLATION", cancel_reason: "customer_support" })).toEqual({ premiumUntilMs: T });
  });
  it("EXPIRATION ends at the expiration, else the event time", () => {
    expect(change({ type: "EXPIRATION", expiration_at_ms: T - 1000 })).toEqual({ premiumUntilMs: T - 1000 });
    expect(change({ type: "EXPIRATION", expiration_at_ms: undefined })).toEqual({ premiumUntilMs: T });
  });
  it.each(["SUBSCRIPTION_PAUSED", "TEST", "TRANSFER", "INVOICE_ISSUANCE", "NOPE"])("%s changes nothing", (type) =>
    expect(change({ type })).toBeNull());
  it("null event changes nothing", () => expect(entitlementChange(null)).toBeNull());
  it("defaults the entitlement id to premium", () =>
    expect(entitlementChange(ev())).toEqual({ premiumUntilMs: T + 30 * 86_400_000 }));
});
