import { describe, it, expect, beforeEach, vi } from "vitest";

const h = vi.hoisted(() => {
  const calls: string[] = [];
  const impl: Record<string, (a?: unknown) => unknown> = {};
  // A Capacitor plugin is a Proxy that answers `then`; a plain object would hide the boxing rule.
  const plugin = new Proxy({}, {
    get: (_t, name: string) => {
      if (name === "then") return () => { throw new Error("plugin was awaited"); };
      return (arg?: unknown) => { calls.push(name); return Promise.resolve(impl[name]?.(arg)); };
    },
  });
  const native = { isAndroid: true, isIos: false };
  return { calls, impl, plugin, native };
});
vi.mock("../native", () => ({ isNative: true, get isAndroid() { return h.native.isAndroid; }, get isIos() { return h.native.isIos; } }));
vi.mock("@revenuecat/purchases-capacitor", () => ({ Purchases: h.plugin }));

const pkg = (id: string, price: string, extra: Record<string, unknown> = {}) => ({
  identifier: id, product: { priceString: price, price: Number(price.slice(1)), currencyCode: "EUR", pricePerMonthString: "€2.50", introPrice: null, ...extra },
});
const offerings = { current: { annual: pkg("$rc_annual", "€30.00"), monthly: pkg("$rc_monthly", "€4.00") } };

const load = async () => {
  vi.resetModules();
  const rc = await import("./revenuecat");
  rc.resetRevenueCatForTests();
  return rc;
};

beforeEach(() => {
  h.calls.length = 0;
  h.native.isAndroid = true; h.native.isIos = false;
  for (const k of Object.keys(h.impl)) delete h.impl[k];
  vi.stubEnv("VITE_REVENUECAT_KEY_ANDROID", "goog_test");
  vi.stubEnv("VITE_REVENUECAT_KEY_IOS", "");
  h.impl.getOfferings = () => offerings;
});

describe("revenueCatProvider", () => {
  it("is unavailable without the platform's SDK key and never touches the plugin", async () => {
    vi.stubEnv("VITE_REVENUECAT_KEY_ANDROID", "");
    const { revenueCatProvider: p } = await load();
    expect(p.isAvailable()).toBe(false);
    await p.logIn("u1");
    expect(await p.getPlans()).toEqual({ error: "unavailable" });
    expect(await p.purchase("annual")).toEqual({ error: "unavailable" });
    expect(h.calls).toEqual([]);
  });

  it("configures once, then switches accounts with logIn, and logs out", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("u1"); await p.logIn("u1"); await p.logIn("u2"); await p.logOut();
    expect(h.calls).toEqual(["configure", "logIn", "logOut"]);
  });

  it("returns store-localised plans, annual first, with the monthly equivalent", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("u1");
    const plans = await p.getPlans();
    expect(plans).toEqual([
      { id: "annual", priceText: "€30.00", price: 30, currency: "EUR", period: "year", pricePerMonthText: "€2.50", intro: null },
      { id: "monthly", priceText: "€4.00", price: 4, currency: "EUR", period: "month", pricePerMonthText: null, intro: null },
    ]);
  });

  it("reads a free trial from the intro price", async () => {
    const { introOf } = await load();
    expect(introOf({ introPrice: { price: 0, priceString: "€0.00", periodUnit: "DAY", periodNumberOfUnits: 7 } as never }))
      .toEqual({ free: true, priceText: "€0.00", count: 7, unit: "day" });
    expect(introOf({ introPrice: null })).toBeNull();
  });

  it("maps purchase outcomes", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("u1"); await p.getPlans();
    h.impl.purchasePackage = () => ({ customerInfo: {} });
    expect(await p.purchase("annual")).toBe("purchased");
    h.impl.purchasePackage = () => { throw { code: "1", userCancelled: true }; };
    expect(await p.purchase("annual")).toBe("cancelled");
    h.impl.purchasePackage = () => { throw { code: "20" }; };
    expect(await p.purchase("annual")).toBe("pending");
    h.impl.purchasePackage = () => { throw { code: "6" }; };
    const restored = vi.fn(async () => ({ customerInfo: { entitlements: { active: {} } } }));
    h.impl.restorePurchases = restored;
    expect(await p.purchase("annual")).toBe("purchased");
    expect(restored).toHaveBeenCalledTimes(1);
    h.impl.purchasePackage = () => { throw { code: "10" }; };
    expect(await p.purchase("annual")).toEqual({ error: "network" });
    h.impl.purchasePackage = () => { throw new Error("boom"); };
    expect(await p.purchase("monthly")).toEqual({ error: "unknown" });
  });

  it("a rejected plugin call never escapes", async () => {
    const { revenueCatProvider: p } = await load();
    h.impl.configure = () => { throw new Error("native"); };
    await expect(p.logIn("u1")).resolves.toBeUndefined();
    h.impl.getOfferings = () => { throw { code: "35" }; };
    expect(await p.getPlans()).toEqual({ error: "network" }); // retries the failed configure, still down
    delete h.impl.configure;
    h.impl.restorePurchases = () => { throw new Error("x"); };
    expect(await p.restore()).toEqual({ error: "unknown" });
  });

  it("restore reports whether any entitlement came back", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("u1");
    h.impl.restorePurchases = () => ({ customerInfo: { entitlements: { active: { premium: {} } } } });
    expect(await p.restore()).toEqual({ found: true });
    h.impl.restorePurchases = () => ({ customerInfo: { entitlements: { active: {} } } });
    expect(await p.restore()).toEqual({ found: false });
  });

  it("manage url prefers the SDK's and falls back to the store page", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("u1");
    h.impl.getCustomerInfo = () => ({ customerInfo: { managementURL: "https://play.google.com/x" } });
    expect(await p.manageUrl()).toBe("https://play.google.com/x");
    h.impl.getCustomerInfo = () => { throw new Error("x"); };
    expect(await p.manageUrl()).toBe("https://play.google.com/store/account/subscriptions");
  });

  it("a failed account switch never sells to the previous account", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("A");
    h.impl.logIn = () => { throw new Error("down"); };
    await p.logIn("B");
    h.calls.length = 0;
    expect(await p.getPlans()).toEqual({ error: "network" });
    expect(h.calls).toEqual(["logIn"]);
    h.impl.purchasePackage = () => ({ customerInfo: {} });
    expect(await p.purchase("annual")).toEqual({ error: "network" });
    expect(h.calls).not.toContain("purchasePackage");
    expect(await p.restore()).toEqual({ error: "network" });
  });

  it("retries the pending logIn when the page opens, then loads plans", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("A");
    h.impl.logIn = () => { throw new Error("down"); };
    await p.logIn("B");
    h.impl.logIn = () => ({});
    h.calls.length = 0;
    const plans = await p.getPlans();
    expect(Array.isArray(plans)).toBe(true);
    expect(h.calls).toEqual(["logIn", "getOfferings"]);
    h.impl.purchasePackage = () => ({ customerInfo: {} });
    expect(await p.purchase("annual")).toBe("purchased");
  });

  it("retries a failed logIn after a sign-out", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("A"); await p.logOut();
    h.impl.logIn = () => { throw new Error("down"); };
    await p.logIn("A");
    h.impl.logIn = () => ({});
    expect(Array.isArray(await p.getPlans())).toBe(true);
  });

  it("getPlans waits for a configure still in flight", async () => {
    const { revenueCatProvider: p } = await load();
    let release!: () => void;
    h.impl.configure = () => new Promise<void>(r => { release = r; });
    const login = p.logIn("A");
    const plans = p.getPlans();
    await new Promise(r => setTimeout(r, 0));
    release();
    await login;
    expect(Array.isArray(await plans)).toBe(true);
  });

  it("purchase refuses packages cached for another account", async () => {
    const { revenueCatProvider: p } = await load();
    await p.logIn("A"); await p.getPlans();
    await p.logIn("B");
    h.impl.purchasePackage = () => ({ customerInfo: {} });
    expect(await p.purchase("annual")).toEqual({ error: "unavailable" });
    expect(h.calls).not.toContain("purchasePackage");
  });
});

describe("intro eligibility on iOS", () => {
  const trial = { price: 0, priceString: "€0.00", periodUnit: "DAY", periodNumberOfUnits: 7 };
  const withTrial = {
    current: {
      annual: pkg("$rc_annual", "€30.00", { identifier: "yr", introPrice: trial }),
      monthly: pkg("$rc_monthly", "€4.00", { identifier: "mo", introPrice: trial }),
    },
  };
  const iosPlans = async () => {
    h.native.isAndroid = false; h.native.isIos = true;
    vi.stubEnv("VITE_REVENUECAT_KEY_IOS", "appl_test");
    h.impl.getOfferings = () => withTrial;
    const { revenueCatProvider: p } = await load();
    await p.logIn("u1");
    return p.getPlans();
  };

  it("keeps the trial only for products the store says are eligible", async () => {
    h.impl.checkTrialOrIntroductoryPriceEligibility = () => ({ yr: { status: 2 }, mo: { status: 1 } });
    const plans = await iosPlans() as { id: string; intro: unknown }[];
    expect(plans.find(x => x.id === "annual")?.intro).toMatchObject({ free: true, count: 7 });
    expect(plans.find(x => x.id === "monthly")?.intro).toBeNull();
  });

  it("drops the trial on unknown status or a failed check", async () => {
    h.impl.checkTrialOrIntroductoryPriceEligibility = () => ({ yr: { status: 0 }, mo: { status: 3 } });
    expect((await iosPlans() as { intro: unknown }[]).map(x => x.intro)).toEqual([null, null]);
    h.impl.checkTrialOrIntroductoryPriceEligibility = () => { throw new Error("x"); };
    expect((await iosPlans() as { intro: unknown }[]).map(x => x.intro)).toEqual([null, null]);
  });

  it("android keeps the intro without asking", async () => {
    h.impl.getOfferings = () => withTrial;
    const { revenueCatProvider: p } = await load();
    await p.logIn("u1");
    const plans = await p.getPlans() as { intro: unknown }[];
    expect(plans[0]!.intro).not.toBeNull();
    expect(h.calls).not.toContain("checkTrialOrIntroductoryPriceEligibility");
  });
});
