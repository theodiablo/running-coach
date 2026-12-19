import type { Run } from "../types";
import { isRecordedArrival, type RunPrefill } from "./runPrefill";

// Whether a just-saved run asks the coach for its debrief (docs/coach-agent.md "Post-run debrief"): premium
// only, a run saved through the review flow (never a typed one, a batch or a provider import). Only this
// check keeps a typed run from asking: the server gates premium and imports, not typing.
export function wantsDebrief(isPremium: boolean, prefill: RunPrefill | null | undefined, saved: readonly Run[]): boolean {
  if (!isPremium || !isRecordedArrival(prefill) || saved.length !== 1) return false;
  const run = saved[0]!;
  return !!run.id && !run.extId && !run.hcId;
}
