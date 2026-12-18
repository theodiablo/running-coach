// Client half of the premium seam. Server truth is profiles.premium_until / premium_since, service-role-writable ONLY.
// This reads the caller's own row (RLS "profiles read own") purely for UI and is NEVER the gate: every premium feature
// is enforced server-side in its edge function. Never touches `db`/app_state, which is client-writable.

// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as sharedPremium from "../supabase/functions/_shared/premium.mjs";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as sharedFeatures from "../supabase/functions/_shared/features.mjs";
import { supabase } from "./supabase";

export type FeatureName = "premium";
export const hasFeature: (name: FeatureName, ctx?: { userFeatures?: readonly string[] | null; globalFeatures?: readonly string[] | null }) => boolean =
  (sharedFeatures as { hasFeature: never }).hasFeature;
const featuresFrom: (res: { data?: unknown; error?: unknown } | null, column: string) => string[] =
  (sharedFeatures as { featuresFrom: never }).featuresFrom;

// The entitlement predicate itself lives with the edge functions so client and
// server can't drift on what counts as premium — see that file for why anything
// unparseable is deliberately FREE. Pure, so it can be re-evaluated on every
// render (an expiry flips the UI without a refetch).
export const isPremiumActive: (premiumUntil: string | null | undefined, now?: number) => boolean =
  (sharedPremium as { isPremiumActive: (u: string | null | undefined, now?: number) => boolean }).isPremiumActive;

export interface PremiumState { until: string | null; features: string[] }

// Read the caller's own premium_until AND per-account feature flags in ONE request. NEVER throws: any failure resolves
// free / no flags, so a failed fetch degrades the UI instead of blocking the app; safe because the server is the real
// gate. A missing `features` column (42703: functions/app deploy before the migration) must not demote a premium
// runner, so that one error re-reads premium_until alone.
export async function fetchPremiumState(uid: string): Promise<PremiumState> {
  try {
    let { data, error } = await supabase
      .from("profiles").select("premium_until, features").eq("id", uid).maybeSingle();
    if (error?.code === "42703") {
      ({ data, error } = await supabase
        .from("profiles").select("premium_until").eq("id", uid).maybeSingle());
    }
    if (error) return { until: null, features: [] };
    const value = data?.premium_until;
    return { until: typeof value === "string" ? value : null, features: featuresFrom({ data, error: null }, "features") };
  } catch {
    return { until: null, features: [] };
  }
}

export async function fetchPremiumUntil(uid: string): Promise<string | null> {
  return (await fetchPremiumState(uid)).until;
}

// The globally-enabled flags (app_config.enabled_features, world-readable). Cached for the session once read;
// a failure (offline, column missing) is no flags and is retried on the next call.
let globalFeaturesRead: Promise<string[]> | null = null;
export function fetchGlobalFeatures(): Promise<string[]> {
  if (!globalFeaturesRead) {
    const read = (async () => {
      const { data, error } = await supabase.from("app_config").select("enabled_features").eq("id", 1).maybeSingle();
      if (error) throw error;
      return featuresFrom({ data, error: null }, "enabled_features");
    })();
    globalFeaturesRead = read;
    read.catch(() => { if (globalFeaturesRead === read) globalFeaturesRead = null; });
  }
  return globalFeaturesRead.catch(() => []);
}

// Test seam: forget the session cache.
export const resetGlobalFeaturesCache = () => { globalFeaturesRead = null; };
