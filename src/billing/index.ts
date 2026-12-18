// Vendor-agnostic purchase seam, the twin of src/telemetry/index.ts. Only ./revenuecat.ts
// imports an SDK. Premium itself is never decided here: see docs/monetization.md.
import { isAndroid, isIos } from "../native";
import { revenueCatProvider } from "./revenuecat";
import type { BillingErrorKind, BillingPlan, PlanId, PurchaseResult, RestoreResult } from "./types";

export type { BillingErrorKind, BillingPlan, IntroOffer, PlanId, PurchaseResult, RestoreResult } from "./types";

const provider = revenueCatProvider;

/** Native shell with this platform's SDK key built in. False on the web. */
export const billingAvailable = () => provider.isAvailable();
export const billingLogIn = (userId: string) => provider.logIn(userId);
export const billingLogOut = () => provider.logOut();
export const getPlans = (): Promise<BillingPlan[] | { error: BillingErrorKind }> => provider.getPlans();
export const purchase = (plan: PlanId): Promise<PurchaseResult> => provider.purchase(plan);
export const restore = (): Promise<RestoreResult> => provider.restore();
export const manageUrl = () => provider.manageUrl();

/** Opens the store's subscription page. Android must not use @capacitor/browser (Custom Tabs can kill the process): see UpdatePrompt. */
export async function openManage(): Promise<boolean> {
  const url = await provider.manageUrl();
  if (!url) return false;
  if (isAndroid) { window.location.assign(url); return true; }
  try {
    if (isIos) {
      const { Browser } = await import("@capacitor/browser");
      await Browser.open({ url });
    } else window.open(url, "_blank", "noopener");
    return true;
  } catch { return false; }
}
