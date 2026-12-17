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
  return { calls, impl, plugin };
});
vi.mock("../native", () => ({ isNative: true, isAndroid: true, isIos: false }));
vi.mock("@revenuecat/purchases-capacitor", () => ({ Purchases: h.plugin }));

const pkg = (id: string, price: string, extra: Record<string, unknown> = {}) => ({
  identifier: id, product: { priceString: price, pricePerMonthString: "€2.50", introPrice: null, ...extra },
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
      { id: "annual", priceText: "€30.00", period: "year", pricePerMonthText: "€2.50", intro: null },
      { id: "monthly", priceText: "€4.00", period: "month", pricePerMonthText: null, intro: null },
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
    expect(await p.purchase("annual")).toBe("purchased");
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
    expect(await p.getPlans()).toEqual({ error: "unavailable" }); // not logged in: plugin untouched
    h.impl.restorePurchases = () => { throw new Error("x"); };
    expect(await p.restore()).toEqual({ error: "unknown" });
  });

  it("restore reports whether any entitlement came back", async () => {
    const { revenueCatProvider: p } = await load();
    h.impl.restorePurchases = () => ({ customerInfo: { entitlements: { active: { premium: {} } } } });
    expect(await p.restore()).toEqual({ found: true });
    h.impl.restorePurchases = () => ({ customerInfo: { entitlements: { active: {} } } });
    expect(await p.restore()).toEqual({ found: false });
  });

  it("manage url prefers the SDK's and falls back to the store page", async () => {
    const { revenueCatProvider: p } = await load();
    h.impl.getCustomerInfo = () => ({ customerInfo: { managementURL: "https://play.google.com/x" } });
    expect(await p.manageUrl()).toBe("https://play.google.com/x");
    h.impl.getCustomerInfo = () => { throw new Error("x"); };
    expect(await p.manageUrl()).toBe("https://play.google.com/store/account/subscriptions");
  });
});
