import type { BillingPlan } from "../billing/types";

const MIN_PCT = 5;

/** Whole percent the yearly plan saves against twelve months of the monthly one, rounded down; null when it can't be claimed. */
export function yearlySavingPct(plans: readonly BillingPlan[]): number | null {
  const annual = plans.find(p => p.id === "annual"), monthly = plans.find(p => p.id === "monthly");
  if (!annual?.price || !monthly?.price || !annual.currency || annual.currency !== monthly.currency) return null;
  const pct = Math.floor((1 - annual.price / (monthly.price * 12)) * 100 + 1e-9);
  return pct >= MIN_PCT ? pct : null;
}

/** The store's price text without empty decimals: "€30.00" reads "€30", "30,00 €" reads "30 €"; "€2.50" and "1.000" are left alone. */
export const tidyPrice = (text: string): string => text.replace(/(\d)[.,]00(?![\d.,])/, "$1");
