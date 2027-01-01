import { sessionTypeKey } from "../utils/sessionLabel";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Eyebrow } from "../components/ui/Eyebrow";
import { Activity, Award, CalendarClock, Check, ChevronRight, Link2, PersonStanding, Play, Radio, RotateCcw, X } from "lucide-react";
import { TBG, TCLR } from "../constants";
import { track } from "../telemetry";
import type { LiveRunRow } from "../live/publisher";
import { fmt, ymd } from "../utils/format";
import { describeSession } from "../utils/sessionDesc";
import { computeBadges, nextBadge } from "../utils/badges";
import { overdueSessions, nextSession } from "../utils/overdue";
import { runsLeft } from "../utils/runsLeft";
import { canRecordSession, planSessionPrefill, sessionMeta, sessionRecorderActivity } from "../utils/plan";
import { candidateRuns, canMoveSessionTo, dayGap, raceRunCandidates, type SavedRun } from "../utils/sessionMatch";
import { planPhase } from "../utils/planPhase";
import { sessionSteps } from "../utils/sessionSteps";
import { CoachAvatar } from "../components/CoachAvatar";
import { HRTarget } from "../components/HRTarget";
import { RunRow } from "../components/RunRow";
import { UpdateCard } from "../components/UpdatePrompt";
import { readUpdateDismissed, updateCardShows, updateInFlight, type AppUpdate } from "../utils/version";
import { ReviewCard, type ReviewAnswer } from "../components/ReviewCard";
import { WeekReviewCard } from "../components/WeekReviewCard";
import { CoachSignalCard } from "../components/CoachSignalCard";
import { coachSignals, signalWeek } from "../utils/coachSignals";
import { weeklyReviewDue } from "../utils/weeklyReview";
import { RaceDateChanges } from "../components/RaceDateChangeCard";
import { DebriefCard, NextGoalCard, RecoveryCard, SoreRow } from "../components/DebriefCard";
import { OpenPlanCard } from "../components/OpenPlanCard";
import { BlockDoneCard } from "../components/BlockRecap";
import { blockRecap, finishedBlock } from "../utils/blockRecap";
import { StretchBanner } from "../components/StretchBanner";
import { stretchSuggestion, stretchesThisWeek } from "../utils/stretchSuggest";
import { fieldIntroCandidates } from "../raceField";
import { GarminIntroCard } from "../components/GarminIntroCard";
import { garminProvider } from "../imports/providers/garmin";
import { cachedCloudStatus, refreshCloudStatus } from "../imports/cloudStatus";
import { FieldIntroCard } from "../components/races/FieldIntroCard";
import { WatchConnectCard } from "../components/WatchConnectCard";
import { watchConnectDue } from "../utils/watchConnectNudge";
import { WidgetInviteCard } from "../components/WidgetInviteCard";
import { homeWidgetStatus, widgetInviteSeen, widgetLadderSince, widgetSupported } from "../widget/homeWidget";
import { hadAppBeforeWidget, widgetInviteDue, WIDGET_RELEASED, WIDGET_RELEASED_IOS } from "../utils/widgetInvite";
import { WidgetAnnounceSheet } from "../components/WidgetAnnounceSheet";
import { isIos } from "../native";
import { prefsFrom } from "../utils/sessionReminders";
import { importProviders } from "../imports/registry";
import { GroupNewsCard } from "../components/races/GroupNewsCard";
import type { GroupHomeNews } from "../raceGroup";
import type { StretchLogEntry, StretchSuggestion } from "../utils/stretchSuggest";
import type { RaceDateChange } from "../utils/races";
import { ReconcileSheet } from "../modals/ReconcileSheet";
import { DidItSheet } from "../modals/DidItSheet";
import { WeekStripCard } from "../components/WeekStripCard";
import { RecoverySoreSheet } from "../modals/RecoverySoreSheet";
import { RaceDayCard, RaceDayPlanRow } from "../components/RaceDayCard";
import { hasTestRun, inRaceDayMode, openRaceDayPlan, upcomingRace } from "../utils/raceDay";
import { catalogueRaceLabel } from "../utils/races";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";
import { RaceWeekLinkCard } from "../components/RaceWeekLinkCard";
import { YearStoryCard } from "../components/YearStoryCard";
import { yearInReviewWindow, yearReview } from "../utils/yearReview";
import { raceWeekLinkSpent, raceWeekTarget } from "../utils/raceWeekLink";
import { PacingPlanLink } from "../components/PacingPlanLink";
import { RaceBriefingLink } from "../components/RaceBriefingLink";
import { isCrossTraining } from "../types";
import type { CoachSource, JoinedEdition, Plan, PlanSession, RacesState, Run, RunActivity, RunPatch, RunType, SettingsPage, SettingsState } from "../types";
import { dayStart, useToday } from "../hooks/useToday";
import { TextButton } from "../components/ui/TextButton";

type DashboardSession = PlanSession & { wNum: number };
type DashboardProps = {
  runs: Run[];
  plan: Plan | null;
  settings: SettingsState;
  races: RacesState | null;
  publicName?: string | null | undefined;
  onPublicNameSaved?: (name: string | null) => void;
  // Someone joined a group of the runner's (docs/race-group.md); spent by the card, never a setting.
  groupNews?: GroupHomeNews | null;
  spendGroupNews?: (editionId: string) => void;
  openRaceGroup?: (editionId: string) => void;
  goTab: (tab: string) => void;
  goProgress: (sub: string) => void;
  goLog: (prefill: Partial<Run>) => void;
  toggleSess: (weekNumber: number, sessionId: string) => void;
  skipSess: (weekNumber: number, sessionId: string) => void;
  // Tick a session off naming the run that settled it, optionally re-dating the
  // session to the day that run happened; and its inverse, for Undo.
  linkSess: (weekNumber: number, sessionId: string, runId: string, date?: string) => void;
  unlinkSess: (weekNumber: number, sessionId: string, date?: string) => void;
  openSettings: (page?: SettingsPage) => void;
  openCoach: (session?: null, source?: CoachSource) => void;
  isPremium?: boolean;
  // The `garmin_intro` flag (profiles.features): may this account be shown the Garmin announcement?
  garminIntroOpen?: boolean;
  openWeekReview?: (week: string) => void;
  // Opens a fresh coach chat with the message waiting in the input; marks the signal answered in the same write.
  openCoachWith?: (draft: string, seen: {kind: string; week: string}) => void;
  showToast: (msg: string, type?: string, action?: {label: string; onClick: () => void}) => void;
  // Persists the one-time overdue coach explainer as shown (the hub owns the
  // settings flag). Optional so a bare render — and the tests — need not pass it.
  markCoachOverdueIntroSeen?: () => void;
  openRunDetail?: (run: Run) => void;
  // A run this account is recording on another device right now (live
  // sharing). Null whenever there is nothing to follow.
  liveRun?: LiveRunRow | null;
  openLiveWatch?: () => void;
  // An interrupted recording waiting to be resumed/saved (the app was killed
  // mid-run). Opening the tracker surfaces its resume/discard card.
  recovery?: { km: number; startedAt: number | null } | null;
  // Both recorders take an optional {wNum, sId} link so a run saved from a plan
  // session ticks that session off (the shared bag's openTracker/openIndoor).
  openTracker?: (link?: { wNum: number; sId: string }) => void;
  openIndoor?: (link?: { wNum: number; sId: string; activity?: RunActivity | undefined }) => void;
  // Store version newer than the installed one; null when current or unknown.
  availableUpdate?: AppUpdate | null;
  reviewCard?: { ask: number; onSeen: () => void; onAnswer: (a: ReviewAnswer) => void } | null;
  // Races whose calendar date moved after the user planned around them.
  dateChanges?: RaceDateChange[];
  applyRaceDateChange?: (c: RaceDateChange) => void;
  keepRaceDate?: (c: RaceDateChange) => void;
  stretchLog?: StretchLogEntry[];
  openStretch?: (target?: StretchSuggestion) => void;
  openYearStory?: (year: number) => void;
  saveSettings?: (s: SettingsState) => void;
  patchSettings?: (patch: Partial<SettingsState>) => void;
  recorderOpen?: boolean;
  // Nothing else is up over Home: a one-time sheet may open.
  homeCalm?: boolean;
  promoteEdition?: (joined: JoinedEdition) => void;
  // The post-race debrief's actions (the hub owns the plan and the races).
  settleRace?: (runId: string | null, timeSec: number | null) => boolean;
  skipRace?: () => void;
  openPlanGoalEdit?: () => void;
  // "Change my plan": the Plan tab opens on the sheet that asks what to change.
  openChangePlan?: (source: "overdue") => void;
  updateRun?: (id: string, patch: RunPatch) => void;
  // "Make the rest lighter" in the recovery after a race: the hub edits the plan and toasts the Undo.
  lightenRecovery?: () => void;
  // Opens the "What's next?" sheet (manual variant).
  openWhatsNext?: () => void;
};

const sessionTypeClass = (type: PlanSession["type"], classes: Record<string, string>) => classes[(type as RunType) || "OTHER"] || classes.OTHER;

// How many overdue rows the card renders before deferring the rest to the plan.
const OVERDUE_SHOWN = 3;

// How long the next-session card stays on its confirmation before advancing.
const CONFIRM_MS = 2500;

// Survives Dashboard remounts so `overdue_shown` counts backlog changes, not
// visits. Session-scoped by design — a fresh app launch reports again.
let lastReportedOverdue: number | null = null;

export function Dashboard({runs, plan, settings, races, goTab, goProgress, goLog, toggleSess, skipSess, linkSess, unlinkSess, openSettings, openCoach, openCoachWith, openChangePlan, showToast, markCoachOverdueIntroSeen, openRunDetail, liveRun, openLiveWatch, recovery, openTracker, openIndoor, availableUpdate, reviewCard, dateChanges, applyRaceDateChange, keepRaceDate, stretchLog = [], openStretch, openYearStory, saveSettings, patchSettings, recorderOpen = false, homeCalm = true, promoteEdition, settleRace, skipRace, openPlanGoalEdit, updateRun, lightenRecovery, openWhatsNext, publicName, onPublicNameSaved, isPremium = false, garminIntroOpen = false, openWeekReview, groupNews, spendGroupNews, openRaceGroup}: DashboardProps) {
  const { t, i18n } = useTranslation();
  // "How it unfolds" breakdown on the next-session card (collapsed by default).
  const [showSteps, setShowSteps] = useState(false);
  // Keyed on the language too: computeBadges resolves its strings through t(),
  // so a locale switch must recompute even though runs/races are unchanged.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- computeBadges resolves labels via t()
  const nb = useMemo(() => nextBadge(computeBadges(runs, races?.participations || [], stretchLog)), [runs, races, stretchLog, i18n.language]);
  const todayStr = useToday();
  const today    = dayStart(todayStr);
  const raceD    = new Date(settings.raceDate + "T00:00:00");
  const hasRace = !!(settings.raceDate && settings.distanceKm);
  const daysLeft = Math.max(0, Math.ceil((raceD.getTime() - today.getTime()) / 86400000));
  const toRace = runsLeft(plan ?? null, todayStr);
  // The soonest secondary race folded into the plan before the main race — a
  // checkpoint to flag under the main-race countdown.
  const stretch = !recorderOpen
    ? stretchSuggestion({ runs, plan, log: stretchLog, now: today, enabled: settings.stretchSuggest !== false, dismissedOn: settings.stretchDismissed })
    : null;
  const nextRace = (races?.participations || [])
    .filter(p => p.status === "wishlist" && p.inPlan && p.raceDate && p.raceDate >= todayStr && (!settings.raceDate || p.raceDate < settings.raceDate))
      .sort((a, b) => String(a.raceDate).localeCompare(String(b.raceDate)))[0];
  // Both selectors carry the week number so the cards' actions can target the
  // right session via openTracker / goLog / toggleSess.
  // Race-day mode (src/utils/raceDay.ts): Home leads with the race and the link
  // instead of asking for a plan.
  const raceDay = inRaceDayMode(settings, plan);
  const raceDayRace = raceDay ? upcomingRace(races?.participations, todayStr) : null;
  const planRaceDay = () => openRaceDayPlan(raceDayRace, { promote: promoteEdition, goTab });
  // Where the runner stands relative to the race (src/utils/planPhase.ts). A
  // catalogue date change on the target keeps today's card in place of the
  // question: the new date is what needs answering first.
  const phase = raceDay ? null : planPhase({ plan, settings, participations: races?.participations || [], runs }, todayStr);
  const racePhase = phase && phase.phase !== "open" ? phase : null;
  const openPhase = phase?.phase === "open" ? phase : null;
  // The block whose checkpoint run was just done, for its "Block n done" row.
  const doneBlock = openPhase ? finishedBlock(plan, todayStr) : null;
  const doneRecap = doneBlock ? blockRecap({ plan, runs, today: todayStr, span: doneBlock, settings }) : null;
  const debriefing = racePhase?.phase === "debrief" && !(racePhase.debrief === "ask" && dateChanges?.some(c => c.isTarget));
  const choosing = racePhase?.phase === "choosing";
  const recovering = racePhase?.phase === "recovery";
  const afterRace = debriefing || choosing || recovering;
  const [reconcilingRace, setReconcilingRace] = useState(false);
  const [soreOpen, setSoreOpen] = useState(false);
  const raceRuns = racePhase && debriefing ? raceRunCandidates(plan, runs, { date: racePhase.race.date, km: racePhase.race.km }) : [];
  const raceLabel = (() => {
    if (!racePhase?.catalogue) return null;
    return catalogueRaceLabel(racePhase.race.editionId, races?.participations, t("app.toasts.yourRace"));
  })();
  const answer = (a: "ran" | "didnt" | "moved" | "feel") => track("debrief_answered", { answer: a });
  const nextSess = nextSession(plan, today) as DashboardSession | null;
  const nextIsToday = nextSess && nextSess.date === ymd(today);
  // "I did it" sheet: the one door for every way a done session gets recorded (DidItSheet).
  const [didIt, setDidIt] = useState<DashboardSession | null>(null);
  // Runs already in the log that could BE this session — the answer to "I ran
  // Thursday's tempo on Wednesday", which no amount of date-gating can give.
  // Proposed only: nothing links until the sheet is confirmed.
  const [reconciling, setReconciling] = useState<DashboardSession | null>(null);
  // Recomputed per render rather than memoised: `today` and the selectors above
  // are rebuilt every render anyway, so a dep array would never hold. Each call
  // is one pass over `runs`.
  const reconcileOptions = reconciling ? candidateRuns(plan, reconciling, runs) : [];
  // Sessions the runner never got to. Only the freshest few are rendered — a
  // month away must not come back as a wall of guilt.
  const overdue = overdueSessions(plan, today) as DashboardSession[];
  const overdueShown = overdue.slice(0, OVERDUE_SHOWN);
  // The headline case one day later: a session missed on Thursday, run on
  // Wednesday, is still the same run waiting to be named. Without this the only
  // action left on it is the evidence-free tick this whole feature replaces.
  const overdueLinkable = new Set(
    overdueShown.filter(s => candidateRuns(plan, s, runs).length).map(s => s.id));

  // Report the backlog once per size change. The last-reported value is module
  // scope, NOT a ref: Dashboard remounts on every tab switch and on the header
  // brand-mark reset (homeNonce), and a per-component ref would re-fire on each
  // one — inflating the very metric this feature will be judged on.
  const overdueCount = overdue.length;
  useEffect(() => {
    if (!overdueCount || overdueCount === lastReportedOverdue) return;
    lastReportedOverdue = overdueCount;
    track("overdue_shown", {count: overdueCount});
  }, [overdueCount]);
  // A tick is a plan edit, not a checkbox: it lands on a confirmation card with Undo and no
  // action row, so a double-tap can't consume the next session. `advanced` re-fires the enter
  // animation. `link` is set when the tick named a run: undo must release the run and restore
  // the session's date, so it can't be the same call again as toggleSess/skipSess.
  type Confirmed = {wNum: number; sId: string; title: string; meta: string; skipped: boolean; link?: {prevDate: string}};
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const [advanced, setAdvanced] = useState(0);
  const confirmTimer = useRef<number | null>(null);
  useEffect(() => () => { if (confirmTimer.current) clearTimeout(confirmTimer.current); }, []);

  const holdConfirmation = (c: Confirmed) => {
    setConfirmed(c);
    if (confirmTimer.current) clearTimeout(confirmTimer.current);
    confirmTimer.current = window.setTimeout(() => { setConfirmed(null); setAdvanced(n => n + 1); }, CONFIRM_MS);
  };

  const settleSess = (sess: DashboardSession, skipped: boolean) => {
    (skipped ? skipSess : toggleSess)(sess.wNum, sess.id);
    holdConfirmation({wNum: sess.wNum, sId: sess.id, title: describeSession(sess), skipped,
      meta: t("dashboard.session.confirm.meta", {date: fmt.sht(sess.date)})});
  };

  // "I already ran this": the tick names the run that settled the session, and
  // optionally moves the session to the day it actually happened.
  const reconcileSess = (sess: DashboardSession, run: SavedRun, moveTo: string | null) => {
    setReconciling(null);
    track("session_reconciled", {moved: !!moveTo, gap: Math.abs(dayGap(run.date, sess.date))});
    linkSess(sess.wNum, sess.id, run.id, moveTo || undefined);
    holdConfirmation({wNum: sess.wNum, sId: sess.id, title: describeSession(sess), skipped: false,
      link: {prevDate: sess.date},
      meta: t("dashboard.session.confirm.metaRun", {
        date: fmt.sht(run.date),
        detail: isCrossTraining(run) ? fmt.dur(run.durationSec) : t("dashboard.session.confirm.runDetail", {km: run.km, dur: fmt.dur(run.durationSec)}),
      })});
  };

  const undoConfirmed = () => {
    if (!confirmed) return;
    if (confirmed.link) unlinkSess(confirmed.wNum, confirmed.sId, confirmed.link.prevDate);
    // toggleSess/skipSess are their own inverse, so undo is the same call again.
    else (confirmed.skipped ? skipSess : toggleSess)(confirmed.wNum, confirmed.sId);
    if (confirmTimer.current) clearTimeout(confirmTimer.current);
    setConfirmed(null);
  };


  // The first backlog an account sees carries a line on what the coach can do about it. Captured
  // at mount so marking it seen can't yank the copy; spent when really on screen
  // (`useSeenOnScreen`), since the card sits below the fold and a Home visit that never scrolled
  // would burn it unread.
  const [showOverdueCoachIntro] = useState(settings.coachOverdueIntroSeen === false);
  // The same captured-at-mount rule for the notice on a plan started for the runner.
  const [autoNotice] = useState(!!plan?.goal?.autoFor && settings.autoStartNoticeFor !== plan.goal.autoFor);
  // The race field's intro reaches existing runners too: absent = not yet shown (docs/race-field.md).
  const [showFieldIntro] = useState(settings.raceFieldIntroSeen !== true);
  // A one-time pointer for a runner who said "a watch" and has connected nothing; seeded at onboarding, so
  // it never reaches an existing account. Captured at mount like the rest, so spending it can't pull the card.
  const [watchNudge, setWatchNudge] = useState(() =>
    watchConnectDue(settings, importProviders.some(p => p.kind === "cloud" && cachedCloudStatus(p.id) === true)));
  const spendWatchNudge = () => {
    if (settings.watchConnectSeen !== false) return;
    if (patchSettings) patchSettings({ watchConnectSeen: true });
    else saveSettings?.({ ...settings, watchConnectSeen: true });
  };
  // Race week's link ask, like the field intro, reaches existing runners (absent = not asked for this race). Captured at
  // mount so spending it (seen, sent, declined) can't pull the card from under the reader.
  const [linkAsk, setLinkAsk] = useState(() => {
    if (raceDay) return null;
    const target = raceWeekTarget({ plan, settings, participations: races?.participations || [], runs }, todayStr);
    return target && !raceWeekLinkSpent(settings, target.key) ? target : null;
  });
  const spendLinkAsk = (outcome: "seen" | "sent" | "declined") => {
    if (!linkAsk || !saveSettings) return;
    if (outcome === "seen" && raceWeekLinkSpent(settings, linkAsk.key)) return;
    const raceLinkAsk = { key: linkAsk.key, outcome };
    if (patchSettings) patchSettings({ raceLinkAsk });
    else saveSettings({ ...settings, raceLinkAsk });
  };
  // The year in review reaches existing runners (absent = not yet shown), in Dec and Jan only. Captured at mount so
  // spending it (seen, opened, dismissed) can't pull the card from under the reader.
  const [yearAsk] = useState(() => {
    const year = yearInReviewWindow(todayStr);
    return year != null && settings.yearStorySeen !== String(year) ? year : null;
  });
  const [yearGone, setYearGone] = useState(false);
  const yearReady = useMemo(() => yearAsk != null
    && !!yearReview({ runs, participations: races?.participations || [], stretch: stretchLog, year: yearAsk, today: todayStr }),
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- badge labels resolve through t(), so the language is an input
  [yearAsk, runs, races, stretchLog, todayStr, i18n.language]);
  const yearCard = yearReady && !yearGone ? yearAsk : null;
  const spendYear = () => {
    if (yearAsk == null || settings.yearStorySeen === String(yearAsk)) return;
    if (patchSettings) patchSettings({ yearStorySeen: String(yearAsk) });
    else saveSettings?.({ ...settings, yearStorySeen: String(yearAsk) });
  };
  const fieldIntro = showFieldIntro ? fieldIntroCandidates(races?.participations || [], todayStr) : [];
  // Group news is held from the first render it arrives in, so spending it (the hub drops it) can't pull the card from under the reader.
  const [heldGroupNews, setHeldGroupNews] = useState(groupNews ?? null);
  if (groupNews && groupNews.key !== heldGroupNews?.key) setHeldGroupNews(groupNews);
  // The Garmin announcement: its flag lands after the first render, so eligibility is held once met and spending
  // it can't pull the card from under the reader. Skipped while Garmin is dormant or already connected here.
  const [garminIntro, setGarminIntro] = useState<"held" | "gone" | null>(null);
  if (!garminIntro && garminIntroOpen && settings.garminIntroSeen !== true
    && garminProvider.isAvailable() && cachedCloudStatus("garmin") !== true) setGarminIntro("held");
  // This device may never have asked (a new install): ask once, and drop the card for an account already connected.
  const garminUnknown = garminIntro === "held" && cachedCloudStatus("garmin") === null;
  useEffect(() => {
    if (!garminUnknown) return;
    // No unmount guard: the request writes the cache, which re-renders this away before the answer lands.
    refreshCloudStatus(garminProvider).then(on => { if (on) setGarminIntro("gone"); }).catch(() => {});
  }, [garminUnknown]);
  // The widget invitation (docs/home-widget.md). The widget count is asked once; unknown = not due.
  // Captured at mount so marking it seen can't pull the card from under the reader.
  const [widgetInvite, setWidgetInvite] = useState(() => widgetSupported && !widgetInviteSeen());
  const [widgetCount, setWidgetCount] = useState<number | null>(null);
  useEffect(() => {
    if (!widgetInvite) return;
    let alive = true;
    void homeWidgetStatus().then(s => { if (alive) setWidgetCount(s.supported ? s.count : null); });
    return () => { alive = false; };
  }, [widgetInvite]);
  const widgetDue = widgetInvite && widgetInviteDue({
    supported: widgetSupported, seen: false, count: widgetCount, recorderOpen, runs, plan,
    remindersOn: prefsFrom(settings).enabled, today: todayStr, since: widgetLadderSince(todayStr), imports: settings.runsWith === "watch",
  });
  // A runner from before the widget is told once in a sheet; it is not a slot card, so it waits for none.
  const widgetAnnounce = widgetDue && hadAppBeforeWidget(runs, isIos ? WIDGET_RELEASED_IOS : WIDGET_RELEASED);
  // Premium only, with no locked twin for free accounts (docs/monetization.md, "The no-nag contract").
  const reviewWeek = isPremium ? weeklyReviewDue(plan, settings.weeklyReviewSeen) : null;
  // Premium only, no locked twin. Held back while the weekly review owns the week (one coach card at a time).
  const signal = isPremium && openCoachWith && saveSettings && !recorderOpen
    ? coachSignals(runs, plan, settings, today, {reviewWeek: !!weeklyReviewDue(plan, undefined, today)}) : null;
  const signalSeen = signal ? {kind: signal.kind, week: signalWeek(today)} : null;
  const signalPrompt = signal ? t(`coach.signal.prompt.${signal.kind}`, signal) : "";
  const askCoach = () => {
    if (!signal || !signalSeen || !openCoachWith) return;
    track("coach_signal", {kind: signal.kind, action: "opened"});
    openCoachWith(signalPrompt, signalSeen);
  };
  // Home shows one thing that needs attention, the most pressing first.
  // An update set aside this visit (a dismissed card, a declined retry); a new install event is a new object and returns.
  const [setAsideUpdate, setSetAsideUpdate] = useState<AppUpdate | null>(null);
  const update = availableUpdate && availableUpdate !== setAsideUpdate ? availableUpdate : null;
  // A Play download the runner started outranks everything: hidden, it reads as "Update did nothing".
  const slot = updateInFlight(update, recorderOpen) ? "update"
    : dateChanges?.length && applyRaceDateChange && keepRaceDate ? "dates"
    : linkAsk && saveSettings && !recorderOpen ? "raceLink"
    : stretch && openStretch && saveSettings ? "stretch"
    : reviewWeek && openWeekReview && saveSettings && !recorderOpen ? "weekReview"
    : heldGroupNews && spendGroupNews && openRaceGroup && !recorderOpen ? "groupNews"
    : overdueShown.length ? "overdue"
    : signal && signal.kind !== "overdue" ? "coachSignal"
    : watchNudge && saveSettings && !recorderOpen ? "watchConnect"
    : updateCardShows(update, recorderOpen, readUpdateDismissed()) ? "update"
    : reviewCard && !recorderOpen ? "review"
    : yearCard != null && openYearStory && saveSettings && !recorderOpen ? "year"
    : fieldIntro.length && saveSettings && !recorderOpen ? "fieldIntro"
    : widgetDue && !widgetAnnounce ? "widgetInvite"
    : garminIntro === "held" && saveSettings && !recorderOpen ? "garminIntro" : null;

  const overdueCoachIntroRef = useSeenOnScreen<HTMLDivElement>(
    showOverdueCoachIntro && overdueCount > 0 && slot === "overdue",
    () => { track("hint_shown", { hint: "overdue_coach_intro" }); markCoachOverdueIntroSeen?.(); },
  );
  return (
    <div className="p-4 space-y-5 max-w-lg mx-auto">
      <div className="pt-4">
        {settings.name ? (
          <>
            <p className="text-fg-muted text-sm">{t("dashboard.greeting")}</p>
            <h1 className="text-2xl font-bold">{t("dashboard.greetingName", {name: settings.name})}</h1>
          </>
        ) : (
          <h1 className="text-2xl font-bold">{t("dashboard.greetingAnon")}</h1>
        )}
      </div>

      {recovery && openTracker && (
        // oxlint-disable-next-line local/no-raw-button -- full-width interrupted-run banner row
        <button onClick={() => openTracker()}
          className="w-full rounded-xl p-3.5 flex items-center gap-3 text-left border border-accent/40 bg-accent/10 hover:bg-accent/15 transition-colors">
          <Play size={18} className="text-accent-fg flex-shrink-0"/>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-accent-fg-pale">{t("dashboard.recovery.title")}</p>
            <p className="text-xs text-accent-fg-soft/80">
              {t("dashboard.recovery.subtitle", {
                km: recovery.km.toFixed(1),
                date: recovery.startedAt ? fmt.sht(ymd(new Date(recovery.startedAt))) : "",
              })}
            </p>
          </div>
          <span className="text-xs font-semibold text-accent-fg-pale flex-shrink-0">{t("dashboard.recovery.action")}</span>
        </button>
      )}

      {liveRun && openLiveWatch && (
        // oxlint-disable-next-line local/no-raw-button -- live-run banner row with its pulsing dot
        <button onClick={openLiveWatch}
          className="w-full rounded-xl p-3.5 flex items-center gap-3 text-left border border-ok/40 bg-ok/10 hover:bg-ok/15 transition-colors">
          <span className="relative flex h-2.5 w-2.5 flex-shrink-0" aria-hidden>
            <span className="absolute inline-flex h-full w-full rounded-full bg-ok-bright opacity-75 animate-ping"/>
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-ok-bright"/>
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-ok-fg-pale">{t("liveShare.banner.title")}</p>
            <p className="text-xs text-ok-fg/80">{liveRun.stats?.waiting ? t("liveShare.watch.notStarted") : t("liveShare.banner.subtitle", {km: (liveRun.stats?.km ?? 0).toFixed(1)})}</p>
          </div>
          <span className="flex items-center gap-1 text-xs font-semibold text-ok-fg-pale flex-shrink-0">
            <Radio size={14}/>{t("liveShare.banner.action")}
          </span>
        </button>
      )}

      {raceDay ? (
        <RaceDayCard race={raceDayRace} today={todayStr} linkSent={!!settings.liveLinkSent} testDone={hasTestRun(runs)}
          onLinkSent={() => { if (!settings.liveLinkSent) saveSettings?.({ ...settings, liveLinkSent: true }); }}
          onStart={() => openTracker?.()} showToast={showToast}/>
      ) : racePhase && debriefing ? (
        <DebriefCard info={racePhase} label={raceLabel} goalSec={Number(settings.goalSec) || 0}
          onRan={() => {
            answer("ran");
            if (raceRuns.length) setReconcilingRace(true);
            else goLog(planSessionPrefill(racePhase.race.session, racePhase.race.wNum));
          }}
          onDidntRun={() => { answer("didnt"); skipRace?.(); }}
          onMoved={() => { answer("moved"); openPlanGoalEdit?.(); }}
          onFeel={effort => { answer("feel"); if (racePhase.raceRunId) updateRun?.(racePhase.raceRunId, { effort }); }}/>
      ) : racePhase && recovering ? (
        <RecoveryCard info={racePhase}/>
      ) : choosing ? (
        <NextGoalCard onSetGoal={() => (openWhatsNext ?? openPlanGoalEdit)?.()} onBrowse={() => goTab("races")}/>
      ) : openPhase ? (
        <>
          <OpenPlanCard info={openPhase} distanceKm={Number(plan?.goal?.distanceKm) || Number(settings.distanceKm) || 0}
            nextRace={nextRace ? { label: String(nextRace.label || ""), distanceKm: Number(nextRace.distanceKm) || 0, date: String(nextRace.raceDate) } : null}
            autoStarted={autoNotice}
            onNoticeSeen={() => { if (plan?.goal?.autoFor) saveSettings?.({ ...settings, autoStartNoticeFor: plan.goal.autoFor }); }}
            onChange={() => openWhatsNext?.()} onRaces={() => goTab("races")}/>
          {doneBlock && doneRecap && <BlockDoneCard block={doneBlock.block} recap={doneRecap}/>}
        </>
      ) : (
      <Card variant="hero" padding="lg">
        {hasRace ? (
        <>
        <div className="flex justify-between items-center">
          <div>
            <Eyebrow className="mb-1">{t("dashboard.race.title")}</Eyebrow>
            <p className="font-semibold">{fmt.date(settings.raceDate)}</p>
            <p className="text-fg-muted text-sm mt-1">
              {Number(settings.goalSec)
                ? t("dashboard.race.summary", {distance: settings.distanceKm, goal: fmt.dur(Number(settings.goalSec)), pace: fmt.pace(Math.round(Number(settings.goalSec)/Number(settings.distanceKm)))})
                : t("dashboard.race.summaryNoGoal", {distance: settings.distanceKm})}
            </p>
          </div>
          <div className="text-right">
            <p className="text-5xl font-black text-accent-fg leading-none">{daysLeft}</p>
            <p className="text-fg-muted text-xs mt-1">{t("dashboard.race.daysToGo")}</p>
            {!!toRace?.count && <p className="text-accent-fg-soft text-xs mt-0.5">{t("dashboard.race.runsLeft", {count: toRace.count})}</p>}
          </div>
        </div>
        {nextRace && (
          // oxlint-disable-next-line local/no-raw-button -- footer row inside a card, divider above and two ends
          <button onClick={() => goTab("races")}
            className="w-full text-left mt-3 pt-3 border-t border-accent/20 flex justify-between items-center gap-2">
            <span className="text-xs text-fg-subtle truncate">
              <span className="text-accent-fg-soft/80 font-semibold">{t("dashboard.race.nextUp")}</span>
              {nextRace.label + " · " + nextRace.distanceKm + "km"}
            </span>
            <span className="text-xs text-fg-muted flex-shrink-0">{t("dashboard.race.daysShort", {days: Math.max(0, Math.ceil((new Date(nextRace.raceDate + "T00:00:00").getTime() - today.getTime()) / 86400000))})}</span>
          </button>
        )}
        {racePhase?.phase === "raceWeek" && isPremium && (
          <div className="mt-3 pt-3 border-t border-accent/20 flex flex-wrap justify-end gap-1">
            <RaceBriefingLink variant="link" plan={plan} settings={settings} participations={races?.participations || []} runs={runs} today={todayStr}/>
            <PacingPlanLink variant="link" distanceKm={racePhase.race.km} goalSec={Number(settings.goalSec)} runs={runs}
              elevation={Number(settings.raceElevation) || 0}/>
          </div>
        )}
        </>
        ) : (
          <div>
            <Eyebrow className="mb-1">{t("dashboard.race.setupLabel")}</Eyebrow>
            <p className="font-semibold">{t("dashboard.race.setupTitle")}</p>
            <p className="text-fg-muted text-sm mt-1">{t("dashboard.race.setupHint")}</p>
            <Button className="mt-4" onClick={() => goTab("plan")}>{t("dashboard.setUpPlan")}</Button>
          </div>
        )}
      </Card>
      )}

      {phase?.recovery && <SoreRow onOpen={() => setSoreOpen(true)}/>}

      {confirmed ? (
        <div>
          <Eyebrow tone="ok" className="mb-2">{t("dashboard.session.confirm.kicker")}</Eyebrow>
          <div className="border-2 border-ok/40 bg-ok/10 rounded-2xl p-4 animate-slide-up">
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-full bg-ok text-on-accent flex items-center justify-center flex-shrink-0 animate-pop" aria-hidden>
                <Check size={17} strokeWidth={3}/>
              </span>
              <div className="min-w-0" role="status">
                <p className="text-sm text-fg leading-snug">
                  {t(confirmed.skipped ? "dashboard.session.confirm.skipped" : "dashboard.session.confirm.done", {title: confirmed.title})}
                </p>
                <p className="text-xs text-fg-muted mt-0.5">{confirmed.meta}</p>
              </div>
            </div>
            <div className="flex justify-center mt-3">
              <Button variant="ghost" size="sm" onClick={undoConfirmed}><RotateCcw size={13}/>{t("common.undo")}</Button>
            </div>
          </div>
        </div>
      ) : nextSess ? (
        <div>
          <Eyebrow className="mb-2">{nextIsToday ? t("dashboard.session.today") : t("dashboard.session.upNext")}</Eyebrow>
          <div key={"sess-" + advanced}
            className={"border-2 rounded-2xl p-4 " + (advanced ? "animate-slide-up " : "") + sessionTypeClass(nextSess.type, TBG)}>
            {/* oxlint-disable-next-line local/no-raw-button -- the session summary block is the control */}
            <button onClick={() => goTab("plan")} className="w-full text-left group" title={t("dashboard.session.viewInPlan")}>
              <div className="flex items-start justify-between gap-2">
                <span className={"text-xs font-bold " + sessionTypeClass(nextSess.type, TCLR)}>
                  {t(sessionTypeKey(nextSess), {defaultValue: nextSess.type})}
                </span>
                <ChevronRight size={16} className="text-fg-faint group-hover:text-fg-subtle transition-colors flex-shrink-0 mt-0.5"/>
              </div>
              <p className="text-fg text-base font-medium mt-1 leading-snug">{describeSession(nextSess)}</p>
              <p className="text-fg-muted text-xs mt-2">
                {fmt.sht(nextSess.date) + " · " + sessionMeta(nextSess)}
              </p>
            </button>
            <HRTarget type={nextSess.type} settings={settings} openSettings={openSettings}/>
            <TextButton size="xs" strong underline={false} className="mt-2 flex items-center gap-1" onClick={() => setShowSteps(v => !v)}>
              <ChevronRight size={12} className={"transition-transform " + (showSteps ? "rotate-90" : "")}/>
              {t("dashboard.session.howItUnfolds")}
            </TextButton>
            {showSteps && (
              <div className="mt-2 space-y-1.5 border-l-2 border-line pl-3">
                <p className="text-xs text-fg-subtle leading-snug">{t("common.typeHints." + nextSess.type, {defaultValue: ""})}</p>
                {sessionSteps(nextSess).map(st => (
                  <p key={st.label} className="text-xs text-fg-muted leading-snug">
                    <span className="text-fg-subtle font-semibold">{st.label}: </span>{st.detail}
                  </p>
                ))}
              </div>
            )}
            {/* The same two verbs as the plan row (PlanSessionRow): Start run opens the recorder,
                I did it asks how the done session gets recorded (DidItSheet). */}
            <div className="flex gap-2 mt-3">
              {canRecordSession(nextSess) && <Button className="flex-1"
                onClick={() => nextSess.type === "OTHER"
                  ? openIndoor?.({ wNum: nextSess.wNum, sId: nextSess.id, activity: sessionRecorderActivity(nextSess) })
                  : openTracker?.({ wNum: nextSess.wNum, sId: nextSess.id })}>
                <Play size={15}/>{t("dashboard.session.startRun")}
              </Button>}
              <Button variant="secondary" className="flex-1" onClick={() => setDidIt(nextSess)}><Check size={15}/>{t("log.didIt.button")}</Button>
            </div>
            <p className="mt-2.5 text-center text-xs text-fg-faint">
              {t("dashboard.session.notToday")}{" "}
              <TextButton strong underline={false} onClick={() => settleSess(nextSess, true)} title={t("dashboard.session.skipTitle")}>
                {t("common.skip")}
              </TextButton>
            </p>
          </div>
        </div>
      ) : raceDay ? (
        <RaceDayPlanRow upcoming={!!raceDayRace} onClick={planRaceDay}/>
      ) : !plan && !hasRace ? null : !plan ? (
        <Card padding="lg" className="text-center space-y-3">
          <p className="text-fg-muted text-sm">{t("dashboard.noPlan")}</p>
          <Button onClick={() => goTab("plan")}>{t("dashboard.setUpPlan")}</Button>
        </Card>
      ) : afterRace ? null : (
        <Card className="text-center text-fg-muted text-sm">{t("dashboard.allSessionsDone")}</Card>
      )}

      {/* One slot for whatever needs attention most (`slot`); the rest waits its turn. */}
      {slot === "dates" && <RaceDateChanges changes={dateChanges} onApply={applyRaceDateChange} onKeep={keepRaceDate}/>}
      {slot === "raceLink" && linkAsk && (
        <RaceWeekLinkCard key={linkAsk.key} date={linkAsk.date} days={linkAsk.days} showToast={showToast}
          onSeen={() => spendLinkAsk("seen")} onSent={() => spendLinkAsk("sent")}
          onDismiss={() => { spendLinkAsk("declined"); setLinkAsk(null); }}/>
      )}
      {slot === "watchConnect" && settings.watchBrand && (
        <WatchConnectCard brand={settings.watchBrand}
          onSeen={spendWatchNudge}
          onDismiss={() => setWatchNudge(false)}
          onOpen={() => { setWatchNudge(false); openSettings("integrations"); }}/>
      )}
      {slot === "update" && update && <UpdateCard update={update} recorderOpen={recorderOpen} onDismiss={() => setSetAsideUpdate(update)}/>}
      {slot === "review" && reviewCard && <ReviewCard {...reviewCard}/>}
      {slot === "weekReview" && reviewWeek && openWeekReview && saveSettings && (
        <WeekReviewCard onOpen={() => openWeekReview(reviewWeek)}
          onDismiss={() => saveSettings({ ...settings, weeklyReviewSeen: reviewWeek })}/>
      )}
      {slot === "coachSignal" && signal && signal.kind !== "overdue" && signalSeen && saveSettings && (
        <CoachSignalCard signal={signal} onOpen={askCoach}
          onDismiss={() => { track("coach_signal", {kind: signal.kind, action: "dismissed"}); saveSettings({...settings, coachSignalSeen: signalSeen}); }}/>
      )}
      {slot === "groupNews" && heldGroupNews && spendGroupNews && openRaceGroup && (
        <GroupNewsCard key={heldGroupNews.key} item={heldGroupNews} publicName={publicName}
          goalSec={(races?.participations || []).find(p => p.editionId === heldGroupNews.editionId)?.goalSec ?? null}
          onSeen={() => spendGroupNews(heldGroupNews.editionId)} onOpenRace={openRaceGroup}
          onNameSaved={onPublicNameSaved ?? (() => {})} showToast={showToast}/>
      )}
      {slot === "year" && yearCard != null && openYearStory && (
        <YearStoryCard year={yearCard} onSeen={spendYear}
          onOpen={() => { spendYear(); setYearGone(true); openYearStory(yearCard); }}
          onDismiss={() => { spendYear(); setYearGone(true); }}/>
      )}
      {slot === "fieldIntro" && saveSettings && (
        <FieldIntroCard candidates={fieldIntro} publicName={publicName}
          goals={Object.fromEntries((races?.participations || []).filter(p => p.editionId).map(p => [String(p.editionId), p.goalSec ?? null]))}
          onSeen={() => { if (settings.raceFieldIntroSeen !== true) saveSettings({ ...settings, raceFieldIntroSeen: true }); }}
          onNameSaved={name => onPublicNameSaved?.(name)} showToast={showToast}/>
      )}
      {widgetAnnounce && homeCalm && (
        <WidgetAnnounceSheet onClose={() => setWidgetInvite(false)} onManual={() => openSettings("widget")}
          onDismiss={() => showToast(t(isIos ? "dashboard.widgetInvite.toastIos" : "dashboard.widgetInvite.toast"))}/>
      )}
      {slot === "widgetInvite" && (
        <WidgetInviteCard onClose={() => setWidgetInvite(false)} onManual={() => openSettings("widget")}
          onDismiss={() => showToast(t(isIos ? "dashboard.widgetInvite.toastIos" : "dashboard.widgetInvite.toast"))}/>
      )}
      {slot === "garminIntro" && saveSettings && (
        <GarminIntroCard
          onSeen={() => { if (settings.garminIntroSeen !== true) saveSettings({ ...settings, garminIntroSeen: true }); }}
          onConnect={() => { setGarminIntro("gone"); openSettings("integrations"); }}
          onDismiss={() => setGarminIntro("gone")}/>
      )}
      {slot === "stretch" && stretch && openStretch && saveSettings && (
        <StretchBanner suggestion={stretch} onStart={() => openStretch(stretch)}
          onDismiss={() => {
            saveSettings({ ...settings, stretchDismissed: todayStr });
            showToast(t("stretch.banner.dismissed"), "ok", { label: t("stretch.banner.settings"), onClick: () => openSettings("training") });
          }}/>
      )}

      {slot === "overdue" && (
        <Card variant="warn">
          <div className="flex items-start gap-2.5">
            <CalendarClock size={18} className="text-warn-fg flex-shrink-0 mt-0.5"/>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-warn-fg-pale">{t("dashboard.overdue.title", {count: overdue.length})}</p>
              <p className="text-xs text-fg-muted mt-0.5 leading-snug">{t("dashboard.overdue.subtitle")}</p>
            </div>
          </div>
          {showOverdueCoachIntro && (
            <div ref={overdueCoachIntroRef}>
              <Card variant="inset" className="mt-3 flex items-start gap-2.5">
                <CoachAvatar chip size={13} className="w-6 h-6 mt-0.5"/>
                <p className="text-xs text-fg-muted leading-snug">{t("dashboard.overdue.coachIntro")}</p>
              </Card>
            </div>
          )}
          <div className="mt-3 space-y-2">
            {overdueShown.map(s => (
              <div key={s.id} className="flex items-center gap-2 rounded-xl bg-surface/70 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className={"text-2xs font-bold " + sessionTypeClass(s.type, TCLR)}>
                    {t(sessionTypeKey(s), {defaultValue: s.type})}
                  </p>
                  <p className="text-xs text-fg-subtle truncate">{describeSession(s)}</p>
                  <p className="text-2xs text-fg-faint">{fmt.sht(s.date) + " · " + s.km + " km"}</p>
                </div>
                {overdueLinkable.has(s.id) && (
                  <Button variant="tint" iconOnly className="shrink-0"
                    onClick={() => setReconciling(s)}
                    aria-label={t("dashboard.session.alreadyRan")} title={t("dashboard.session.alreadyRan")}>
                    <Link2 size={15}/>
                  </Button>
                )}
                <Button variant="secondary" iconOnly className="shrink-0"
                  onClick={() => {
                    track("overdue_resolved", {action: "done"});
                    toggleSess(s.wNum, s.id);
                    showToast(t("dashboard.overdue.markedDone"), "ok", {label: t("common.undo"), onClick: () => toggleSess(s.wNum, s.id)});
                  }}
                  aria-label={t("common.done")} title={t("common.done")}>
                  <Check size={15}/>
                </Button>
                <Button variant="secondary" iconOnly className="shrink-0"
                  onClick={() => {
                    track("overdue_resolved", {action: "skip"});
                    skipSess(s.wNum, s.id);
                    showToast(t("dashboard.overdue.markedSkipped"), "ok", {label: t("common.undo"), onClick: () => skipSess(s.wNum, s.id)});
                  }}
                  aria-label={t("common.skip")} title={t("dashboard.session.skipTitle")}>
                  <X size={15}/>
                </Button>
              </div>
            ))}
          </div>
          {overdue.length > overdueShown.length && (
            <TextButton size="xs" underline={false} className="mt-2 flex items-center gap-0.5" onClick={() => goTab("plan")}>
              {t("dashboard.overdue.more", {count: overdue.length - overdueShown.length})}<ChevronRight size={13}/>
            </TextButton>
          )}
          <Button variant="secondary" fullWidth className="mt-3"
            onClick={() => {
              track("overdue_resolved", {action: "change"});
              if (openChangePlan) openChangePlan("overdue"); else openCoach(null, "dashboard");
            }}>
            <CoachAvatar size={16} className="text-accent-fg"/>{t("dashboard.overdue.adjust")}
          </Button>
          {signal?.kind === "overdue" && (
            <Button variant="ghost" size="sm" fullWidth className="mt-2" onClick={askCoach}>{t("coach.signal.overdueCta")}</Button>
          )}
        </Card>
      )}

      <WeekStripCard plan={plan} runs={runs} today={today}>
        {nb && (
          // oxlint-disable-next-line local/no-raw-button -- footer row inside the week card
          <button onClick={() => goProgress("badges")}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-left border-t border-line/60 hover:bg-raised/40 transition-colors">
            <Award size={18} className="text-accent-fg flex-shrink-0"/>
            <div className="flex-1 min-w-0">
              <p className="text-sm truncate">
                <span className="text-fg-muted">{t("dashboard.nextBadge")} · </span>
                <span className="font-semibold">{nb.label}</span>
                {nb.hint && <span className="text-fg-muted">{" · " + nb.hint}</span>}
              </p>
              <div className="h-1 bg-raised rounded-full overflow-hidden mt-1.5">
                <div className="h-full bg-gradient-to-r from-accent to-warn-bright rounded-full" style={{width: Math.round(nb.progress * 100) + "%"}}/>
              </div>
            </div>
            <ChevronRight size={16} className="text-fg-dim flex-shrink-0"/>
          </button>
        )}
        {slot !== "stretch" && openStretch && !recorderOpen && (
          // oxlint-disable-next-line local/no-raw-button -- footer row inside the week card
          <button onClick={() => openStretch()}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-left border-t border-line/60 hover:bg-raised/40 transition-colors">
            <PersonStanding size={20} className="text-stretch-bright flex-shrink-0"/>
            <div className="flex-1 min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold">{t("stretch.home.title")}</p>
              <p className="text-xs text-fg-muted truncate">{(n => n > 0 ? t("stretch.sheet.week", { count: n }) : t("stretch.home.sub"))(stretchesThisWeek(stretchLog, today))}</p>
            </div>
            <ChevronRight size={16} className="text-fg-faint flex-shrink-0"/>
          </button>
        )}
      </WeekStripCard>

      {runs.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <Eyebrow tone="muted">{t("dashboard.recentRuns")}</Eyebrow>
            {runs.length > 3 && (
              <TextButton tone="accent" size="xs" underline={false} className="flex items-center gap-0.5" onClick={() => goProgress("log")}>
                {t("dashboard.viewAll")}<ChevronRight size={13}/>
              </TextButton>
            )}
          </div>
          <div className="space-y-2">
            {runs.slice(0, 3).map(r => <RunRow key={r.id} run={r} onClick={openRunDetail ? () => openRunDetail(r) : undefined}/>)}
          </div>
        </div>
      )}

      {!runs.length && (
        <Card padding="lg" className="text-center space-y-2">
          <Activity size={32} className="mx-auto text-fg-dim"/>
          <p className="text-sm text-fg-muted">{t("dashboard.empty.noRuns")}</p>
          <p className="text-xs text-fg-muted">{t("dashboard.empty.hint")}</p>
          <TextButton size="xs" onClick={() => openSettings("integrations")}>
            {t("progress.history.bringRuns")}
          </TextButton>
        </Card>
      )}

      {soreOpen && (
        <RecoverySoreSheet
          onLighter={() => { setSoreOpen(false); lightenRecovery?.(); }}
          onCoach={() => { setSoreOpen(false); openCoach(null, "recovery"); }}
          onClose={() => setSoreOpen(false)}/>
      )}

      {reconcilingRace && racePhase && (
        <ReconcileSheet
          session={{ ...racePhase.race.session, wNum: racePhase.race.wNum }}
          runs={raceRuns}
          canMoveTo={() => false}
          onConfirm={runId => {
            const run = raceRuns.find(r => r.id === runId);
            setReconcilingRace(false);
            if (run) settleRace?.(run.id, run.durationSec || null);
          }}
          onClose={() => setReconcilingRace(false)}/>
      )}

      {didIt && (
        <DidItSheet session={didIt} canTick={didIt.date <= todayStr} hasSavedRuns={candidateRuns(plan, didIt, runs).length > 0}
          onPick={choice => {
            if (choice === "details") goLog(planSessionPrefill(didIt, didIt.wNum));
            else if (choice === "saved") setReconciling(didIt);
            else settleSess(didIt, false);
          }}
          onClose={() => setDidIt(null)}/>
      )}

      {reconciling && (
        <ReconcileSheet
          session={reconciling}
          runs={reconcileOptions}
          canMoveTo={date => canMoveSessionTo(plan, reconciling.wNum, date)}
          onConfirm={(runId, moveTo) => {
            const run = reconcileOptions.find(r => r.id === runId);
            if (run) reconcileSess(reconciling, run, moveTo);
          }}
          onClose={() => setReconciling(null)}/>
      )}
    </div>
  );
}
