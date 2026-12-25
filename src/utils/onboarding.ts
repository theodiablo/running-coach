// Onboarding flow shape, pure so branch sequencing is unit-testable. Branches on `intent`:
// race (picker + goal), getting started (training-only), live-follow (no plan: race,
// device readiness, share link). All branches share an identical
// [welcome, source, intent] prefix and the health gate; plan branches end on a summary.
import { ymd } from "./format";
import type { HealthAck, HrMethod, Intent, RunsWith, SettingsState, WatchBrand } from "../types";

export type OnboardingStep =
  | "welcome" | "source" | "intent" | "race" | "raceGoal" | "training" | "week" | "hr" | "health" | "summary"
  | "liveRace" | "liveReady" | "liveLink";

// `android`: only Android has readiness rows past location (iOS asks for location when the
// recorder opens, and a skippable checklist before an OS prompt fails App Review 5.1.1(iv)).
export function onboardingSteps(intent: Intent | string | undefined, { android = false }: { android?: boolean } = {}): OnboardingStep[] {
  if (intent === "live") return ["welcome", "source", "intent", "liveRace", ...(android ? ["liveReady" as const] : []), "liveLink", "health"];
  const tail: OnboardingStep[] = ["hr", "health", "summary"];
  // "You" (level, goal) and "your week" (days, time, style) are two screens: as one it ran past two.
  if (intent === "fitness") return ["welcome", "source", "intent", "training", "week", ...tail];
  // Default (intent unset or "race") — the race branch.
  return ["welcome", "source", "intent", "race", "raceGoal", "week", ...tail];
}

export type OnboardingResult = {
  name: string;
  plan: Partial<SettingsState> | null;
  hr: Partial<SettingsState> | null;
  hrMethod: HrMethod | null;
  runsWith?: RunsWith | null;
  watchBrand?: WatchBrand | null;
  healthAck: NonNullable<HealthAck>;
  live: { editionId: string | null; linkSent: boolean } | null;
};

// The settings a finished onboarding commits. `plan` carries the race-shaped
// fields incl. targetEditionId; the scaffolding (onboardStep/intent) is cleared;
// the one-time signposts are seeded `false` so they only reach accounts that
// onboard from this version on (see the SettingsState comment).
export function onboardedSettings(settings: SettingsState, { name, plan, hr, hrMethod, runsWith, watchBrand, healthAck, live }: OnboardingResult): SettingsState {
  const next: SettingsState = {...settings, name, onboarded: true, onboardStep: 0, intent: null, healthAck,
    coachIntroSeen: false, coachOverdueIntroSeen: false, feedbackIntroSeen: false, ...plan, ...(hr || {}),
    ...(hrMethod ? {hrMethod} : {}),
    // "A watch" seeds Home's one-time connect nudge; every other answer (or none) leaves it absent.
    ...(runsWith ? {runsWith, ...(runsWith === "watch" && watchBrand ? {watchBrand} : {})} : {}),
    ...(runsWith === "watch" ? {watchConnectSeen: false} : {}),
    // The live branch's race is a participation, never the plan target, and
    // race fields left by a plan branch the runner backed out of are dropped.
    ...(live ? {liveFirst: true, liveLinkSent: live.linkSent, raceBridgeSeen: false, targetEditionId: null,
      raceDate: "", distanceKm: "", goalSec: "", raceElevation: 0, goalKind: "race" as const} : {})};
  if (runsWith && !(runsWith === "watch" && watchBrand)) delete next.watchBrand;
  return next;
}

// buildPlan needs a date and a distance (a plan branch may have skipped straight
// to the gate), and the live branch never builds one. A block plan (the fitness
// branch) has no date, only the distance its blocks build towards.
export const onboardingBuildsPlan = (next: Pick<SettingsState, "distanceKm" | "raceDate" | "goalKind">, live: boolean, today = ymd(new Date())) =>
  !live && !!next.distanceKm && (next.goalKind === "block" || String(next.raceDate || "") > today);
