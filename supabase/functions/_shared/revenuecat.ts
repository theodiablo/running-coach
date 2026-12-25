// RevenueCat webhook logic, pure. Imported by the revenuecat-webhook function (Deno) and Vitest.
// Field names and the REST shape were checked against RevenueCat's docs (2026-12), not yet against live traffic.
// The webhook event is only a trigger: the subscriber read (entitlementFromSubscriber) is what gets written.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Concrete stand-in for "no expiry" (never 'infinity': see isPremiumActive).
export const FAR_FUTURE_MS = Date.UTC(2100, 0, 1);

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
// Beyond what a Date can hold is not a timestamp (toISOString would throw).
const MAX_DATE_MS = 8.64e15;
const ms = (v: unknown): number | null => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null;
  return n !== null && Math.abs(n) <= MAX_DATE_MS ? n : null;
};
const uuids = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && UUID.test(x)).map((x) => x.toLowerCase());
const upper = (v: unknown): string | null => str(v)?.toUpperCase() ?? null;

export type RevenueCatEvent = {
  eventId: string;
  type: string;
  appUserId: string | null;
  candidateUserIds: string[];
  productId: string | null;
  store: string | null;
  periodType: string | null;
  environment: string | null;
  eventAtMs: number;
  expirationAtMs: number | null;
  gracePeriodExpirationAtMs: number | null;
  entitlementIds: string[] | null;
  cancelReason: string | null;
  transferredFrom: string[];
  transferredTo: string[];
  affectedIds: string[];
};

export function parseEvent(body: unknown): RevenueCatEvent | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as { event?: unknown };
  const e = (b.event && typeof b.event === "object" ? b.event : body) as Record<string, unknown>;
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

const dateMs = (v: unknown): number => {
  if (typeof v !== "string" || !v) return NaN;
  return Date.parse(v);
};

// RevenueCat REST `GET /v1/subscribers/{id}` body -> the user's whole current state for one entitlement.
// Shape: {subscriber:{entitlements:{<id>:{expires_date, grace_period_expires_date, product_identifier}}, subscriptions:{<product>:{is_sandbox}}}}.
// Expired entitlements are listed too; null expiry = lifetime. A sandbox-backed entitlement reads "absent" unless allowSandbox.
// -> {status:"present", untilMs, lifetime, active} | {status:"absent"} | {status:"malformed"}; callers never write on "malformed".
export type EntitlementState =
  | { status: "present"; untilMs: number; lifetime: boolean; active: boolean }
  | { status: "absent" }
  | { status: "malformed" };

export function entitlementFromSubscriber(
  json: unknown,
  entitlementId: string = "premium",
  nowMs: number = Date.now(),
  allowSandbox: boolean = false,
): EntitlementState {
  const sub = (json && typeof json === "object" ? (json as { subscriber?: unknown }).subscriber : null) as Record<string, unknown> | null;
  if (!sub || typeof sub !== "object" || Array.isArray(sub)) return { status: "malformed" };
  const ents = sub.entitlements as Record<string, unknown> | null | undefined;
  if (!ents || typeof ents !== "object" || Array.isArray(ents)) return { status: "malformed" };
  if (!Object.prototype.hasOwnProperty.call(ents, entitlementId)) return { status: "absent" };
  const entRaw = ents[entitlementId];
  if (!entRaw || typeof entRaw !== "object" || Array.isArray(entRaw)) return { status: "malformed" };
  const ent = entRaw as Record<string, unknown>;
  if (!allowSandbox) {
    const subs = sub.subscriptions as Record<string, unknown> | null | undefined;
    const pid = typeof ent.product_identifier === "string" ? ent.product_identifier : null;
    // Play ids can carry a ":baseplan" suffix the subscriptions keys omit.
    const own = (k: string | null): unknown => (k && subs && typeof subs === "object" && Object.prototype.hasOwnProperty.call(subs, k) ? subs[k] : null);
    const backing = own(pid) ?? own(pid ? pid.split(":")[0]! : null);
    if (backing && typeof backing === "object" && (backing as { is_sandbox?: unknown }).is_sandbox === true) return { status: "absent" };
  }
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
export function premiumWrite(
  profile: { premiumUntilMs?: unknown; premiumSince?: unknown } | null | undefined,
  state: EntitlementState | { status: string } | null | undefined,
  nowMs: number = Date.now(),
): { premiumUntilMs: number; setSince: boolean } | null {
  if (!state || (state.status !== "present" && state.status !== "absent")) return null;
  const cur = profile && typeof profile.premiumUntilMs === "number" && Number.isFinite(profile.premiumUntilMs) ? profile.premiumUntilMs : null;
  const hasSince = !!(profile && profile.premiumSince);
  let until: number;
  if (state.status === "present") until = (state as { untilMs: number }).untilMs;
  else if (cur !== null && cur > nowMs) until = nowMs;
  else return null;
  const setSince = until > nowMs && !hasSince;
  if (until === cur && !setSince) return null;
  return { premiumUntilMs: until, setSince };
}

// A webhook event acts on live data: PRODUCTION, SANDBOX when allowed, and a TRANSFER that omits its environment.
export function isLiveEvent(ev: Pick<RevenueCatEvent, "type" | "environment"> | null | undefined, applySandbox: unknown = false): boolean {
  if (!ev || ev.type === "TEST") return false;
  if (ev.environment === "PRODUCTION") return true;
  if (ev.environment === "SANDBOX") return !!applySandbox;
  return ev.type === "TRANSFER" && ev.environment === null;
}

// One client-requested sync per user per window: the ledger's unique event_id is the rate limit.
export const SYNC_WINDOW_MS = 15_000;
export const syncEventId = (userId: string, nowMs: number = Date.now()): string => `sync:${userId}:${Math.floor(nowMs / SYNC_WINDOW_MS)}`;
