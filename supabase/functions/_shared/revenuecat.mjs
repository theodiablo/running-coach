// RevenueCat webhook logic, pure. Imported by the revenuecat-webhook function (Deno) and Vitest.
// UNVERIFIED against live payloads or the REST API: field and event names are from memory of RevenueCat's formats (docs/monetization.md, activation).
// The webhook event is only a trigger: the subscriber read (entitlementFromSubscriber) is what gets written.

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
    affectedIds: [...new Set([
      ...uuids([e.app_user_id, e.original_app_user_id, ...(Array.isArray(e.aliases) ? e.aliases : [])]),
      ...uuids(e.transferred_from), ...uuids(e.transferred_to),
    ])],
  };
}

const dateMs = (v) => {
  if (typeof v !== "string" || !v) return NaN;
  return Date.parse(v);
};

// RevenueCat REST `GET /v1/subscribers/{id}` body -> the user's whole current state for one entitlement.
// UNVERIFIED shape (from memory): {subscriber:{entitlements:{<id>:{expires_date, grace_period_expires_date}}}}, null expiry = lifetime.
// -> {status:"present", untilMs, lifetime, active} | {status:"absent"} | {status:"malformed"}; callers never write on "malformed".
export function entitlementFromSubscriber(json, entitlementId = "premium", nowMs = Date.now()) {
  const sub = json && typeof json === "object" ? json.subscriber : null;
  if (!sub || typeof sub !== "object" || Array.isArray(sub)) return { status: "malformed" };
  const ents = sub.entitlements;
  if (!ents || typeof ents !== "object" || Array.isArray(ents)) return { status: "malformed" };
  if (!Object.prototype.hasOwnProperty.call(ents, entitlementId)) return { status: "absent" };
  const ent = ents[entitlementId];
  if (!ent || typeof ent !== "object" || Array.isArray(ent)) return { status: "malformed" };
  const exp = ent.expires_date;
  const grace = ent.grace_period_expires_date;
  if (exp === null) {
    if (grace !== null && grace !== undefined) return { status: "malformed" };
    return { status: "present", untilMs: FAR_FUTURE_MS, lifetime: true, active: true };
  }
  const expMs = dateMs(exp);
  if (!Number.isFinite(expMs)) return { status: "malformed" };
  let untilMs = expMs;
  if (grace !== null && grace !== undefined) {
    const g = dateMs(grace);
    if (!Number.isFinite(g)) return { status: "malformed" };
    untilMs = Math.max(expMs, g);
  }
  return { status: "present", untilMs, lifetime: false, active: untilMs > nowMs };
}

// profile: {premiumUntilMs: number|null, premiumSince: string|null}; state: entitlementFromSubscriber result.
// -> {premiumUntilMs, setSince} | null (null = nothing to write). premium_since is only ever set, never moved or cleared.
export function premiumWrite(profile, state, nowMs = Date.now()) {
  if (!state || (state.status !== "present" && state.status !== "absent")) return null;
  const cur = profile && typeof profile.premiumUntilMs === "number" && Number.isFinite(profile.premiumUntilMs) ? profile.premiumUntilMs : null;
  const hasSince = !!(profile && profile.premiumSince);
  let until;
  if (state.status === "present") until = state.untilMs;
  else if (cur !== null && cur > nowMs) until = nowMs;
  else return null;
  const setSince = until > nowMs && !hasSince;
  if (until === cur && !setSince) return null;
  return { premiumUntilMs: until, setSince };
}
