// The only file that imports the RevenueCat SDK. Native only, dynamic import, and inert
// without the public SDK key for this platform. A client NEVER grants premium from the
// SDK's customer info: the server webhook writes profiles.premium_until (docs/monetization.md).
import { isAndroid, isIos, isNative } from "../native";
import type { Purchases as PurchasesPlugin, PurchasesPackage, PurchasesStoreProduct } from "@revenuecat/purchases-capacitor";
import type { BillingErrorKind, BillingPlan, BillingProvider, IntroOffer, PlanId, PurchaseResult, RestoreResult } from "./types";

type Plugin = typeof PurchasesPlugin;

const STORE_MANAGE_URL = {
  ios: "https://apps.apple.com/account/subscriptions",
  android: "https://play.google.com/store/account/subscriptions",
};

const sdkKey = (): string => {
  const env = import.meta.env;
  return (isAndroid ? env.VITE_REVENUECAT_KEY_ANDROID : isIos ? env.VITE_REVENUECAT_KEY_IOS : "") || "";
};

const available = () => isNative && !!sdkKey();

// Boxed: a Capacitor plugin proxy answers `then`, so it must never be a promise's value.
let loading: Promise<{ plugin: Plugin } | null> | null = null;
function loadPlugin() {
  loading ??= import("@revenuecat/purchases-capacitor").then(m => ({ plugin: m.Purchases }), () => null);
  return loading;
}

const CANCELLED = "1";
const NOT_ALLOWED = "3";
const ALREADY_PURCHASED = "6";
const NETWORK = new Set(["10", "35"]);
const PENDING = "20";
const STORE = new Set(["2", "5", "32"]);

function errorCode(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" || typeof code === "number" ? String(code) : "";
}

export function errorKind(e: unknown): BillingErrorKind {
  const code = errorCode(e);
  if (NETWORK.has(code)) return "network";
  if (code === NOT_ALLOWED) return "not_allowed";
  if (STORE.has(code)) return "store";
  return "unknown";
}

const UNITS = new Set(["day", "week", "month", "year"]);

export function introOf(product: Pick<PurchasesStoreProduct, "introPrice">): IntroOffer | null {
  const p = product.introPrice;
  if (!p) return null;
  const unit = String(p.periodUnit).toLowerCase();
  if (!UNITS.has(unit) || !(p.periodNumberOfUnits > 0)) return null;
  return { free: p.price === 0, priceText: p.priceString, count: p.periodNumberOfUnits, unit: unit as IntroOffer["unit"] };
}

// Pure: SDK packages in, our plans out. Unknown package types (weekly, lifetime) are ignored.
export function plansFrom(pkgs: { annual: PurchasesPackage | null; monthly: PurchasesPackage | null }): BillingPlan[] {
  const out: BillingPlan[] = [];
  const add = (id: PlanId, pkg: PurchasesPackage | null) => {
    if (!pkg?.product?.priceString) return;
    const p = pkg.product;
    out.push({
      id, priceText: p.priceString, period: id === "annual" ? "year" : "month",
      pricePerMonthText: id === "annual" ? p.pricePerMonthString ?? null : null,
      intro: introOf(p),
    });
  };
  add("annual", pkgs.annual);
  add("monthly", pkgs.monthly);
  return out;
}

let packages: Partial<Record<PlanId, PurchasesPackage>> = {};
let loggedIn: string | null | undefined; // undefined = SDK not configured yet
let queue: Promise<unknown> = Promise.resolve();
// Account switches run strictly in order so a sign-out can't overtake a sign-in.
const serial = <T,>(job: () => Promise<T>): Promise<T> => {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
};

export const revenueCatProvider: BillingProvider = {
  isAvailable: available,

  logIn: userId => serial(async () => {
    if (!available() || loggedIn === userId) return;
    try {
      const boxed = await loadPlugin();
      if (!boxed) return;
      const { plugin } = boxed;
      if (loggedIn === undefined) await plugin.configure({ apiKey: sdkKey(), appUserID: userId });
      else await plugin.logIn({ appUserID: userId });
      loggedIn = userId;
      packages = {};
    } catch { /* billing stays off for this session; nothing else depends on it */ }
  }),

  logOut: () => serial(async () => {
    if (!available() || !loggedIn) return;
    try {
      const boxed = await loadPlugin();
      if (boxed) await boxed.plugin.logOut();
    } catch { /* already anonymous */ }
    loggedIn = null;
    packages = {};
  }),

  async getPlans() {
    if (!available() || !loggedIn) return { error: "unavailable" };
    try {
      const boxed = await loadPlugin();
      if (!boxed) return { error: "unavailable" };
      const offerings = await boxed.plugin.getOfferings();
      const current = offerings.current;
      if (!current) return { error: "unavailable" };
      packages = {};
      if (current.annual) packages.annual = current.annual;
      if (current.monthly) packages.monthly = current.monthly;
      const plans = plansFrom({ annual: current.annual, monthly: current.monthly });
      return plans.length ? plans : { error: "unavailable" };
    } catch (e) { return { error: errorKind(e) }; }
  },

  async purchase(plan): Promise<PurchaseResult> {
    const aPackage = packages[plan];
    if (!available() || !aPackage) return { error: "unavailable" };
    try {
      const boxed = await loadPlugin();
      if (!boxed) return { error: "unavailable" };
      await boxed.plugin.purchasePackage({ aPackage });
      return "purchased";
    } catch (e) {
      const code = errorCode(e);
      if (code === CANCELLED || (e as { userCancelled?: unknown } | null)?.userCancelled === true) return "cancelled";
      if (code === PENDING) return "pending";
      if (code === ALREADY_PURCHASED) return "purchased";
      return { error: errorKind(e) };
    }
  },

  async restore(): Promise<RestoreResult> {
    if (!available()) return { error: "unavailable" };
    try {
      const boxed = await loadPlugin();
      if (!boxed) return { error: "unavailable" };
      const { customerInfo } = await boxed.plugin.restorePurchases();
      return { found: Object.keys(customerInfo?.entitlements?.active ?? {}).length > 0 };
    } catch (e) { return { error: errorKind(e) }; }
  },

  async manageUrl() {
    if (!available()) return null;
    try {
      const boxed = await loadPlugin();
      const info = boxed ? await boxed.plugin.getCustomerInfo() : null;
      const url = info?.customerInfo?.managementURL;
      if (url) return url;
    } catch { /* fall through to the store's own page */ }
    return isIos ? STORE_MANAGE_URL.ios : isAndroid ? STORE_MANAGE_URL.android : null;
  },
};

/** Test hook: forget module state. */
export function resetRevenueCatForTests() {
  loading = null; packages = {}; loggedIn = undefined; queue = Promise.resolve();
}
