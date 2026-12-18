// Per-account feature flags: profiles.features (one account) + app_config.enabled_features (everyone).
// Client-side hiding only, never a gate. Fail closed: anything unreadable is OFF. docs/monetization.md "Rollout by feature flag".

export type FeatureName = "premium" | "share_links" | "garmin_intro";
export const FEATURES: readonly FeatureName[] = ["premium", "share_links", "garmin_intro"];

const clean = (list: unknown): string[] =>
  Array.isArray(list) ? list.filter((f): f is string => typeof f === "string" && (FEATURES as readonly string[]).includes(f)) : [];

type Lists = { userFeatures?: unknown; globalFeatures?: unknown };

// Global on OR this account has it.
export function hasFeature(name: string, { userFeatures, globalFeatures }: Lists = {}): boolean {
  if (!(FEATURES as readonly string[]).includes(name)) return false;
  return clean(globalFeatures).includes(name) || clean(userFeatures).includes(name);
}

// A read result as the list it holds; any error or malformed value is no flags.
export function featuresFrom(res: { data?: unknown; error?: unknown } | null | undefined, column: string): string[] {
  const list = (res?.data as Record<string, unknown> | null | undefined)?.[column];
  return !res || res.error || !Array.isArray(list) ? [] : clean(list);
}
