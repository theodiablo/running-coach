import type { Run } from "../types";
import { isRecordedArrival, type RunPrefill } from "./runPrefill";

// Whether a just-saved run asks the coach for its debrief (docs/coach-agent.md "Post-run debrief"): premium
// only, a run saved through the review flow (never a typed one, a batch or a provider import). The server
// applies the same lines again; this one exists so a free runner makes no request at all.
export function wantsDebrief(isPremium: boolean, prefill: RunPrefill | null | undefined, saved: readonly Run[]): boolean {
  if (!isPremium || !isRecordedArrival(prefill) || saved.length !== 1) return false;
  const run = saved[0];
  return !!run.id && !run.extId && !run.hcId;
}
