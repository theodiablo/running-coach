// RevenueCat webhook logic, pure. Imported by the revenuecat-webhook function (Deno) and Vitest.
// UNVERIFIED against live payloads: field and event names are from memory of RevenueCat's format (docs/monetization.md, activation).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Concrete stand-in for "no expiry" (never 'infinity': see isPremiumActive).
export const FAR_FUTURE_MS = Date.UTC(2100, 0, 1);

const str = (v) => (typeof v === "string" && v ? v : null);
const ms = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
const uuids = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === "string" && UUID.test(x)).map((x) => x.toLowerCase());
const upper = (v) => (str(v) ? str(v).toUpperCase() : null);

export function parseEvent(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const e = body.event && typeof body.event === "object" ? body.event : body;
  const eventId = str(e.id);
  const type = upper(e.type);
  if (!eventId || !type) return null;
  const eventAtMs = ms(e.event_timestamp_ms);
  if (eventAtMs === null) return null;
  const candidateUserIds = [...new Set(uuids([e.app_user_id, e.original_app_user_id, ...(Array.isArray(e.aliases) ? e.aliases : [])]))];
  const ids = Array.isArray(e.entitlement_ids) ? e.entitlement_ids : e.entitlement_id ? [e.entitlement_id] : null;
  return {
    eventId,
    type,
    appUserId: str(e.app_user_id),
    candidateUserIds,
    productId: str(e.product_id),
    store: upper(e.store),
    periodType: upper(e.period_type),
    environment: upper(e.environment),
    eventAtMs,
    expirationAtMs: ms(e.expiration_at_ms),
    gracePeriodExpirationAtMs: ms(e.grace_period_expiration_at_ms),
    entitlementIds: ids ? ids.filter((x) => typeof x === "string") : null,
    cancelReason: upper(e.cancel_reason),
    transferredFrom: uuids(e.transferred_from),
    transferredTo: uuids(e.transferred_to),
  };
}

const GRANTING = new Set([
  "INITIAL_PURCHASE", "RENEWAL", "PRODUCT_CHANGE", "UNCANCELLATION",
  "NON_RENEWING_PURCHASE", "SUBSCRIPTION_EXTENDED", "TEMPORARY_ENTITLEMENT_GRANT",
]);

const latest = (...xs) => {
  const v = xs.filter((x) => typeof x === "number");
  return v.length ? Math.max(...v) : null;
};

// -> { premiumUntilMs } | null (null = leave premium_until alone). TRANSFER is the function's job.
export function entitlementChange(event, { entitlementId = "premium" } = {}) {
  if (!event) return null;
  // An event that doesn't name our entitlement (or names none) never moves premium: fail closed.
  if (!event.entitlementIds || !event.entitlementIds.includes(entitlementId)) return null;
  const { type } = event;
  if (GRANTING.has(type)) {
    const until = latest(event.expirationAtMs, event.gracePeriodExpirationAtMs);
    if (until !== null) return { premiumUntilMs: until };
    // Only a one-off purchase can legitimately have no expiry (lifetime); a subscription event without one is malformed.
    return type === "NON_RENEWING_PURCHASE" ? { premiumUntilMs: FAR_FUTURE_MS } : null;
  }
  if (type === "BILLING_ISSUE") {
    return event.gracePeriodExpirationAtMs !== null ? { premiumUntilMs: event.gracePeriodExpirationAtMs } : null;
  }
  if (type === "CANCELLATION") {
    return event.cancelReason === "CUSTOMER_SUPPORT" ? { premiumUntilMs: event.eventAtMs } : null;
  }
  if (type === "EXPIRATION") return { premiumUntilMs: event.expirationAtMs ?? event.eventAtMs };
  return null;
}
