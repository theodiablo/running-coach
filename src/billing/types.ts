export type PlanId = "annual" | "monthly";
export type PlanPeriod = "year" | "month";

export type IntroOffer = {
  free: boolean;
  priceText: string;
  count: number;
  unit: "day" | "week" | "month" | "year";
};

export type BillingPlan = {
  id: PlanId;
  /** Store-localised, straight from the store. Never build one by hand. */
  priceText: string;
  /** The amount behind priceText, for comparing plans only: never shown. Null when the store gives none. */
  price: number | null;
  currency: string | null;
  period: PlanPeriod;
  /** Store-localised monthly equivalent, only for the annual plan and only when the store gives one. */
  pricePerMonthText: string | null;
  intro: IntroOffer | null;
};

/** `error` is a coarse enum for telemetry and copy, never a store message. */
export type BillingErrorKind = "network" | "not_allowed" | "unavailable" | "store" | "unknown";
export type PurchaseResult = "purchased" | "cancelled" | "pending" | { error: BillingErrorKind };
export type RestoreResult = { found: boolean } | { error: BillingErrorKind };

export type BillingProvider = {
  isAvailable(): boolean;
  /** Bind the store customer to the account; configures the SDK on first use. Never rejects. */
  logIn(userId: string): Promise<void>;
  /** Back to anonymous. Never rejects. */
  logOut(): Promise<void>;
  getPlans(): Promise<BillingPlan[] | { error: BillingErrorKind }>;
  purchase(plan: PlanId): Promise<PurchaseResult>;
  restore(): Promise<RestoreResult>;
  manageUrl(): Promise<string | null>;
};
