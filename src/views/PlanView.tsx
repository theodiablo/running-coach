import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronDown, Plus, SlidersHorizontal, X } from "lucide-react";
import { dayName } from "../i18n";
import { addDays, fmt, ymd } from "../utils/format";
import { runnerAge } from "../utils/hr";
import { editionLabel, findEdition, secondaryRaces } from "../utils/races";
import { routeSuggestEnabled } from "../constants";
import { WhyField } from "../components/WhyField";
import { whyNow, whyForGoal } from "../utils/why";
import { GoalConfigurator } from "../components/GoalConfigurator";
import { PlanInfo } from "../components/PlanInfo";
import { HorizonNote } from "../components/HorizonNote";
import type { HorizonCheck } from "../utils/horizon";
import { StylePicker } from "../components/StylePicker";
import { runWalkConfig, type RunWalkConfig } from "../utils/runwalk";
import { AvailabilityEditor } from "../components/AvailabilityEditor";
import { PlanSessionRow } from "../components/PlanSessionRow";
import { SessionEditSheet, type SessionEditTarget } from "../modals/SessionEditSheet";
import { addSlot, isEditableSession, type SessionEdit } from "../utils/planEdit";
import { RebuildPreview } from "../components/RebuildPreview";
import { ChangePlanSheet, type ChangePlanChoice } from "../modals/ChangePlanSheet";
import { DidItSheet } from "../modals/DidItSheet";
import { ReconcileSheet } from "../modals/ReconcileSheet";
import { candidateRuns, canMoveSessionTo } from "../utils/sessionMatch";
import { track } from "../telemetry";
import { styleMeta, isStyleId, recommendStyle, stylePacing, type StyleId } from "../utils/planStyles";
import { sessionsFromSimple, clampDays, isBand, type AvailabilityMode, type DurationBand } from "../utils/availability";
import type { CoachSessionContext, CoachSource, OpenTarget, Plan, PlanPrefill, PlanSession, PlanWeek, RacesState, Run, RunActivity, SettingsPage, SettingsState, ToastAction } from "../types";
import { canRecordSession, carryProgress, isElapsedWeek, planSessionPrefill, sessionRecorderActivity, weekStart, type BuildPlanOptions, type PlanSessionInput } from "../utils/plan";
import { overdueByWeek } from "../utils/overdue";
import { planPhase } from "../utils/planPhase";
import { recentRace, goalKind } from "../utils/recovery";
import { buildOpenPlan, openSettingsPatch } from "../utils/openPlan";
import { OPEN_TARGETS } from "../utils/openBlocks";
import { diffPlans } from "../utils/planDiff";
import { dayStart, useToday } from "../hooks/useToday";

// The plan list shows weeks still ahead first and pushes finished ones to the
// bottom, so "now" is always at the top without having to scroll to it. A
// rebuild keeps up to 8 elapsed weeks, so `past` is a real list, not a stub.
const splitWeeks = (plan: Plan | null, today: Date) => {
  const weeks = plan?.weeks || [];
  return {
    upcoming: weeks.filter(w => !isElapsedWeek(w, today)),
    past:     weeks.filter(w => isElapsedWeek(w, today)),
  };
};

const sameWeekGrid = (a: Plan | null, b: Plan | null) =>
  !!a && !!b && a.weeks.length === b.weeks.length &&
  a.weeks.every((w, i) => w.weekNumber === b.weeks[i]!.weekNumber && w.startDate === b.weeks[i]!.startDate);

// The week we auto-expand and label "week n of m": the current one, else the
// next one up (plan not started yet), else the last (race already run).
const focusWeek = (plan: Plan | null, today: Date): number | null => {
  const { upcoming, past } = splitWeeks(plan, today);
  return upcoming[0]?.weekNumber ?? past[past.length - 1]?.weekNumber ?? null;
};

type PlanViewProps = {
  plan: Plan | null;
  settings: SettingsState;
  runs: Run[];
  races: RacesState | null;
  savePlan: (plan: Plan) => void;
  // Puts back a plan the runner already had (undo) — not a new generation.
  restorePlan: (plan: Plan) => void;
  saveSettings: (settings: SettingsState) => void;
  buildPlan: (
    raceDate: string,
    goalSec: number | string,
    planSessions: PlanSessionInput[],
    distanceKm: number | string,
    raceElevation: number | string,
    opts?: BuildPlanOptions,
  ) => Plan;
  toggleSess: (weekNumber: number, sessionId: string) => void;
  skipSess: (weekNumber: number, sessionId: string) => void;
  editSession: (edit: SessionEdit, warnings: number) => void;
  // Names the saved run that settled a session ("I did it" → a run already saved).
  linkSess?: (weekNumber: number, sessionId: string, runId: string, date?: string) => void;
  openSettings: (page?: SettingsPage) => void;
  openCoach: (session?: CoachSessionContext | null, source?: CoachSource) => void;
  openTracker: (link?: { wNum: number; sId: string; findRouteKm?: number }) => void;
  openIndoor: (link?: { wNum: number; sId: string; activity?: RunActivity | undefined }) => void;
  goLog: (prefill: Partial<Run>) => void;
  showToast: (msg: string, type?: string, action?: ToastAction) => void;
  updatePlanDays?: (planSessions: PlanSessionInput[]) => void;
  updateTargetGoal?: (goalSec: number) => void;
  horizonNote?: HorizonCheck | null;
  dismissHorizon?: () => void;
  planPrefill?: PlanPrefill | null;
  clearPlanPrefill?: () => void;
  // Bumped when the coach's "change your goal" link is followed: the view opens
  // in its editor, on the goal section, instead of the plan being questioned.
  openEditNonce?: number;
  // Bumped by a "Change my plan" door elsewhere (Home): the view opens on its sheet.
  openChangeNonce?: number;
  // "Find a route" is premium; a free runner in the cohort reaches the tracker's taste or teaser, never the working finder.
  isPremium?: boolean;
  // Premium affordances may show for this account (feature flag).
  premiumOpen?: boolean;
  // Opens the "What's next?" sheet (manual variant) from the finished-plan button.
  openWhatsNext?: () => void;
};

// A race date already behind us is not a draft worth keeping: the editor opens empty.
const futureDate = (d: string, today: string) => (d && d < today ? "" : d);

type PlanDraftValue = string | number;
type EditSection = "goal" | "avail" | "style" | null;
type PendingBuild = { plan: Plan; settings: SettingsState };

export function PlanView({plan, settings, runs, races, savePlan, restorePlan, saveSettings, buildPlan, toggleSess, skipSess, editSession, linkSess, openSettings, openCoach, openTracker, openIndoor, goLog, showToast, planPrefill, clearPlanPrefill, openEditNonce, openChangeNonce, isPremium = false, premiumOpen = false, openWhatsNext, updatePlanDays, updateTargetGoal, dismissHorizon, horizonNote}: PlanViewProps) {
  const { t } = useTranslation();
  const todayStr = useToday();
  const today = dayStart(todayStr);

  // Plan-card / edit-screen summary strings. Closures so they capture `t`
  // directly rather than threading i18next's overloaded TFunction through helpers.
  const goalSummaryOf = (dist: unknown, goalSec: unknown, elev: number, date: string): string =>
    t(Number(goalSec) ? "plan.goalRow.summary" : "plan.goalRow.summaryNoGoal", {
      dist: Number(dist) || 0,
      goal: fmt.dur(Number(goalSec) || 0),
      date: fmt.sht(date),
      elev: elev > 0 ? " · +" + Math.round(elev) + " m" : "",
    });
  const goalDraftSummary = (dist: number | string, goalSec: number | string, date: string, elev: number | string): string =>
    (!dist || !date) ? t("plan.notConfigured") : goalSummaryOf(dist, goalSec, Number(elev) || 0, String(date));
  const improveSummary = (target: OpenTarget, dist: number | string, light: boolean): string =>
    [t("plan.improve.target." + target), Number(dist) > 0 ? fmt.km(dist) + " km" : "", light ? t("plan.improve.lightShort") : ""].filter(Boolean).join(" · ");
  const availDraftSummary = (mode: AvailabilityMode, days: number, band: DurationBand, sessions: PlanSessionInput[]): string =>
    mode === "simple"
      ? t("plan.availRow.simpleSummary", { count: clampDays(days), duration: t("plan.avail.simple.band." + band + ".word") })
      : sessions.slice().sort((a, b) => a.dayOffset - b.dayOffset).map(s => dayName(s.dayOffset) + " " + fmt.mins(s.minutes)).join(" · ");
  // Expanded week, by weekNumber — not by list position, which past-weeks-last
  // reordering makes meaningless.
  const [exp,          setExp]         = useState<number | null>(() => focusWeek(plan, today));
  // Session card expanded to its coach-notes breakdown (one at a time).
  const [openSess,     setOpenSess]    = useState<string | null>(null);
  // A promote ("Set as target") opens the edit screen pre-filled.
  const [editing,      setEditing]     = useState(!!planPrefill || !!openEditNonce);
  // Set when an edit opens on a draft that can't build (a past race date): the goal shows too, for the whole edit.
  const [goalForced,   setGoalForced]  = useState(false);
  // Which accordion section is expanded on the edit screen (one at a time).
  const [editSection,  setEditSection] = useState<EditSection>("goal");
  // The "Change my plan" sheet, and the hint it leaves when "Just one session" was picked.
  const [changing,     setChanging]    = useState(!!plan && !!openChangeNonce && !planPrefill);
  const [sessionHint,  setSessionHint] = useState(0);
  const weeksRef = useRef<HTMLDivElement>(null);
  // A build that would replace an existing plan waits here until the runner
  // has seen what it changes (RebuildPreview).
  const [pending,      setPending]     = useState<PendingBuild | null>(null);

  // ── Edit drafts ─────────────────────────────────────────────────────────
  const [draft,        setDraft]       = useState<PlanSessionInput[]>(settings.planSessions || [{dayOffset:2,minutes:30},{dayOffset:6,minutes:60}]);
  const [draftDate,    setDraftDate]   = useState<string>(planPrefill?.raceDate ?? futureDate(settings.raceDate, todayStr));
  const [draftGoal,    setDraftGoal]   = useState<PlanDraftValue>(planPrefill ? planPrefill.goalSec || "" : settings.goalSec);
  const [draftWhy,     setDraftWhy]    = useState(whyNow(settings));
  const [draftDist,    setDraftDist]   = useState<PlanDraftValue>(planPrefill?.distanceKm ?? (settings.distanceKm || ""));
  const [draftElev,    setDraftElev]   = useState<PlanDraftValue>(planPrefill?.raceElevation ?? (settings.raceElevation || 0));
  const [draftStyle,   setDraftStyle]  = useState<StyleId | null>(isStyleId(settings.planStyle) ? settings.planStyle : null);
  // Run/Walk ratio ceiling — only reaches the plan (and settings) when the
  // Run/Walk style is the one being built.
  const [draftRatio,   setDraftRatio]  = useState<RunWalkConfig>(() => runWalkConfig(settings));
  // Availability mode drafts: metadata only, resolved to concrete sessions on save.
  const [draftMode,    setDraftMode]   = useState<AvailabilityMode>(settings.availabilityMode === "simple" ? "simple" : "custom");
  const [draftDays,    setDraftDays]   = useState<number>(clampDays(Number(settings.availDays) || (settings.planSessions?.length ?? 3)));
  const [draftBand,    setDraftBand]   = useState<DurationBand>(isBand(settings.availTime) ? settings.availTime : "med");
  // The goal editor's one switch: train for a race, or keep improving with none.
  const openNow = !!plan && goalKind(plan) !== "race";
  const [draftKind,    setDraftKind]   = useState<"race" | "improve">(openNow && !planPrefill ? "improve" : "race");
  const [draftTarget,  setDraftTarget] = useState<OpenTarget>(settings.openTarget ?? "healthy");
  const [draftLight,   setDraftLight]  = useState(!!settings.lightPlan);

  const recommendedStyle = recommendStyle({
    intent: settings.intent, planSessions: draft, distanceKm: draftDist, recentRuns: runs,
    level: settings.trainingLevel,
    age: runnerAge(settings),
  });
  const effectiveStyle = draftStyle ?? recommendedStyle;
  // The concrete sessions the current draft resolves to (Simple mode synthesises them).
  const resolvedSessions = draftMode === "simple" ? sessionsFromSimple(draftDays, draftBand) : draft;

  // "I did it" on a session, and its "a run I already saved" follow-up.
  const [didIt, setDidIt] = useState<(PlanSession & { wNum: number }) | null>(null);
  const [reconciling, setReconciling] = useState<(PlanSession & { wNum: number }) | null>(null);
  // The runner's own session editor (add or edit), when open.
  const [editTarget,   setEditTarget]  = useState<SessionEditTarget | null>(null);

  // Re-expand the current week when the plan is replaced (e.g. rebuild) — but
  // not on an edit inside the same week grid, which would fold the week away.
  const [prevPlan, setPrevPlan] = useState<Plan | null>(plan);
  if (plan !== prevPlan) {
    setPrevPlan(plan);
    if (!sameWeekGrid(prevPlan, plan)) setExp(focusWeek(plan, today));
  }

  // A promote ("Set as target") prefills the edit screen with a catalogue edition.
  const [prevPrefill, setPrevPrefill] = useState<PlanPrefill | null | undefined>(planPrefill);
  if (planPrefill !== prevPrefill) {
    setPrevPrefill(planPrefill);
    if (planPrefill) {
      setDraftKind("race");
      setDraftDate(planPrefill.raceDate);
      setDraftDist(planPrefill.distanceKm);
      setDraftElev(planPrefill.raceElevation || 0);
      setDraftGoal(planPrefill.goalSec || "");
      setEditSection("goal");
      setEditing(true);
    }
  }

  const promoting = !!planPrefill;
  const cancelPromote = () => { clearPlanPrefill?.(); setEditing(false); };

  // Seed every draft from the live settings, then open the edit screen with the
  // tapped section expanded.
  const openEdit = (section: EditSection) => {
    const ps = plan?.planSessions || settings.planSessions || [];
    setDraft(ps.slice());
    setDraftDate(futureDate(settings.raceDate, todayStr));
    setDraftGoal(settings.goalSec);
    setDraftWhy(whyNow(settings));
    setDraftDist(settings.distanceKm || "");
    setDraftElev(settings.raceElevation || 0);
    setDraftStyle(isStyleId(settings.planStyle) ? settings.planStyle : null);
    setDraftRatio(runWalkConfig(settings));
    setDraftMode(settings.availabilityMode === "simple" ? "simple" : "custom");
    setDraftDays(clampDays(Number(settings.availDays) || ps.length || 3));
    setDraftBand(isBand(settings.availTime) ? settings.availTime : "med");
    setDraftKind(openNow ? "improve" : "race");
    setDraftTarget(plan?.goal?.target ?? settings.openTarget ?? "healthy");
    setDraftLight(!!(plan?.goal?.light ?? settings.lightPlan));
    const seededDate = futureDate(settings.raceDate, todayStr);
    setGoalForced(!openNow && !(seededDate > todayStr && !!settings.distanceKm));
    setEditSection(section);
    setEditing(true);
  };

  // A door elsewhere asked for the goal editor or the sheet while this view was already mounted.
  const [prevEditNonce, setPrevEditNonce] = useState(openEditNonce);
  if (openEditNonce !== prevEditNonce) {
    setPrevEditNonce(openEditNonce);
    if (openEditNonce && plan && !promoting) { setChanging(false); openEdit("goal"); }
  }
  const [prevChangeNonce, setPrevChangeNonce] = useState(openChangeNonce);
  if (openChangeNonce !== prevChangeNonce) {
    setPrevChangeNonce(openChangeNonce);
    if (openChangeNonce && plan && !promoting) { setEditing(false); setChanging(true); }
  }

  const pickChange = (choice: ChangePlanChoice) => {
    track("plan_change_picked", { choice });
    if (choice === "coach") openCoach(null, "change_plan");
    else if (choice === "session") { setExp(focusWeek(plan, today)); setSessionHint(n => n + 1); }
    else openEdit(choice);
  };
  useEffect(() => {
    if (sessionHint) weeksRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [sessionHint]);

  // Build (or rebuild) the plan from the current drafts. Replacing a plan goes
  // through the preview first; nothing is persisted until it is applied.
  const genPlan = () => {
    const ps   = resolvedSessions;
    const style = effectiveStyle;
    const availMeta = draftMode === "simple"
      ? { availabilityMode: "simple" as const, availDays: clampDays(draftDays), availTime: draftBand }
      : { availabilityMode: "custom" as const, availDays: ps.length, availTime: draftBand };
    const ratio = { runWalkRunSec: draftRatio.runSec, runWalkWalkSec: draftRatio.walkSec };
    const afterRace = recentRace({plan, participations: races?.participations, runs, settings}, ymd(new Date()));
    const whyFor = (date: string, sameGoal: boolean) => whyForGoal(settings, draftWhy, date, sameGoal);
    let built: Plan, nextSettings: SettingsState;
    if (draftKind === "improve") {
      // Keep improving: no race, no date. The reference distance sets the pace and the long runs.
      const choice = { kind: (plan?.goal?.kind === "block" ? "block" : "open") as "block" | "open", target: draftTarget, light: draftLight,
        distanceKm: Number(draftDist) || Number(settings.distanceKm) || 10 };
      nextSettings = {...settings, planSessions: ps, planStyle: style, ...whyFor("", !settings.raceDate), ...ratio, ...availMeta, ...openSettingsPatch(choice)};
      built = buildOpenPlan(nextSettings, choice, {runs, races: secondaryRaces(races?.participations || [], null), afterRace, startNow: !plan});
    } else {
      const date = draftDate    || settings.raceDate;
      const goal = draftGoal    || settings.goalSec;
      const dist = draftDist    || settings.distanceKm || 20;
      const elev = draftElev    ?? settings.raceElevation ?? 0;
      // Keep the catalogue link only when building the promoted/target race unchanged.
      const sameAsPrefill = planPrefill && date === planPrefill.raceDate && Number(dist) === Number(planPrefill.distanceKm);
      const sameAsTarget  = date === settings.raceDate && Number(dist) === Number(settings.distanceKm);
      const targetEditionId = sameAsPrefill ? planPrefill.editionId : (sameAsTarget ? (settings.targetEditionId ?? null) : null);
      nextSettings = {...settings, planSessions: ps, raceDate: date, goalSec: goal, distanceKm: dist, raceElevation: Number(elev) || 0, targetEditionId, planStyle: style,
        // The same race, its date moved or not: the distance says so when there is no catalogue link.
        ...whyFor(date, !!settings.raceDate && !planPrefill && Number(dist) === Number(settings.distanceKm)),
        ...ratio, ...availMeta, ...(openNow ? {goalKind: "race" as const, openTarget: undefined, lightPlan: false} : {})};
      const secRaces = secondaryRaces(races?.participations || [], targetEditionId);
      built = buildPlan(date, goal, ps, dist, elev, {recentRuns: runs, races: secRaces, mainEditionId: targetEditionId, style, level: settings.trainingLevel,
        recovery: true, afterRace, runWalk: ratio, startNow: promoting || !plan});
    }
    // A rebuild re-anchors progress on the calendar date and keeps the weeks
    // buildPlan's next-Monday start can't reach, so the completed count really
    // does survive. A promote is deliberately fresh ("Builds a fresh plan for
    // this race"): a new goal starts a new block, so it carries nothing at all.
    const next = { plan: promoting ? built : carryProgress(plan, built, "rebuild"), settings: nextSettings };
    if (!plan) { commitBuild(next); return; }
    setPending(next);
    window.scrollTo(0, 0);
  };

  const commitBuild = (next: PendingBuild) => {
    const prev = plan ? { plan, settings } : null;
    saveSettings(next.settings);
    savePlan(next.plan);
    setPending(null);
    setEditing(false);
    clearPlanPrefill?.();
    if (prev) showToast(t("plan.toast.rebuilt"), "ok", { label: t("common.undo"), onClick: () => {
      saveSettings(prev.settings);
      restorePlan(prev.plan);
      showToast(t("plan.toast.restored"));
    } });
  };

  const dateInPast = !!draftDate && draftDate <= todayStr;
  const canBuild = draftKind === "improve" ? !!draftDist : !!draftDate && !dateInPast && !!draftDist;

  if (plan && pending) {
    return <RebuildPreview diff={diffPlans(plan, pending.plan, today)} raceDate={String(pending.settings.raceDate)}
      onApply={() => commitBuild(pending)} onBack={() => setPending(null)}
      onKeep={() => {
        // The reason is not part of the plan: keeping the plan must not discard an edit to it.
        const why = draftWhy.trim();
        const sameGoal = (draftKind === "race" ? draftDate || settings.raceDate : "") === (settings.raceDate ?? "");
        if (!promoting && sameGoal && why !== whyNow(settings)) saveSettings({...settings, why, whyFor: settings.raceDate ?? ""});
        setPending(null); if (promoting) cancelPromote(); else setEditing(false);
      }}/>;
  }

  // ── Edit / setup screen ───────────────────────────────────────────────────
  if (!plan || editing || promoting) {
    const isSetup = !plan && !promoting;
    // Changing an existing plan shows only the part the runner chose; setup and a promote walk all three.
    const solo = !!plan && !promoting && !!editSection;
    const shown = (section: EditSection) => !solo || editSection === section || (section === "goal" && goalForced);
    const ctaLabel = isSetup ? t("plan.setup.generate") : promoting ? t("plan.setup.buildMyPlan") : t("plan.setup.previewChanges");
    const modeToggle = (
      <div className="flex bg-surface rounded-lg p-0.5 gap-0.5 flex-shrink-0">
        {(["simple", "custom"] as AvailabilityMode[]).map(m => (
          <button key={m} type="button" onClick={() => setDraftMode(m)} aria-pressed={draftMode === m}
            className={"px-3 py-1 rounded-md text-xs font-semibold transition-colors " +
              (draftMode === m ? "bg-accent text-on-accent" : "text-fg-muted hover:text-fg-soft")}>
            {t("plan.avail.mode." + m)}
          </button>
        ))}
      </div>
    );

    return (
      <div className="p-4 max-w-lg mx-auto">
        <div className="flex items-center gap-2.5 mt-4 mb-4">
          {plan && (
            <button onClick={promoting ? cancelPromote : () => setEditing(false)}
              aria-label={t("common.back")}
              className="w-[34px] h-[34px] rounded-lg bg-raised flex items-center justify-center text-fg-subtle hover:bg-raised-hover transition-colors flex-shrink-0">
              <ArrowLeft size={18}/>
            </button>
          )}
          <h2 className="text-lg font-bold">{isSetup ? t("plan.title") : solo ? t("plan.change.heading." + editSection) : t("plan.change.button")}</h2>
        </div>

        {promoting && planPrefill && <PromoteBanner prefill={planPrefill} onCancel={cancelPromote}/>}
        {isSetup && <p className="text-fg-muted text-sm mb-4">{t("plan.setup.intro")}</p>}

        <div className="space-y-3">
          {/* 1 · Goal */}
          {shown("goal") && <AccordionSection bare={solo} num={1} title={t("plan.edit.goalTitle")}
            summary={draftKind === "improve" ? improveSummary(draftTarget, draftDist, draftLight) : goalDraftSummary(draftDist, draftGoal, draftDate, draftElev)}
            expanded={editSection === "goal"} onToggle={() => setEditSection(editSection === "goal" ? null : "goal")}>
            <div className="flex bg-surface rounded-lg p-0.5 gap-0.5 mb-4">
              {(["race", "improve"] as const).map(k => (
                <button key={k} type="button" onClick={() => setDraftKind(k)} aria-pressed={draftKind === k}
                  className={"flex-1 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors " +
                    (draftKind === k ? "bg-accent text-on-accent" : "text-fg-muted hover:text-fg-soft")}>
                  {t("plan.goalMode." + k)}
                </button>
              ))}
            </div>
            {draftKind === "improve" ? (
              <div className="space-y-4">
                <p className="text-xs text-fg-muted">{t("plan.improve.intro")}</p>
                <div className="space-y-2">
                  {OPEN_TARGETS.map(tg => (
                    <button key={tg} type="button" onClick={() => setDraftTarget(tg)} aria-pressed={draftTarget === tg}
                      className={"w-full text-left rounded-xl border px-3 py-2.5 transition-colors " + (draftTarget === tg
                        ? "text-accent-fg-soft bg-accent/10 border-accent/50" : "text-fg-subtle border-line hover:border-line-strong")}>
                      <span className="block text-sm font-semibold">{t("plan.improve.target." + tg)}</span>
                      <span className="block text-xs text-fg-muted mt-0.5">{t("plan.improve.targetSub." + tg)}</span>
                    </button>
                  ))}
                </div>
                <div>
                  <label className="text-xs text-fg-muted block mb-1.5">{t("plan.improve.distance")}</label>
                  <input type="number" min="1" max="200" step="0.1" value={draftDist} placeholder={t("plan.setup.distancePlaceholder")}
                    onChange={e => { const n = parseFloat(e.target.value); setDraftDist(isNaN(n) ? "" : n); }}
                    className="w-full bg-raised border border-line-strong rounded-xl p-2.5 text-fg text-sm focus:outline-none focus:border-accent-fg placeholder-fg-faint"/>
                  <p className="text-fg-faint text-xs mt-1">{t("plan.improve.distanceHelp")}</p>
                </div>
                <button type="button" onClick={() => setDraftLight(v => !v)} aria-pressed={draftLight}
                  className={"w-full text-left rounded-xl border px-3 py-2.5 transition-colors " + (draftLight
                    ? "text-ok-fg bg-ok/10 border-ok/40" : "text-fg-subtle border-line hover:border-line-strong")}>
                  <span className="block text-sm font-semibold">{t("plan.improve.light")}</span>
                  <span className="block text-xs text-fg-muted mt-0.5">{t("plan.improve.lightSub")}</span>
                </button>
              </div>
            ) : (
            <div className="space-y-4">
              <div>
                <label className="text-xs text-fg-muted block mb-1.5">{t("plan.setup.raceDate")}</label>
                <input type="date" value={draftDate || ""} min={addDays(todayStr, 1)} onChange={e => setDraftDate(e.target.value)}
                  aria-invalid={dateInPast || undefined}
                  className={"w-full bg-raised border rounded-xl p-2.5 text-fg text-sm focus:outline-none focus:border-accent-fg " + (dateInPast ? "border-warn/60" : "border-line-strong")}/>
                {dateInPast && <p role="alert" className="text-warn-fg text-xs mt-1">{t("plan.setup.dateInPast")}</p>}
              </div>
              <div>
                <label className="text-xs text-fg-muted block mb-1.5">{t("plan.setup.distance")}</label>
                <input type="number" min="1" max="200" step="0.1" value={draftDist} placeholder={t("plan.setup.distancePlaceholder")}
                  onChange={e => { const n = parseFloat(e.target.value); setDraftDist(isNaN(n) ? "" : n); }}
                  className="w-full bg-raised border border-line-strong rounded-xl p-2.5 text-fg text-sm focus:outline-none focus:border-accent-fg placeholder-fg-faint"/>
              </div>
              <div>
                <label className="text-xs text-fg-muted block mb-1.5">{t("plan.setup.raceElevation")}</label>
                <input type="number" min="0" max="10000" step="10" value={draftElev} placeholder="0"
                  onChange={e => { const v = e.target.value; setDraftElev(v === "" ? "" : Math.max(0, parseInt(v, 10) || 0)); }}
                  className="w-full bg-raised border border-line-strong rounded-xl p-2.5 text-fg text-sm focus:outline-none focus:border-accent-fg placeholder-fg-faint"/>
                <p className="text-fg-faint text-xs mt-1">{t("plan.setup.elevationHelp")}</p>
              </div>
              <GoalConfigurator distanceKm={draftDist} goalSec={draftGoal} onChange={setDraftGoal}/>
            </div>
            )}
            <div className="mt-4"><WhyField value={draftWhy} onChange={setDraftWhy} race={draftKind === "race"}/></div>
          </AccordionSection>}

          {/* 2 · Availability */}
          {shown("avail") && <AccordionSection bare={solo} num={2} title={t("plan.edit.availTitle")}
            summary={availDraftSummary(draftMode, draftDays, draftBand, draft)}
            expanded={editSection === "avail"} onToggle={() => setEditSection(editSection === "avail" ? null : "avail")}
            headerControl={modeToggle}>
            <AvailabilityEditor mode={draftMode} days={draftDays} band={draftBand} sessions={draft}
              distanceKm={draftDist || settings.distanceKm || 20} trainingLevel={settings.trainingLevel}
              onDaysChange={setDraftDays} onBandChange={setDraftBand} onSessionsChange={setDraft}/>
          </AccordionSection>}

          {/* 3 · Training style */}
          {shown("style") && <AccordionSection bare={solo} num={3} title={t("plan.edit.styleTitle")}
            summary={styleMeta(effectiveStyle).label + (effectiveStyle === "runwalk"
              ? " · " + fmt.interval(draftRatio.runSec) + " / " + fmt.interval(draftRatio.walkSec) : "")}
            expanded={editSection === "style"} onToggle={() => setEditSection(editSection === "style" ? null : "style")}>
            <StylePicker value={effectiveStyle} onChange={setDraftStyle} recommended={recommendedStyle}
              runWalk={draftRatio} onRunWalkChange={setDraftRatio}/>
          </AccordionSection>}
        </div>

        {!settings.maxHR && (
          <button type="button" onClick={() => openSettings("training")}
            className="w-full mt-4 bg-warn/10 hover:bg-warn/15 border border-warn/25 rounded-xl p-3 text-xs text-warn-fg-pale flex gap-2 items-start text-left transition-colors">
            <span className="flex-shrink-0 text-base leading-none">💡</span>
            <span>{t("plan.setup.hrNudge")}</span>
          </button>
        )}

        <button onClick={genPlan} disabled={!canBuild}
          className="w-full mt-4 bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg py-3 rounded-xl font-semibold transition-colors">
          {ctaLabel}
        </button>
        <p className="text-xs text-fg-faint text-center mt-2">
          {promoting ? t("plan.setup.promoteNote") : t("plan.setup.rebuildNote")}
        </p>
      </div>
    );
  }

  // ── Plan screen ─────────────────────────────────────────────────────────
  const all  = plan.weeks.flatMap(w => w.sessions);
  const done = all.filter(s => s.done).length;
  const pct  = Math.round((done / all.length) * 100);
  // Same definition of "overdue" the Dashboard card uses, so the two surfaces
  // can never disagree about what is still open (src/utils/overdue.ts).
  const overdueCounts = overdueByWeek(plan, today);
  const { upcoming, past } = splitWeeks(plan, today);
  const ps   = plan.planSessions || settings.planSessions || [];
  const sessInfo = ps.slice()
    .sort((a, b) => a.dayOffset - b.dayOffset)
    .map(s => dayName(s.dayOffset) + " " + fmt.mins(s.minutes))
    .join(" · ");
  const planStyle: StyleId = isStyleId(plan.style) ? plan.style : "balanced";
  const easyPace = Math.round((plan.targetPace || 0) * stylePacing(planStyle).long);
  const peakLongMin = plan.longRunPeakKm && easyPace ? Math.round(plan.longRunPeakKm * easyPace / 60) : 0;
  const longestSessMin = ps.reduce((m, s) => Math.max(m, s.minutes || 0), 0);
  const longRunNudge = peakLongMin > longestSessMin + 20;

  // "Week n of m" runs through the race week; the recovery after it is a tail.
  const raceWeekIdx = plan.weeks.findIndex(w => w.phase === "RACE");
  const weeksTotal = raceWeekIdx >= 0 ? raceWeekIdx + 1 : plan.weeks.length;
  // Outside every week window: before the plan starts show week 1, after it
  // ends (race passed) show the final week — never "Week 1" of a finished plan.
  const curWeekNum = Math.min(focusWeek(plan, today) ?? 1, weeksTotal);
  const raceMs = new Date(String(plan.raceDate || "") + "T00:00:00").getTime();
  const daysToRace = Number.isFinite(raceMs) ? Math.max(0, Math.round((raceMs - today.getTime()) / 86400000)) : 0;

  // The runner's own goal: buildPlan substitutes 7200 for an empty one, which is not a goal they set.
  const phase = planPhase({ plan, settings, participations: races?.participations, runs }, todayStr);
  const racePhase = phase && phase.phase !== "open" ? phase : null;
  const openPhase = phase?.phase === "open" ? phase : null;
  const goalSummary = openPhase
    ? improveSummary(openPhase.target, plan.goal?.distanceKm ?? settings.distanceKm, openPhase.light)
    : goalSummaryOf(plan.distanceKm || 20, settings.goalSec, plan.raceElevation || 0, String(plan.raceDate || ""));
  const afterRace = racePhase?.phase === "debrief" || racePhase?.phase === "choosing" || racePhase?.phase === "recovery";
  const raceName = (() => {
    const id = settings.targetEditionId;
    if (!id) return "";
    const part = (races?.participations || []).find(p => p.editionId === id);
    const joined = findEdition(id);
    return String(part?.label || (joined ? editionLabel({ name: String(joined.name) }) : ""));
  })();
  const summaryTitle = openPhase ? goalSummary
    : t("plan.summary.when", { race: raceName || t("plan.summary.race", { dist: fmt.km(Number(plan.distanceKm) || 0) }), date: fmt.sht(String(plan.raceDate || "")) })
      + (Number(plan.raceElevation) > 0 ? " · +" + Math.round(Number(plan.raceElevation)) + " m" : "");
  const daysLine = settings.availabilityMode === "simple" && settings.availDays
    ? t("plan.summary.days", { count: Number(settings.availDays), duration: t("plan.avail.simple.band." + (isBand(settings.availTime) ? settings.availTime : "med") + ".word") })
    : ps.length ? t("plan.summary.customDays", { count: ps.length, days: sessInfo }) : "";
  const goalLine = openPhase ? "" : Number(settings.goalSec) ? t("plan.summary.goal", { goal: fmt.dur(Number(settings.goalSec)) }) : t("plan.summary.noGoal");
  const summaryLine = [goalLine, daysLine, t("plan.summary.style", { style: styleMeta(planStyle).label })].filter(Boolean).join(" ");

  const phaseClass = (phase?: string) => {
    if (phase === "TAPER") return "bg-ok/15 text-ok-bright";
    if (phase === "RECOVERY") return "bg-stretch/15 text-stretch-bright";
    if (phase === "PEAK" || phase === "RACE") return "bg-danger/15 text-danger-fg";
    if (phase === "BUILD") return "bg-phase-build-tint/15 text-phase-build";
    return "bg-info/15 text-info-bright";
  };

  // One collapsible week card. Rendered twice — once for the weeks still ahead,
  // once for the past ones below them — so it takes the week, not a list index.
  const weekCard = (wk: PlanWeek) => {
    const isPast = isElapsedWeek(wk, today);
    const isCurr = !isPast && weekStart(wk) <= today;
    const isExp  = exp === wk.weekNumber;
    const wDone  = wk.sessions.filter(s => s.done).length;
    // Untouched sessions in a week that has already ended — without this a past
    // week nobody ran reads exactly like one that was completed.
    const wOpen  = isPast ? (overdueCounts[wk.weekNumber] || 0) : 0;
    const wkNumCls = isCurr ? "text-accent-fg" : isPast ? "text-fg-dim" : "text-fg-soft";
    const wkCardCls = isCurr ? "border-accent/50 bg-accent/5" : "border-line/60 bg-surface/50";
    const phaseLabel = t("common.phases." + wk.phase, { defaultValue: wk.phase });
    const addDate = isExp && !isPast ? addSlot(plan, wk, todayStr) : null;

    return (
      <div key={wk.weekNumber} className={"rounded-xl border " + wkCardCls}>
        <button onClick={() => setExp(isExp ? null : wk.weekNumber)} className="w-full px-4 py-3 flex items-center gap-2 text-left">
          <span className={"text-base font-bold flex-shrink-0 " + wkNumCls}>{t("plan.week.label", { number: wk.weekNumber })}</span>
          <span className="text-xs text-fg-muted flex-shrink-0">{fmt.sht(wk.startDate || "")}</span>
          <span title={phaseLabel} className={"text-2xs font-semibold px-2 py-0.5 rounded-full min-w-0 truncate " + phaseClass(wk.phase)}>{phaseLabel}</span>
          {isCurr && <span className="text-xs text-accent-fg flex-shrink-0">{t("plan.week.now")}</span>}
          {wOpen > 0 && (
            <span className="text-2xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0 bg-warn-bright/15 text-warn-fg">
              {t("plan.week.stillOpen", { count: wOpen })}
            </span>
          )}
          <span className="flex-1"/>
          <span className="text-xs text-fg-muted whitespace-nowrap">{wDone + "/" + wk.sessions.length}</span>
          <ChevronDown size={15} className={"text-fg-faint transition-transform flex-shrink-0 " + (isExp ? "rotate-180" : "")}/>
        </button>

        {isExp && (
          <div className="px-3 pb-3 pt-1 space-y-2 animate-expand">
            {wk.sessions.slice().sort((a, b) => a.date.localeCompare(b.date)).map(s => (
              // A cross-training day is done on a machine, not a route, so its
              // Record opens the indoor screen (docs/indoor-sessions.md).
              <PlanSessionRow key={s.id} session={s} settings={settings}
                notesOpen={openSess === s.id}
                onToggleNotes={() => setOpenSess(openSess === s.id ? null : s.id)}
                onRecord={canRecordSession(s) ? () => (s.type === "OTHER"
                  ? openIndoor({wNum: wk.weekNumber, sId: s.id, activity: sessionRecorderActivity(s)})
                  : openTracker({wNum: wk.weekNumber, sId: s.id})) : undefined}
                onDone={() => setDidIt({ ...s, wNum: wk.weekNumber })}
                onToggleDone={() => toggleSess(wk.weekNumber, s.id)}
                onSkip={() => skipSess(wk.weekNumber, s.id)}
                onAskCoach={() => openCoach({ session: s, weekNumber: wk.weekNumber }, "plan_session")}
                onEdit={isEditableSession(plan, s.id, todayStr) ? () => { setSessionHint(0); setEditTarget({ kind: "edit", session: s, weekNumber: wk.weekNumber }); } : undefined}
                onFindRoute={routeSuggestEnabled && (isPremium || premiumOpen) && Number(s.km) > 0
                  ? () => openTracker({ wNum: wk.weekNumber, sId: s.id, findRouteKm: Number(s.km) })
                  : undefined}
                openSettings={openSettings}/>
            ))}
            {addDate && (
              <button onClick={() => setEditTarget({ kind: "add", weekNumber: wk.weekNumber, date: addDate })}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-line-strong py-2.5 text-xs font-semibold text-fg-muted hover:text-fg-soft hover:border-line-hover transition-colors">
                <Plus size={13}/>{t("plan.editor.addButton")}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="p-4 max-w-lg mx-auto">
      {/* No coach button here: it moved to the app header (RunningCoach.tsx) so
          it's reachable from every tab. The per-session "Ask coach" below stays. */}
      <h2 className="text-xl font-bold mt-4 mb-4">{t("plan.title")}</h2>

      {editTarget && (
        <SessionEditSheet plan={plan} target={editTarget} today={todayStr}
          onSave={(edit, warnings) => { editSession(edit, warnings); setEditTarget(null); }}
          onAskCoach={() => {
            setEditTarget(null);
            openCoach(editTarget.kind === "edit" ? { session: editTarget.session, weekNumber: editTarget.weekNumber } : null, "plan_session");
          }}
          onClose={() => setEditTarget(null)}/>
      )}

      {didIt && (
        <DidItSheet session={didIt} canTick={didIt.date <= todayStr}
          hasSavedRuns={!!linkSess && candidateRuns(plan, didIt, runs).length > 0}
          onPick={choice => {
            if (choice === "details") goLog(planSessionPrefill(didIt, didIt.wNum));
            else if (choice === "saved") setReconciling(didIt);
            else toggleSess(didIt.wNum, didIt.id);
          }}
          onClose={() => setDidIt(null)}/>
      )}
      {reconciling && linkSess && (
        <ReconcileSheet session={reconciling} runs={candidateRuns(plan, reconciling, runs)}
          canMoveTo={date => canMoveSessionTo(plan, reconciling.wNum, date)}
          onConfirm={(runId, moveTo) => { linkSess(reconciling.wNum, reconciling.id, runId, moveTo || undefined); setReconciling(null); }}
          onClose={() => setReconciling(null)}/>
      )}
      {changing && (
        <ChangePlanSheet openPlan={openNow} onPick={pickChange} onClose={() => setChanging(false)}/>
      )}

      {/* What the plan is for, in one sentence, and the one way to change it */}
      <div className="rounded-2xl border border-accent/30 mb-3 p-4 space-y-3"
        style={{background: "linear-gradient(135deg,rgba(249,115,22,.10),rgba(220,38,38,.08))"}}>
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-accent-fg-soft text-xs font-semibold uppercase tracking-widest">{t("plan.summary.eyebrow")}</p>
            <PlanInfo/>
          </div>
          <p className="text-base font-bold text-fg mt-1">{summaryTitle}</p>
          <p className="text-sm text-fg-subtle mt-1 leading-snug">{summaryLine}</p>
        </div>
        <div>
          <div className="flex justify-between text-sm mb-1.5">
            <span className="text-fg-soft font-semibold">{t("plan.progress.sessions", {done, total: all.length})}</span>
            <span className="text-accent-fg font-bold">{pct + "%"}</span>
          </div>
          <div className="h-1.5 bg-raised rounded-full overflow-hidden">
            <div className="h-full bg-accent rounded-full transition-[width] duration-300" style={{width: pct + "%"}}/>
          </div>
          <div className="flex justify-between text-2xs text-fg-muted mt-2">
            <span>{t("plan.progress.weekOf", {n: curWeekNum, total: weeksTotal})}</span>
            <span>{openPhase
              ? (openPhase.checkpoint ? t("plan.openHeader", {block: openPhase.block, date: dayName((new Date(openPhase.checkpoint + "T12:00:00").getDay() + 6) % 7) + " " + fmt.sht(openPhase.checkpoint)}) : t("plan.openHeaderNoCheckpoint", {block: openPhase.block}))
              : afterRace && racePhase ? t("plan.progress.finished", {date: fmt.sht(racePhase.race.date)}) : t("plan.progress.raceIn", {days: daysToRace})}</span>
          </div>
        </div>
        {afterRace ? (
          <button onClick={() => (openWhatsNext ? openWhatsNext() : openEdit("goal"))}
            className="w-full bg-accent hover:bg-accent-strong text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
            {t("plan.next.cta")}
          </button>
        ) : (
          <button onClick={() => { track("plan_change_opened", { source: "plan" }); setChanging(true); }}
            className="w-full flex items-center justify-center gap-2 border border-accent/50 bg-accent/10 hover:bg-accent/20 text-accent-fg-pale py-2.5 rounded-xl text-sm font-semibold transition-colors">
            <SlidersHorizontal size={15}/>{t("plan.change.button")}
          </button>
        )}
      </div>

      {horizonNote && !afterRace && !openPhase && dismissHorizon && (
        <div className="mb-3">
          <HorizonNote horizon={horizonNote} onAddDays={updatePlanDays} onGoal={updateTargetGoal} onKeep={dismissHorizon}/>
        </div>
      )}

      {longRunNudge && (
        <div className="w-full mb-3 rounded-xl px-4 py-2.5 text-xs text-warn-fg-pale bg-warn/10 border border-warn/25 flex gap-2 items-start">
          <span className="flex-shrink-0 text-base leading-none">💡</span>
          <span>{t("plan.longRunNudge", {peak: fmt.mins(peakLongMin), longest: fmt.mins(longestSessMin)})}</span>
        </div>
      )}

      <div ref={weeksRef} className="space-y-2 scroll-mt-16">
        {sessionHint > 0 && (
          <div role="status" className="flex items-start gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2.5 text-xs text-accent-fg-pale">
            <span className="flex-1 leading-snug">{t("plan.change.sessionHint")}</span>
            <button onClick={() => setSessionHint(0)} aria-label={t("common.close")}
              className="text-accent-fg-soft hover:text-accent-fg-pale flex-shrink-0"><X size={14}/></button>
          </div>
        )}
        {upcoming.map(weekCard)}
      </div>

      {past.length > 0 && (
        <>
          <div className="flex items-center gap-2.5 mt-5 mb-2 px-1">
            <span className="text-2xs font-semibold uppercase tracking-wider text-fg-faint">{t("plan.pastWeeks")}</span>
            <span className="h-px flex-1 bg-raised/60"/>
          </div>
          <div className="space-y-2">{past.map(weekCard)}</div>
        </>
      )}
    </div>
  );
}

// ── Accordion section (edit screen) ─────────────────────────────────────────
// `headerControl` (the availability Simple/Custom switch) renders as a sibling of
// the toggle button, never nested inside it — nested <button>s break click
// handling. Goal/style have no control, so they show the chevron instead.
type AccordionSectionProps = {
  bare?: boolean; num: number; title: string; summary?: string;
  expanded: boolean; onToggle: () => void; headerControl?: ReactNode; children: ReactNode;
};

function AccordionSection({ bare, num, title, summary, expanded, onToggle, headerControl, children }: AccordionSectionProps) {
  // On its own the screen's heading already names the section: no number, no toggle.
  if (bare) return (
    <div className="rounded-2xl bg-page/50 border border-line/50 p-4">
      {headerControl && <div className="flex justify-end mb-3">{headerControl}</div>}
      {children}
    </div>
  );
  return (
    <div className="rounded-2xl bg-page/50 border border-line/50">
      <div className="flex items-center gap-3 px-4 py-3.5">
        <button onClick={onToggle} className="flex items-center gap-3 flex-1 min-w-0 text-left">
          <span className="w-6 h-6 rounded-full bg-accent text-on-accent text-xs font-bold flex items-center justify-center flex-shrink-0">{num}</span>
          <span className="font-semibold text-fg-strong text-base flex-shrink-0">{title}</span>
          <span className="flex-1 min-w-0"/>
          {!expanded && summary && <span className="text-xs text-fg-faint truncate min-w-0">{summary}</span>}
          {!(expanded && headerControl) && (
            <ChevronDown size={18} className={"text-fg-faint flex-shrink-0 transition-transform " + (expanded ? "rotate-180" : "")}/>
          )}
        </button>
        {expanded && headerControl}
      </div>
      {expanded && <div className="px-4 pb-4 animate-expand">{children}</div>}
    </div>
  );
}

// Focused header shown when arriving from "Set as target".
type PromoteBannerProps = { prefill: PlanPrefill; onCancel: () => void };

function PromoteBanner({ prefill, onCancel }: PromoteBannerProps) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl p-4 mb-4 border border-accent/40"
      style={{ background: "linear-gradient(135deg,rgba(249,115,22,.13),rgba(220,38,38,.13))" }}>
      <p className="text-accent-fg-soft text-xs font-semibold uppercase tracking-widest mb-1">{t("plan.promote.newTarget")}</p>
      <p className="font-semibold">{prefill.label || t("plan.promote.yourRace")}</p>
      <p className="text-fg-muted text-sm mt-0.5">
        {fmt.date(prefill.raceDate) + " · " + prefill.distanceKm + " km" + (prefill.raceElevation ? " · +" + prefill.raceElevation + "m" : "")}
      </p>
      <p className="text-fg-subtle text-sm mt-2">{t("plan.setup.introPromote")}</p>
      <button onClick={onCancel} className="text-xs text-fg-muted hover:text-fg-soft mt-2 transition-colors">{t("common.cancel")}</button>
    </div>
  );
}
