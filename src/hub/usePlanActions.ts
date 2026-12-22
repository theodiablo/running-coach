import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { db } from "../db";
import { STORAGE_KEYS } from "../constants";
import { track } from "../telemetry";
import { buildPlan, carryProgress, type PlanSessionInput } from "../utils/plan";
import { liveHorizon } from "../utils/horizon";
import { recentRace, goalKind } from "../utils/recovery";
import { buildOpenPlan } from "../utils/openPlan";
import { findEdition, editionLabel, secondaryRaces } from "../utils/races";
import type { RaceDateChange } from "../utils/races";
import { ymd } from "../utils/format";
import { syncFieldGoal } from "../raceField";
import { syncGroupGoal } from "../raceGroup";
import type { Participation, Plan, RacesState, Run, SettingsState, ToastAction } from "../types";

// The participations with `editionId`'s goal set, or the same array when there's nothing to change.
export function withGoal(parts: Participation[], editionId: string | null | undefined, goalSec: number) {
  if (!editionId || !goalSec || !parts.some(p => p.editionId === editionId && p.goalSec !== goalSec)) return parts;
  return parts.map(p => p.editionId === editionId ? { ...p, goalSec } : p);
}

// The plan-rebuilding handlers the hub hands to its views: they read the hub's current state
// and write it back through the hub's own savers, so every change is still mirrored to `db` there.
export function usePlanActions({ plan, settings, races, runs, uid, setPlan, savePlan, restorePlan, saveSettings, saveRaces, commitRaces, showToast }: {
  plan: Plan | null;
  settings: SettingsState;
  races: RacesState;
  runs: Run[];
  uid: string | null;
  setPlan: (p: Plan) => void;
  savePlan: (p: Plan) => void;
  restorePlan: (p: Plan) => void;
  saveSettings: (s: SettingsState) => void;
  saveRaces: (r: RacesState) => void;
  commitRaces: (r: RacesState) => void;
  showToast: (msg: string, type?: string, action?: ToastAction) => void;
}) {
  const { t } = useTranslation();
  // Toggle whether a wishlisted race is folded into the current plan: persists the flag and,
  // with an active plan, rebuilds it keeping done/skipped. False when there is no plan or race.
  // The plan a rebuild with these settings would produce (progress carried), or null when none applies.
  const rebuiltPlan = (s: SettingsState, parts: Participation[]): Plan | null => {
    // A plan with no race folds the races in too: rebuilt from what it was built for.
    if (plan && goalKind(plan) !== "race") {
      const g = plan.goal;
      const built = buildOpenPlan(s, {
        kind: goalKind(plan) as "block" | "open", target: g?.target ?? "healthy", light: !!g?.light,
        distanceKm: Number(g?.distanceKm) || Number(s.distanceKm) || 10, goalSec: g?.paceSource === "goal" ? s.goalSec : "",
      }, { runs, races: secondaryRaces(parts, null), afterRace: recentRace({ plan, participations: parts, runs, settings: s }, ymd(new Date())) });
      return carryProgress(plan, built, "rebuild");
    }
    // A race already run is not rebuilt: it would collapse the plan and drop its recovery.
    if (!plan || !s.raceDate || !s.distanceKm || s.raceDate <= ymd(new Date())) return null;
    const np = buildPlan(s.raceDate, s.goalSec, s.planSessions, s.distanceKm, s.raceElevation,
      { recentRuns: runs, races: secondaryRaces(parts, s.targetEditionId), mainEditionId: s.targetEditionId ?? null,
        style: s.planStyle, level: s.trainingLevel, runWalk: s, recovery: true,
        afterRace: recentRace({ plan, participations: parts, runs, settings: s }, ymd(new Date())) });
    return carryProgress(plan, np, "rebuild");
  };
  const rebuildPlanWith = (s: SettingsState, parts: Participation[]) => {
    const next = rebuiltPlan(s, parts);
    if (next) savePlan(next);
    return !!next;
  };

  // The training target's goal drives the plan's paces: preview the rebuild, then apply it with an Undo.
  const previewTargetGoal = (goalSec: number) =>
    plan && goalKind(plan) === "race" ? rebuiltPlan({ ...settings, goalSec }, races.participations || []) : null;
  const updateTargetGoal = (goalSec: number) => {
    const prevSettings = settings, prevPlan = plan, prevRaces = races;
    const next = { ...settings, goalSec };
    saveSettings(next);
    // The goal also rides on the race itself, so it is still there once another race is the target.
    const parts = withGoal(races.participations || [], settings.targetEditionId, goalSec);
    if (parts !== races.participations) commitRaces({ ...races, participations: parts });
    const rebuilt = !!plan && goalKind(plan) === "race" && rebuildPlanWith(next, parts);
    const fieldEdition = settings.targetEditionId;
    if (uid && fieldEdition) { void syncFieldGoal(uid, fieldEdition, goalSec); void syncGroupGoal(uid, fieldEdition, goalSec); }
    showToast(t(rebuilt ? "races.goal.planUpdated" : "races.goal.saved"), "ok", { label: t("common.undo"), onClick: () => {
      if (uid && fieldEdition) {
        const before = Number(prevSettings.goalSec) || null;
        void syncFieldGoal(uid, fieldEdition, before);
        void syncGroupGoal(uid, fieldEdition, before);
      }
      saveSettings(prevSettings);
      commitRaces(prevRaces);
      if (rebuilt && prevPlan) restorePlan(prevPlan);
    } });
  };

  // The challenging-horizon note's "run N days a week" (src/utils/horizon.ts): the days become a custom layout.
  const updatePlanDays = (planSessions: PlanSessionInput[]) => {
    const prevSettings = settings, prevPlan = plan;
    const next = { ...settings, planSessions, availabilityMode: "custom" as const, availDays: planSessions.length };
    if (!prevPlan || !rebuildPlanWith(next, races.participations || [])) return;
    saveSettings(next);
    showToast(t("plan.horizon.toastDays"), "ok", { label: t("common.undo"), onClick: () => {
      saveSettings(prevSettings);
      restorePlan(prevPlan);
      showToast(t("plan.toast.restored"));
    } });
  };
  // Shown while the weeks ahead still break the ramp AND a rebuild today would too, which is where its fixes come from.
  const horizonNote = useMemo(() => {
    return liveHorizon(plan, () => rebuiltPlan(settings, races.participations || [])?.horizon);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- rebuiltPlan reads exactly these
  }, [plan, settings, races, runs]);
  // Not savePlan: dismissing a heads-up is not a new plan.
  const dismissHorizon = () => {
    if (!plan?.horizon) return;
    const next = { ...plan, horizon: { ...plan.horizon, dismissed: true } };
    setPlan(next);
    db.set(STORAGE_KEYS.PLAN, next);
  };

  const setRaceInPlan = (editionId: string, inPlan: boolean) => {
    const prevRaces = races;
    const parts = (races.participations || []).map(p => p.editionId === editionId ? { ...p, inPlan } : p);
    saveRaces({ ...races, participations: parts });
    if (inPlan) track("plan_race_added", {});
    const prevPlan = plan;
    if (prevPlan && rebuildPlanWith(settings, parts)) {
      showToast(t(inPlan ? "plan.toast.raceAdded" : "plan.toast.raceRemoved"), "ok", { label: t("common.undo"), onClick: () => {
        commitRaces(prevRaces);
        restorePlan(prevPlan);
        showToast(t("plan.toast.restored"));
      } });
    }
  };

  // A race's catalogue date moved after the user planned around it: adopt the
  // new date on their list and, when the plan uses the race, rebuild around it.
  const applyRaceDateChange = (c: RaceDateChange) => {
    const prevRaces = races, prevSettings = settings, prevPlan = plan;
    const joined = findEdition(c.editionId);
    const label = joined ? editionLabel({ name: String(joined.name) }, joined.edition) : null;
    const parts = (races.participations || []).map(p => p.editionId === c.editionId
      ? { ...p, raceDate: c.newDate, ...(label ? { label } : {}) } : p);
    saveRaces({ ...races, participations: parts });
    // A target moved to a date already run can't be rebuilt, so the plan's race date stays put too.
    const moveTarget = c.isTarget && c.newDate > ymd(new Date());
    // The runner's reason is about the race, not its date: it moves with it (src/utils/why.ts).
    const whyMoves = !!settings.why && (settings.whyFor ?? "") === (settings.raceDate ?? "");
    const nextSettings = moveTarget ? { ...settings, raceDate: c.newDate, ...(whyMoves && { whyFor: c.newDate }) } : settings;
    if (moveTarget) saveSettings(nextSettings);
    const inPlan = c.isTarget ? moveTarget : parts.some(p => p.editionId === c.editionId && p.inPlan);
    const rebuilt = inPlan && rebuildPlanWith(nextSettings, parts);
    showToast(t(rebuilt ? "races.dateChange.planUpdated" : "races.dateChange.updated"), "ok", { label: t("common.undo"), onClick: () => {
      commitRaces(prevRaces);
      if (moveTarget) saveSettings(prevSettings);
      if (rebuilt && prevPlan) restorePlan(prevPlan);
    } });
  };
  const keepRaceDate = (c: RaceDateChange) =>
    saveRaces({ ...races, dateAcks: { ...(races.dateAcks || {}), [c.editionId]: c.newDate } });

  return { previewTargetGoal, updateTargetGoal, updatePlanDays, horizonNote, dismissHorizon, setRaceInPlan, applyRaceDateChange, keepRaceDate };
}
