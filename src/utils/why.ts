import type { SettingsState } from "../types";

// The runner's reason, while it is still about the plan it was written for (docs/motivation.md,
// Part 4): a reason given for one race is not quoted back once the goal has changed.
export const whyNow = (s: Pick<SettingsState, "why" | "whyFor" | "raceDate">): string =>
  (s.whyFor ?? "") === (s.raceDate ?? "") ? (s.why ?? "").trim() : "";

// What a rebuild writes: retyped, the reason is the new goal's; untouched, it is carried only while the goal stands.
export const whyForGoal = (s: Pick<SettingsState, "why" | "whyFor" | "raceDate">, typed: string, date: string, sameGoal: boolean) => {
  const why = typed.trim();
  return why !== whyNow(s) || sameGoal ? {why, whyFor: date} : {why: "", whyFor: ""};
};
