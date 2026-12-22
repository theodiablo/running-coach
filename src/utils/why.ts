import type { SettingsState } from "../types";

// The runner's reason, while it is still about the plan it was written for (docs/motivation.md,
// Part 4): a reason given for one race is not quoted back once the goal has changed.
export const whyNow = (s: Pick<SettingsState, "why" | "whyFor" | "raceDate">): string =>
  (s.whyFor ?? "") === (s.raceDate ?? "") ? (s.why ?? "").trim() : "";
