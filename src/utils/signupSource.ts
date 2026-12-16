// "How did you find Running Coach?", asked once in onboarding and kept as daily totals,
// never with the account: docs/telemetry.md ("Non-personal server counters").
import { supabase } from "../supabase";
import { platform } from "../native";

// A new answer is a migration: the table's check lists these plus "unanswered".
export const SIGNUP_SOURCES = ["friend", "shared_run", "live", "flyer", "store", "search", "other"] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];

// Best-effort: a failed count is dropped, never retried or surfaced.
export function countSignupSource(source: SignupSource | null) {
  try {
    const p_platform = platform === "ios" || platform === "android" ? platform : "web";
    void supabase.rpc("signup_source_count", { p_source: source ?? "unanswered", p_platform })
      .then(({ error }) => { if (error) console.warn("signup_source_count failed", error.message); }, () => {});
  } catch {
    /* counting must never break onboarding */
  }
}
