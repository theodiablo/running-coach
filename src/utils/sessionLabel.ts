import { runwalkRatio } from "./sessionSteps";

type Labelled = Parameters<typeof runwalkRatio>[0] & { type: string; desc?: string };

// A Run/Walk style session is typed WALK (its pace is the walk pace) but it is run/walk intervals, not a walk.
export const sessionTypeKey = (s: Labelled) =>
  s.type === "WALK" && (runwalkRatio(s, s.desc || "")?.runSec ?? 0) > 0 ? "common.runWalkType" : "common.types." + s.type;
