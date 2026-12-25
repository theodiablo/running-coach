// "How did you find Running Coach?", asked once in onboarding and kept as monthly totals,
// never with the account: docs/telemetry.md ("Non-personal server counters").
import { supabase } from "../supabase";

// A new answer is a migration: the table's check lists these plus "unanswered".
export const SIGNUP_SOURCES = ["friend", "shared_run", "live", "flyer", "store", "search", "other"] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];

// Best-effort: a failed count is dropped, never retried or surfaced.
export function countSignupSource(source: SignupSource | null) {
  try {
    void supabase.rpc("signup_source_count", { p_source: source ?? "unanswered" })
      .then(({ error }) => { if (error) console.warn("signup_source_count failed", error.message); }, () => {});
  } catch {
    /* counting must never break onboarding */
  }
}
