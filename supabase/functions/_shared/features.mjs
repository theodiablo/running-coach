// Per-account feature flags: profiles.features (one account) + app_config.enabled_features (everyone).
// One definition for the app and the edge functions. Fail closed: anything unreadable is OFF.
// Plain ESM: imported by Deno, Vitest and the browser bundle. docs/monetization.md "Rollout by feature flag".

// Known flags; any other name in either list is ignored.
export const FEATURES = ["premium"];

const clean = (list) => (Array.isArray(list) ? list.filter((f) => typeof f === "string" && FEATURES.includes(f)) : []);

// Global on OR this account has it.
export function hasFeature(name, { userFeatures, globalFeatures } = {}) {
  if (!FEATURES.includes(name)) return false;
  return clean(globalFeatures).includes(name) || clean(userFeatures).includes(name);
}

// A read result as the list it holds; any error or malformed value is no flags.
export const featuresFrom = (res, column) =>
  !res || res.error || !Array.isArray(res.data?.[column]) ? [] : clean(res.data[column]);

// Server side (service-role client): is `name` on for this account? Never throws; a failed read, a missing
// column (42703) or a not-yet-applied migration all mean off.
export async function accountHasFeature(admin, userId, name) {
  try {
    const [user, global] = await Promise.all([
      admin.from("profiles").select("features").eq("id", userId).maybeSingle(),
      admin.from("app_config").select("enabled_features").eq("id", 1).maybeSingle(),
    ]);
    return hasFeature(name, {
      userFeatures: featuresFrom(user, "features"),
      globalFeatures: featuresFrom(global, "enabled_features"),
    });
  } catch {
    return false;
  }
}
