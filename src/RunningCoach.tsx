import { useState, useEffect, useMemo, useRef, useCallback, useLayoutEffect, lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { isNative } from "./native";
import { App as CapApp } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import type { User } from "@supabase/supabase-js";
import { dismissAll, dismissTop } from "./utils/backDismiss";
import i18n, { isLangId, setLocale } from "./i18n";
import { Loader, MessageCircle, Settings } from "lucide-react";
import { BrandLogo } from "./components/BrandLogo";
import { db, currentUserId, isCached, isStoreLoaded, isStoreReconciled, subscribeStoreReconciled } from "./db";
import { isPremiumActive } from "./premium";
import { STORAGE_KEYS, USER_CONTEXT_MAX_CHARS, USER_CONTEXT_NOTICE_CHARS } from "./constants";
import { clearLandingIntent, consumePlanIntent, peekJoinIntent, peekPlanIntent } from "./utils/landingIntent";
import { LINK_SENT_EVENT, linkSentPatch } from "./live/linkSent";
import { AUTH_NOTICE_EVENT, takeAuthNotice } from "./utils/authNotice";
import { track } from "./telemetry";
import { reportScreen, resetScreenReport, screenForTab } from "./telemetry/screens";
import { buildPlan, carryProgress, type PlanSessionInput } from "./utils/plan";
import { hasGarminData } from "./utils/attribution";
import { liveHorizon, seenHorizon } from "./utils/horizon";
import { applySessionEdit, findSession, lightenRecovery, type SessionEdit } from "./utils/planEdit";
import { recentRace, goalKind } from "./utils/recovery";
import { autoStartDue, buildOpenPlan, extendedOpenPlan, extensionDue, openSettingsPatch, raceKey, type OpenChoice } from "./utils/openPlan";
import { whatsNextDue, type Feeling, type WhatsNextVariant } from "./utils/whatsNext";
import { blockRecap } from "./utils/blockRecap";
import type { CoachLinkTarget } from "./utils/coachLinks";
import { bestSessionForRun, linkSession, patchSession, releaseRun, skipSession, toggleSession, unlinkSession } from "./utils/sessionMatch";
import { mainRace, planPhase, type MainRace } from "./utils/planPhase";
import { detectRaceCompletion } from "./utils/raceCompletion";
import type { SessionWithWeek } from "./utils/overdue";
import { readRecoveryBuffer, type RecoveryBuffer } from "./utils/runRecovery";
import { distanceKm } from "./utils/geo";
import { ymd, fmt } from "./utils/format";
import { computeBadges, unlockedIds } from "./utils/badges";
import { canShareImage } from "./share/shareImage";
import { unlockMoment } from "./share/moments";
import type { MomentEntry, ShareMoment } from "./share/moments";
import { MomentShareGate } from "./modals/MomentShareGate";
import { YearStoryGate } from "./modals/YearStoryGate";
import { runAchievements, isPersonalBest, type EffortRank } from "./utils/bestEfforts";
import { backfillBestEfforts, backfillDone } from "./bestEffortsBackfill";
import { syncSessionReminders, clearSessionReminders } from "./notify/sessionReminders";
import { prefsFrom } from "./utils/sessionReminders";
import { findEdition, editionLabel, loadCatalogue, raceDateChanges, secondaryRaces } from "./utils/races";
import type { RaceDateChange } from "./utils/races";
import { addRace, addEdition } from "./races";
import { deleteRoute, removePendingRoute, getAllRoutes, restoreRoutes, flushPendingRoutes } from "./routes";
import { clearStaleLiveRun } from "./live/publisher";
import { removeRunCardsOrQueue } from "./share/shareLinkPublish";
import { useCardSweep } from "./share/useCardSweep";
import { useLiveRun } from "./hooks/useLiveRun";
import { flushPendingHr, hasHealthConnectAuthorization } from "./hr/healthconnect";
import { flushPendingHkHr } from "./hr/healthkit";
import { markSeen, WATCH_MANUAL_SCAN_DAYS, WATCH_AUTO_SCAN_COOLDOWN_MS } from "./watch/import";
import { scanAllProviders, providerEnabledInSettings, cloudAuthCompleters, commitCloudScans, cloudBackfillPending, scanSourceId } from "./imports/registry";
import { setCloudStatus } from "./imports/cloudStatus";
import { persistImportedRoutes } from "./imports/persistRoutes";
import { Toast } from "./components/Toast";
import { Confetti } from "./components/Confetti";
import { ChunkLoadBoundary } from "./components/ChunkLoadBoundary";
import { Coachmark } from "./components/Coachmark";
import { FeedbackSheet, FeedbackButton } from "./modals/FeedbackSheet";
import { feedbackSourceForTab, type FeedbackSource } from "./betaFeedback";
import { usePresence } from "./hooks/usePresence";
import { OnboardingWizard } from "./modals/OnboardingWizard";
import { onboardedSettings, onboardingBuildsPlan } from "./utils/onboarding";
import { BackupModal } from "./modals/BackupModal";
import { RestoreModal } from "./modals/RestoreModal";
import { SettingsModal } from "./modals/SettingsModal";
import { DeleteAccountModal } from "./modals/DeleteAccountModal";
import { RaceFormModal } from "./modals/RaceFormModal";
import { LiveRunTracker } from "./modals/LiveRunTracker";
import { IndoorTracker } from "./modals/IndoorTracker";
import { RecordSheet } from "./modals/RecordSheet";
import { appendStretchLog, readStretchLog, stretchSuggestion, stretchesThisWeek } from "./utils/stretchSuggest";
import type { StretchLogEntry } from "./utils/stretchSuggest";
import type { StretchTarget } from "./modals/StretchSheet";
import type { RoutineId, VariantId } from "./stretch/routines";
import { LiveWatchModal } from "./modals/LiveWatchModal";
import { RunDetailModal } from "./modals/RunDetailModal";
import { EditRunModal } from "./modals/EditRunModal";
import { RunAchievementSheet } from "./modals/RunAchievementSheet";
import { coachDebrief } from "./coach";
import { wantsDebrief } from "./utils/runDebrief";
import { StorePrompts } from "./components/StorePrompts";
import type { ReviewChannel } from "./storeBridge";
import { ranRecently } from "./utils/storePrompts";
import { useReviewPrompt } from "./hooks/useReviewPrompt";
import type { AppUpdate } from "./utils/version";
import { WhatsNextSheet, type Promotable, type WhatsNextAnswer } from "./modals/WhatsNextSheet";
import { RACE_DAY_SOURCE, inRaceDayMode, openRaceDayPlan, upcomingRace } from "./utils/raceDay";
import { Dashboard } from "./views/Dashboard";
import { PlanView } from "./views/PlanView";
import { LogView } from "./views/LogView";
import { RunReview } from "./views/RunReview";
import { isRecordedArrival, type RunPrefill } from "./utils/runPrefill";
import { clearRunDraft, loadRunDraft, saveRunDraft } from "./utils/runDraft";
import { MinimizedRecorderBar } from "./components/RecorderChrome";
import { RacesView } from "./views/RacesView";
import { ProgressView } from "./views/ProgressView";
import { BottomNav } from "./components/BottomNav";
import { createFieldReconciler, leavePendingFields, noteListedEditions, syncFieldGoal } from "./raceField";
import { fetchGroupNews, markGroupSeen, syncGroupGoal } from "./raceGroup";
import type { GroupHomeNews } from "./raceGroup";
import { usePublicName } from "./hooks/usePublicName";
import { coachSessionKey, isCrossTraining } from "./types";
import type {
  CatalogueRace,
  CoachSessionContext,
  CoachSource,
  JoinedEdition,
  Plan,
  PlanPrefill,
  PlanSession,
  Participation,
  RacesState,
  RouteBackup,
  Run,
  RunActivity,
  RunHighlight,
  RunPatch,
  SettingsPage,
  SettingsState,
  ReviewPromptState,
  ToastAction,
  ToastState,
  UserContextState,
} from "./types";

type ProgressSub = "log" | "stats" | "badges";

// Lazy: react-markdown + remark-gfm (~47 KB gz) only loads on first chat open on web;
// native warms it at boot (isNative branch below) since the bundle is local.
const CoachChat = lazy(() => import("./modals/CoachChat").then(m => ({ default: m.CoachChat })));
import type { CoachChatSnapshot } from "./modals/CoachChat";
// Lazy: the stretching sheet, player and figures load on first open.
const StretchSheet = lazy(() => import("./modals/StretchSheet").then(m => ({ default: m.StretchSheet })));

// The participations with `editionId`'s goal set, or the same array when there's nothing to change.
function withGoal(parts: Participation[], editionId: string | null | undefined, goalSec: number) {
  if (!editionId || !goalSec || !parts.some(p => p.editionId === editionId && p.goalSec !== goalSec)) return parts;
  return parts.map(p => p.editionId === editionId ? { ...p, goalSec } : p);
}

// Every catalogue edition the account refers to: its races, its target, and the plan's RACE sessions.
function referencedEditionIds(parts: Participation[] = [], settings: Partial<SettingsState> | null, plan: Plan | null) {
  const ids = parts.map(p => p.editionId);
  ids.push(settings?.targetEditionId);
  for (const w of plan?.weeks || []) for (const x of w.sessions || []) ids.push(x.editionId);
  return [...new Set(ids.filter((id): id is string => !!id))];
}

// Pure helper: thanks the user once when a maintainer verifies their OWN catalogue contribution.
// `ackVerified` (personal blob) records acknowledged ids; returns updated races + fresh ids.
// Seeds silently on the first reconcile so a pre-existing set never floods.
function computeVerifiedThanks(cat: CatalogueRace[], racesObj: RacesState, uid: string | null | undefined) {
  if (!uid) return { next: racesObj, fresh: [] };
  const mine = [];
  for (const r of cat) {
    if (r.createdBy === uid && r.verified) mine.push("race:" + r.slug);
    for (const e of r.editions || []) if (e.createdBy === uid && e.verified) mine.push("ed:" + e.id);
  }
  const ackVerified = racesObj.ackVerified;
  if (ackVerified == null) return { next: { ...racesObj, ackVerified: mine }, fresh: [] };
  const fresh = mine.filter(id => !ackVerified.includes(id));
  if (!fresh.length) return { next: racesObj, fresh: [] };
  return { next: { ...racesObj, ackVerified: [...ackVerified, ...fresh] }, fresh };
}

const memoryKey = (line: unknown) => String(line || "").toLowerCase().replace(/^\d{4}-\d{2}-\d{2}:\s*/, "").replace(/[^a-z0-9]+/g, " ").trim();
const weekMs = 7 * 86400000;

export default function RunningCoach({ onSignOut = () => {}, user, premiumUntil = null, premiumOpen = false, garminIntroOpen = false, onRefreshPremium = async () => null, availableUpdate = null, reviewChannel = null }: {
  onSignOut?: () => void;
  // The auth user, owned by App — refreshed via onAuthStateChange (USER_UPDATED
  // after an email/password change), so Settings -> Account stays current.
  user?: User;
  // Entitlement, owned by App (the auth owner) — see src/premium.ts.
  // onRefreshPremium re-reads it and RESOLVES with the fresh value, so a caller
  // can act on this read rather than on pre-refresh state.
  premiumUntil?: string | null;
  // This account may see premium affordances and paywall spots (feature flag); app-raised surfaces stay `isPremium`.
  premiumOpen?: boolean;
  // The `garmin_intro` flag: Home may show the Garmin announcement.
  garminIntroOpen?: boolean;
  onRefreshPremium?: () => Promise<string | null>;
  // Store version newer than the installed one (native only), for the Home card.
  availableUpdate?: AppUpdate | null;
  reviewChannel?: ReviewChannel | null;
}) {
  const { t } = useTranslation();
  const [loading,     setLoading]     = useState(true);
  const [tab,         setTabState]    = useState("dash");
  const [runs,        setRuns]        = useState<Run[]>([]);
  const [plan,        setPlan]        = useState<Plan | null>(null);
  const [settings,    setSettings]    = useState<SettingsState>({
    raceDate:"", goalSec:"", distanceKm:"", raceElevation:0, name:"",
    age:0, maxHR:0, restHR:60, onboarded:false, onboardStep:0, intent:null,
    healthAck:null, hrMethod:"off", hrOptOut:false,
    planSessions:[{dayOffset:2,minutes:30},{dayOffset:6,minutes:60}],
  });
  const [toast,       setToast]       = useState<ToastState | null>(null);
  const toastIdRef = useRef(0);
  // Hold the toast ~200ms past dismissal so its exit animation can play (it
  // otherwise hard-unmounts the moment the auto-dismiss timer nulls it).
  const toastP = usePresence(toast, 200);
  const [celebrate,   setCelebrate]   = useState(false);
  // The post-run reward, set by addRuns when a single saved run lands in the top
  // three for a standard distance. Null the rest of the time — there is no
  // "nothing to report" sheet.
  const [achievement, setAchievement] = useState<{ run: Run; efforts: EffortRank[]; confetti: boolean } | null>(null);
  // "What's next?" opened by something other than the post-race trigger: the
  // race-first variant (a live-first runner's race just ran) or the manual one.
  // Home opens the post-race variant itself, derived from the plan phase below.
  const [whatsNext, setWhatsNext] = useState<{ variant: WhatsNextVariant; label?: string; km?: number } | null>(null);
  const [logPrefill,  setLogPrefill]  = useState<RunPrefill | null>(null);
  // A recorded run waiting on the review screen: kept on the device until it is saved or discarded.
  const [runDraft, setRunDraft] = useState<RunPrefill | null>(() => loadRunDraft(user?.id));
  const [prefillVer,  setPrefillVer]  = useState(0);
  const [logImportOpen, setLogImportOpen] = useState(false);
  const [showBackup,  setShowBackup]  = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [showSettings,setShowSettings]= useState(false);
  const [settingsPage,setSettingsPage]= useState<SettingsPage | null>(null);
  // A recorder that sent the user to settings to set up heart rate gets
  // reopened when they come back — sending them to pair a strap must not also
  // cost them the run they were starting. A ref, not state: goHome clears it
  // synchronously before dismissAll runs the settings modal's own close.
  const resumeRecorderRef = useRef<"tracker" | "indoor" | null>(null);
  const [showDeleteAccount,setShowDeleteAccount]= useState(false);
  const [onboarding,  setOnboarding]  = useState(false);
  const [showTracker, setShowTracker] = useState(false);
  // Indoor / static cardio recorder (docs/indoor-sessions.md). Separate state
  // from showTracker: the two screens share nothing but the tracker hook, and
  // an indoor session must never appear in the GPS recovery flow below.
  const [showIndoor, setShowIndoor] = useState(false);
  const [indoorLink, setIndoorLink] = useState<{ wNum: number; sId: string; activity?: RunActivity } | null>(null);
  // A started recording can be minimized to browse the app: the recorder stays
  // mounted (hidden), so the run keeps recording, and a bar above the nav leads
  // back. Any way into a recorder while one is open returns to that one.
  const [recorderMinimized, setRecorderMinimized] = useState(false);
  const recorderOpen = showTracker || showIndoor;
  const recorderOpenRef = useRef(recorderOpen);
  useEffect(() => { recorderOpenRef.current = recorderOpen; }, [recorderOpen]);
  // The center FAB's chooser (GPS / indoor / by hand). The FAB used to navigate
  // straight to the Log tab, which then had to offer every way of recording at
  // once; the sheet asks first so each destination does one thing.
  const [showRecordSheet, setShowRecordSheet] = useState(false);
  // Stretching (docs/stretching.md): the sheet, and the suggestion it was opened
  // from, if any. `afterRun` waits behind the post-run reward sheet.
  const [stretchLog, setStretchLog] = useState<StretchLogEntry[]>([]);
  const [stretchOpen, setStretchOpen] = useState<{ target: StretchTarget | null; afterRun?: boolean } | null>(null);
  const [showLiveWatch, setShowLiveWatch] = useState(false);
  // An interrupted run's recovery buffer, surfaced as a Dashboard banner. Re-read when the
  // tracker closes via the derived-state-during-render pattern (see PlanView's plan !== prevPlan).
  const [recovery, setRecovery] = useState<RecoveryBuffer | null>(() => readRecoveryBuffer());
  const [prevShowTracker, setPrevShowTracker] = useState(showTracker);
  if (showTracker !== prevShowTracker) {
    setPrevShowTracker(showTracker);
    if (!showTracker) setRecovery(readRecoveryBuffer());
  }
  // Count each buffer as offered once (keyed by savedAt) — analytics only.
  const recoveryOfferedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!recovery || showTracker) return;
    if (recoveryOfferedRef.current === (recovery.savedAt || 0)) return;
    recoveryOfferedRef.current = recovery.savedAt || 0;
    track("live_run_recovery_offered", {
      surface: "dashboard",
      points: (recovery.points || []).filter(Boolean).length,
      ageMin: recovery.savedAt ? Math.max(0, Math.round((Date.now() - recovery.savedAt) / 60000)) : null,
    });
  }, [recovery, showTracker]);
  const garminData = useMemo(() => hasGarminData(runs), [runs]);
  const recoveryInfo = useMemo(() => recovery ? {
    km: distanceKm(recovery.points || []),
    startedAt: recovery.startedAt || recovery.savedAt || null,
  } : null, [recovery]);
  // Recomputed every render (not memoised) so an expiry flips the UI to free
  // without needing a refetch. UI only — the server enforces every premium
  // feature independently.
  const isPremium = isPremiumActive(premiumUntil);
  // Live run sharing: subscribed ONCE here (not per consumer) so the dashboard
  // banner and the watch modal share a single Realtime channel. Free feature —
  // no premium gate (see docs/live-sharing.md).
  const liveRun = useLiveRun(user?.id, settings.liveShareUsed === true);
  // Plan session the tracker was opened from ("Record run" on a session card),
  // threaded into the save prefill so LogView's onSaved ticks it off.
  const [trackerLink, setTrackerLink] = useState<{ wNum: number; sId: string } | null>(null);
  // A distance to pre-open the route finder with (set when the tracker is opened
  // from a plan session's "Find a route"). Kept SEPARATE from trackerLink, which
  // flows into the saved run's prefill — this must not.
  const [trackerFindKm, setTrackerFindKm] = useState<number | undefined>(undefined);
  // The full session row behind trackerLink — the link only carries ids (for
  // the save prefill); the tracker's guided-workout mode needs the row itself.
  const linkedRow = (link: { wNum: number; sId: string } | null) =>
    link && plan?.weeks ? plan.weeks.find(w => w.weekNumber === link.wNum)?.sessions?.find(s => s.id === link.sId) ?? null : null;
  const trackerSession = linkedRow(trackerLink);
  // The indoor finish screen's share card reads it the same way.
  const indoorSession = linkedRow(indoorLink);
  const [backupRoutes,setBackupRoutes]= useState<RouteBackup[]>([]);
  // Personal races layer (wishlist / completed + seen-badge set). seenBadges is
  // null until first-run seeding so we can tell "never computed" from "none".
  const [races,       setRaces]       = useState<RacesState>({ participations: [], seenBadges: null });
  const [userContext, setUserContext] = useState<UserContextState>({ notes: "" });
  // Always-fresh mirror of `races` so async callbacks (the boot catalogue load)
  // merge onto the latest state, not a stale snapshot captured before the user
  // could touch their races mid-load. Synced in an effect, and seeded by the boot
  // load itself.
  const racesRef = useRef(races);
  useEffect(() => { racesRef.current = races; }, [races]);
  // Native only: warm the lazy CoachChat chunk after boot (web fetches on first open to keep
  // react-markdown off the initial load). Caught: an uncaught warm-up failure reaches
  // ErrorBoundary's `unhandledrejection` and crash-screens a working app.
  useEffect(() => { if (isNative) import("./modals/CoachChat").catch(() => {}); }, []);
  // Freshest runs, for the foreground Health Connect HR retry below (an effect
  // with [] deps must read current runs from a ref, not a stale closure).
  const runsRef = useRef(runs);
  useEffect(() => { runsRef.current = runs; }, [runs]);
  const runDraftRef = useRef(runDraft);
  useEffect(() => { runDraftRef.current = runDraft; }, [runDraft]);
  // An offline trace that uploads is relinked to its run, or to the unsaved draft still holding its tmp id.
  const relinkRoute = (tmpId: string, routeId: string) => {
    setRuns(prev => {
      const next = prev.map(r => r.routeTmp === tmpId
        ? { ...r, routeId, routePending: false, routeTmp: undefined } : r);
      db.set(STORAGE_KEYS.RUNS, next);
      return next;
    });
    const d = runDraftRef.current;
    if (d?.routeTmp === tmpId) {
      const linked = { ...d, routeId, routePending: false, routeTmp: undefined };
      setRunDraft(linked); saveRunDraft(user?.id, linked);
    }
    // The review on screen saves from its prefill: patched in place, no remount.
    setLogPrefill(p => p?.routeTmp === tmpId ? { ...p, routeId, routePending: false, routeTmp: undefined } : p);
  };
  const relinkRouteRef = useRef(relinkRoute);
  useEffect(() => { relinkRouteRef.current = relinkRoute; });
  const settingsRef = useRef(settings);
  useEffect(() => { settingsRef.current = settings; }, [settings]);
  const saveSettings = (s: SettingsState) => { setSettings(s); db.set(STORAGE_KEYS.SETTINGS, s); };
  // For long-lived screens (the recorder) whose captured `settings` can be a
  // few changes behind: merge into whatever is current, never a stale copy.
  const patchSettings = useCallback((patch: Partial<SettingsState>) => setSettings(prev => {
    const next = { ...prev, ...patch };
    db.set(STORAGE_KEYS.SETTINGS, next);
    return next;
  }), []);
  useEffect(() => {
    // Decided against `prev`: a create and its send can both fire before a render.
    const onSent = (e: Event) => setSettings(prev => {
      const patch = linkSentPatch(prev.liveLinkSent, (e as CustomEvent<boolean>).detail);
      if (!patch) return prev;
      const next = { ...prev, ...patch };
      db.set(STORAGE_KEYS.SETTINGS, next);
      return next;
    });
    window.addEventListener(LINK_SENT_EVENT, onSent);
    return () => window.removeEventListener(LINK_SENT_EVENT, onSent);
  }, []);
  const patchReviewPrompt = useCallback((f: (s: ReviewPromptState | undefined) => ReviewPromptState | undefined) => setSettings(prev => {
    const reviewPrompt = f(prev.reviewPrompt);
    if (reviewPrompt === prev.reviewPrompt) return prev;
    const next = { ...prev, reviewPrompt };
    db.set(STORAGE_KEYS.SETTINGS, next);
    return next;
  }), []);
  const review = useReviewPrompt(reviewChannel, patchReviewPrompt);
  // Both one-time coach signposts mark themselves seen the moment they actually have been
  // (they ride the synced settings blob). The overdue explainer waits for `useSeenOnScreen`;
  // the coachmark overlay only needs Home.
  const markCoachIntroSeen = () => saveSettings({...settings, coachIntroSeen: true});
  const coachIntroActed = () => {
    if (settings.coachIntroSeen === false && tab === "dash" && plan && !onboarding) track("hint_resolved", { hint: "coach_intro", how: "acted" });
  };
  const markFeedbackIntroSeen = () => saveSettings({...settings, feedbackIntroSeen: true});
  // Every tab change spends the coachmarks: the bottom nav (z-20) sits above the pointer's
  // z-10 dimmer, so a tab tap unmounts it without `onDismiss`. Write ONE patch of only the
  // flags it spends: a whole-blob write from this render's `settings` would clobber a
  // patchSettings queued in the same tick.
  const setTab = (next: string) => {
    // The editor request is one-shot: left set, every later Plan visit would reopen it.
    if (next !== "plan") { setPlanEditNonce(0); setPlanChangeNonce(0); }
    if (next !== "dash") {
      const spend: Partial<SettingsState> = {};
      let spent = false;
      if (settings.coachIntroSeen === false) {
        if (tab === "dash" && plan && !onboarding) track("hint_resolved", { hint: "coach_intro", how: "left" });
        spend.coachIntroSeen = true; spent = true;
      }
      // Only if it could actually have been on screen: the feedback pointer
      // waits for the coach one, so spending it on the same tap that spends the
      // coach pointer would burn it unread ("seen" must mean seen).
      if (settings.feedbackIntroSeen === false && settings.coachIntroSeen !== false) {
        if (tab === "dash" && !onboarding) track("hint_resolved", { hint: "feedback_intro", how: "left" });
        spend.feedbackIntroSeen = true; spent = true;
      }
      if (spent) patchSettings(spend);
    }
    if (next !== "races") leaveRacesIntent();
    setTabState(next);
  };
  const planRef = useRef(plan);
  useEffect(() => { planRef.current = plan; }, [plan]);
  // Latest watch-import scanner, refreshed each render so the long-lived boot /
  // foreground listeners always call a closure with current runs, plan and
  // addRuns/goLog (not a stale mount-time one).
  const checkWatchRef = useRef<(opts?: { days?: number; manual?: boolean }) => Promise<number>>(async () => 0);
  // Same pattern for the plan automation (runPlanAutomation below).
  const planAutomationRef = useRef<() => void>(() => {});
  // Auto-surface the "found a run" toast at most once per app session so a run the
  // user chooses to ignore doesn't nag on every foreground (it re-surfaces on the
  // next launch, and the manual Settings scan is always available).
  const watchAutoShownRef = useRef(false);
  // And rate-limit empty auto-scans: without this, every background/foreground
  // flip re-runs the whole Health Connect round-trip (availability + permission
  // + readRecords + per-session aggregates) until something is found. A watch
  // takes minutes to sync anyway, so a cooldown loses nothing.
  const watchLastScanRef = useRef(0);
  const userContextRef = useRef(userContext);
  useEffect(() => { userContextRef.current = userContext; }, [userContext]);
  // Shared race catalogue (fetched, NOT in the blob). [] until it loads / on a
  // failed fetch — the app renders regardless.
  const [catalogue,   setCatalogue]   = useState<CatalogueRace[]>([]);
  // Open with what to do when the runner picks an already-listed race over adding theirs.
  const [raceForm,setRaceForm]= useState<{ onPicked?: (race: CatalogueRace, editionId: string | null) => void } | null>(null);
  const showRaceForm = !!raceForm;
  const [detailRun,   setDetailRun]   = useState<Run | null>(null);
  const [editingDetail, setEditingDetail] = useState(false);
  const [showCoach,   setShowCoach]   = useState(false);
  // Set when the coach is opened about a specific plan session (see openCoach) so
  // the chat greets/steers about it and rides its context; null on a plain open.
  const [coachSession, setCoachSession] = useState<CoachSessionContext | null>(null);
  // The conversation the chat was last closed with (CoachChat's onSuspend).
  // Re-opening the coach restores it instead of starting over: its own in-app
  // links close the chat to land the runner on a screen, and coming back should
  // continue where they left off.
  const [coachResume, setCoachResume] = useState<CoachChatSnapshot | null>(null);
  // The week whose review the chat was opened for (Home's card), null for any other open.
  const [coachReviewWeek, setCoachReviewWeek] = useState<string | null>(null);
  const [coachDraft, setCoachDraft] = useState<string | null>(null);
  // Non-null while the beta feedback sheet is open; the value is the screen it
  // was opened from.
  const [feedbackSource, setFeedbackSource] = useState<FeedbackSource | null>(null);
  // Stash from a "Set as target" promote → consumed by PlanView's setup form.
  const [planPrefill, setPlanPrefill] = useState<PlanPrefill | null>(null);
  // Set only by the coach's "change your goal" link: PlanView opens straight
  // into its editor rather than the plan it is asking the runner to rebuild.
  const [planEditNonce, setPlanEditNonce] = useState(0);
  // Same one-shot shape for "Change my plan" opened from Home: the Plan tab arrives on its sheet.
  const [planChangeNonce, setPlanChangeNonce] = useState(0);
  // Which Progress sub-tab to open, and a nonce so navigating there again (even
  // to the same sub-tab) re-applies it.
  const [progressSub,  setProgressSub]  = useState<ProgressSub>("log");
  const [progressNonce,setProgressNonce]= useState(0);
  // Runs to scroll to + flag in History after an async change (HR relink, watch
  // import). Set by goToRuns from a toast action; auto-cleared on a timeout.
  const [highlight,    setHighlight]    = useState<RunHighlight | null>(null);
  // Bumped by goHome so the Home view remounts even when it's already the active
  // tab — with no router, remounting IS how a view's own screen state is dropped.
  const [homeNonce,    setHomeNonce]    = useState(0);
  // A new view opens at its top. Layout effect: before paint, and before a view's own
  // passive scroll-to-target (History's highlight, Plan's session hint) runs.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [tab, progressNonce, homeNonce]);
  // A group invite carried through sign-up, spent once the app is ready (docs/race-group.md).
  const [pendingGroupJoin, setPendingGroupJoin] = useState<{ token: string; editionId: string } | null>(null);
  // Walking away from the Races tab ends an invite still being resolved or answered there.
  const pendingGroupJoinRef = useRef(pendingGroupJoin);
  useEffect(() => { pendingGroupJoinRef.current = pendingGroupJoin; }, [pendingGroupJoin]);
  const leaveRacesIntent = () => {
    if (pendingGroupJoinRef.current) clearLandingIntent();
    setPendingGroupJoin(null); setOpenGroupEdition(null);
  };
  const leaveRacesRef = useRef(leaveRacesIntent);
  // eslint-disable-next-line react-hooks/refs
  leaveRacesRef.current = leaveRacesIntent;
  // Home's "someone joined your group" card, and the race page "See the group" opens (docs/race-group.md).
  const [shareMoment, setShareMoment] = useState<{ moment: ShareMoment; entry: MomentEntry } | null>(null);
  const openShareMoment = (moment: ShareMoment, entry: MomentEntry) => setShareMoment({ moment, entry });
  const [yearStory, setYearStory] = useState<{ year: number; today: string } | null>(null);
  const openYearStory = (year: number) => setYearStory({ year, today: ymd(new Date()) });
  const [groupNews, setGroupNews] = useState<GroupHomeNews | null>(null);
  const [openGroupEdition, setOpenGroupEdition] = useState<string | null>(null);

  // An optional `action` ({label, onClick}) turns the toast into an undoable one.
  const showToast = (msg: string, type = "ok", action?: ToastAction) =>
    setToast({id: toastIdRef.current++, msg, type, action});
  // Latest-ref so the once-registered window listeners below (auth notices)
  // don't have to re-subscribe on every render to reach this render's closure.
  const showToastRef = useRef(showToast);
  // eslint-disable-next-line react-hooks/refs
  showToastRef.current = showToast;
  const withLimitNotice = (ctx: UserContextState) => {
    const notes = ctx?.notes || "";
    if (notes.length < USER_CONTEXT_NOTICE_CHARS) return ctx;
    const last = ctx.lastLimitNoticeAt ? Date.parse(ctx.lastLimitNoticeAt) : 0;
    if (last && Date.now() - last < weekMs) return ctx;
    showToast(t("app.toasts.memoryFull"));
    return { ...ctx, lastLimitNoticeAt: new Date().toISOString() };
  };

  // Navigate to History and flag the given runs (scroll to the first, ring +
  // pill on each). The single seam behind the async-HR and watch-import toasts.
  const goToRuns = (ids: string[], label: string) => {
    const list = (ids || []).filter((id): id is string => !!id);
    if (!list.length) return;
    setHighlight({ ids: list, label });
    setProgressSub("log"); setProgressNonce(n => n + 1); setTab("progress");
  };
  // One toast when async HR relink fills in one or more runs (boot + foreground),
  // with a link that jumps to and flags those runs so the change is visible —
  // the relink lands minutes after the run, often on a screen the user isn't on.
  const notifyHrAdded = (ids: string[]) => {
    if (!ids.length) return;
    showToast(t("app.toasts.hrAdded", { count: ids.length }), "ok",
      { label: t("app.toasts.viewRuns", { count: ids.length }),
        onClick: () => goToRuns(ids, t("progress.history.hrBadge")) });
  };

  // Shared by both HR retry points (boot + foreground) so the relink logic can't drift.
  // Applies the fetched HR (or just clears the marker); the caller batches one notifyHrAdded
  // toast after its flush, so this stays a pure state update.
  const patchRunHr = (runId: string, patch: RunPatch) => {
    setRuns(prev => {
      // A run carries at most ONE pending marker (hrPending on Android,
      // hrPendingHk on iOS), so one patch clears both fields harmlessly and
      // serves both platforms' flushers.
      const next = prev.map(x => x.id === runId ? { ...x, ...patch, hrPending: undefined, hrPendingHk: undefined } : x);
      db.set(STORAGE_KEYS.RUNS, next);
      return next;
    });
  };

  useEffect(() => {
    (async () => {
      const r = await db.get(STORAGE_KEYS.RUNS) as Run[] | null;
      const p = await db.get(STORAGE_KEYS.PLAN) as Plan | null;
      const s = await db.get(STORAGE_KEYS.SETTINGS) as Partial<SettingsState> | null;
      const rc = await db.get(STORAGE_KEYS.RACES) as Partial<RacesState> | null;
      const uc = await db.get(STORAGE_KEYS.USER_CONTEXT) as Partial<UserContextState> | null;
      const sl = readStretchLog(await db.get(STORAGE_KEYS.STRETCH_LOG));
      if (r) setRuns(r);
      setStretchLog(sl);
      if (p) setPlan(p);
      if (s) setSettings(prev => ({...prev, ...s}));
      // The synced language preference wins over the boot-time device guess
      // once the blob arrives (async side-effect, not a sync setState).
      if (s && isLangId(s.language)) void setLocale(s.language);
      if (uc) {
        const nextContext = { notes: "", ...uc };
        userContextRef.current = nextContext;
        setUserContext(nextContext);
      }
      // Seed seenBadges silently the first time so existing users with history
      // don't get a flurry of unlock toasts on first launch of this feature.
      const loaded: RacesState = { participations: [], seenBadges: null, ...(rc || {}) };
      if (loaded.seenBadges == null) {
        loaded.seenBadges = unlockedIds(computeBadges(r || [], loaded.participations));
        db.set(STORAGE_KEYS.RACES, loaded);
      }
      setRaces(loaded);
      // The catalogue can resolve before the ref-sync effect commits `loaded`.
      racesRef.current = loaded;
      // First-time user, or onboarding started but not finished — resume it.
      // In-progress is marked by `onboardStep`; existing users who already have a
      // name (but no onboarding marker) are treated as onboarded.
      if (!s || (!s.onboarded && (s.onboardStep != null || !s.name))) setOnboarding(true);
      setLoading(false);
      // Load the shared catalogue WITHOUT blocking the splash: a slow/down
      // Supabase must not delay the app. On resolve, publish it and thank the
      // user for any of their contributions that a maintainer has since verified.
      loadCatalogue({ editionIds: referencedEditionIds(loaded.participations, s, p), userId: currentUserId() }).then(cat => {
        setCatalogue(cat);
        // Merge onto the freshest races (racesRef), NOT the boot snapshot: the
        // user may have wishlisted/logged during the load, and that change must
        // not be clobbered by re-persisting a stale object.
        const cur = racesRef.current;
        const { next, fresh } = computeVerifiedThanks(cat, cur, currentUserId());
        if (next !== cur) { setRaces(next); db.set(STORAGE_KEYS.RACES, next); }
        if (fresh.length) {
          showToast(fresh.length === 1
            ? t("app.toasts.contributionVerified", { count: 1 })
            : t("app.toasts.contributionVerified", { count: fresh.length }));
        }
      });
      // Retry any GPS traces that couldn't be uploaded on a previous (offline)
      // save, and relink each to its run once it lands.
      flushPendingRoutes(relinkRouteRef.current);
      // Sweep a live-sharing row left on the air by a killed app. Scoped to a broadcast THIS
      // device published and never confirmed torn down (the row is per-account; an unscoped sweep
      // would delete the run a watching session opened the app to follow). No-op while a
      // recoverable run buffer exists.
      void clearStaleLiveRun();
      // Same deferred cleanup for Health Connect HR (runs stamped hrPending). Only open Health
      // Connect if this DEVICE holds the grant marker: synced `settings.hrMethod` doesn't prove the
      // bridge is safe. Patch the loaded array directly: setRuns(r) may not be committed yet.
      // Actual relinks run on foreground and on run save.
      let bootRuns: Run[] = r || [];
      const bootHrFilled: string[] = [];
      const patchBootRunHr = (runId: string, patch: RunPatch) => {
        bootRuns = bootRuns.map(x => x.id === runId ? { ...x, ...patch, hrPending: undefined, hrPendingHk: undefined } : x);
        setRuns(bootRuns);
        db.set(STORAGE_KEYS.RUNS, bootRuns);
        if (patch.hr != null) bootHrFilled.push(runId);
      };
      // The iOS sibling runs alongside — each flusher only resolves (and only
      // clears) its own source's markers, so both are safe on either platform.
      // Notify once, after both settle, with a link to the filled-in runs.
      Promise.all([
        flushPendingHr(bootRuns, patchBootRunHr, {
          enabled: s?.hrMethod === "healthconnect",
          allowNativeRead: hasHealthConnectAuthorization(),
        }).catch(() => {}),
        flushPendingHkHr(bootRuns, patchBootRunHr, {
          enabled: s?.hrMethod === "healthkit",
        }).catch(() => {}),
      ]).then(() => {
        notifyHrAdded(bootHrFilled);
        // Measure best efforts for GPS runs that predate the feature, so the post-run reward ranks
        // against real history. Chained AFTER the HR flush: that path writes a captured `bootRuns`
        // wholesale and would overwrite an overlapping patch. Silent and optional. The marker is
        // per user, not per device: localStorage outlives sign-out.
        if (backfillDone(user?.id)) return;
        return backfillBestEfforts(bootRuns, user?.id).then(patches => {
          if (!patches.length) return;
          // eslint-disable-next-line seams/best-efforts-through-helpers -- a backfill patch, not a run read
          const byId = new Map(patches.map(p => [p.id, p.bestEfforts]));
          setRuns(prev => {
            const next = prev.map(x => (x.id && byId.has(x.id)) ? { ...x, bestEfforts: byId.get(x.id) } : x);
            db.set(STORAGE_KEYS.RUNS, next);
            return next;
          });
        });
      });
    })();
    // Boot-once load: `t` is stable and must not re-trigger the whole boot on a
    // language switch, so it is intentionally omitted from the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The ONE rescheduling seam for plan-session reminders: `plan` mutates from six places, so
  // deriving the schedule here means none can forget (an effect syncing the OS scheduler, no
  // setState). No-op on web. Reminders outlive the session, so cancel them on sign-out or
  // the next user on a shared phone sees the previous plan's content.
  const signOutClearingReminders = () => { void clearSessionReminders(); onSignOut(); };

  // `loading` is load-bearing: before hydration `plan` is null and `settings` is defaults, so
  // an unguarded run would take the disabled branch and cancel every pending reminder on ANY
  // launch. Same rule as the store: an unpopulated state must never become a destructive write.
  const reminderKey = JSON.stringify(prefsFrom(settings)) + "|" + i18n.language;
  useEffect(() => {
    if (loading) return;
    void syncSessionReminders(plan, prefsFrom(settings));
    // `settings` is read through the serialized reminderKey so an unrelated
    // settings edit doesn't re-schedule the whole plan. The language is in the
    // key because the notification text is baked by t() at schedule time —
    // without it, pending reminders keep the language they were written in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, reminderKey, loading]);

  // Back online: retry queued route uploads straight away — they otherwise wait
  // for the next app load, and a killed app never reaches it. The app_state blob
  // retries itself (src/db.ts owns that seam).
  useEffect(() => {
    const onOnline = () => flushPendingRoutes(relinkRouteRef.current);
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  // Auto-dismiss the toast. setState here runs from a timer callback (not
  // synchronously in the effect body), and clears on unmount / re-show. An
  // actionable (undo) toast lingers longer so it can actually be tapped.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.action ? 6000 : 3000);
    return () => clearTimeout(t);
  }, [toast]);

  // Fade the run highlight (ring + "New"/"❤" pills) after a while so it doesn't
  // linger as a stale marker. Timer callback, not a sync setState in the effect.
  useEffect(() => {
    if (!highlight) return;
    const to = setTimeout(() => setHighlight(null), 12000);
    return () => clearTimeout(to);
  }, [highlight]);

  // Global back/Escape: closes the topmost overlay (useDismissable stack); with none open,
  // returns to the home tab, and on Android a back press already home exits. Registered once;
  // the live tab is read through a ref. Onboarding deliberately does NOT register, so it
  // stays an unskippable gate.
  const tabRef = useRef(tab);
  useEffect(() => { tabRef.current = tab; }, [tab]);
  useEffect(() => { if (!onboarding && tab !== "progress") reportScreen(screenForTab(tab)); }, [tab, onboarding]);
  useEffect(() => resetScreenReport, []);
  const recorderMinimizedRef = useRef(recorderMinimized);
  useEffect(() => { recorderMinimizedRef.current = recorderMinimized; }, [recorderMinimized]);
  useEffect(() => {
    const goBack = (): boolean => {
      if (dismissTop()) return true;
      // Raw setter: this listener is registered once, and going TO Home is the
      // one tab change with nothing to spend (see `setTab`).
      if (tabRef.current !== "dash") { if (tabRef.current === "races") leaveRacesRef.current(); setTabState("dash"); return true; }
      // Never exit over a minimized recording: finishing the activity stops the
      // services recording it. Back returns to the recorder instead.
      if (recorderMinimizedRef.current) { setRecorderMinimized(false); return true; }
      return false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && goBack()) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    let active = true;
    let handle: PluginListenerHandle | undefined;
    if (isNative) {
      CapApp.addListener("backButton", () => { if (!goBack()) CapApp.exitApp(); })
        .then(h => { if (active) handle = h; else h.remove?.(); });
    }
    return () => {
      active = false;
      window.removeEventListener("keydown", onKey);
      handle?.remove?.();
    };
  }, []);

  // Health Connect HR often lands minutes after a run finishes (once the watch
  // syncs), so retry the deferred relink whenever the app returns to the
  // foreground — not only on cold start.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      const filled: string[] = [];
      const collect = (runId: string, patch: RunPatch) => {
        patchRunHr(runId, patch);
        if (patch.hr != null) filled.push(runId);
      };
      Promise.all([
        flushPendingHr(runsRef.current, collect, {
          enabled: settingsRef.current.hrMethod === "healthconnect",
          allowNativeRead: hasHealthConnectAuthorization(),
        }).catch(() => {}),
        flushPendingHkHr(runsRef.current, collect, {
          enabled: settingsRef.current.hrMethod === "healthkit",
        }).catch(() => {}),
      ]).then(() => notifyHrAdded(filled));
      // A watch run often lands in Health Connect minutes after the run (once the
      // watch syncs to Garmin Connect), so re-scan on foreground too.
      checkWatchRef.current().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
    // patchRunHr only closes over stable setters — see the boot effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // First watch-import scan once the initial data load has finished (runs are
  // needed for dedupe). Runs after the loading→false render so checkWatchRef holds
  // the committed scanner. Native + opt-in + local grant are all checked inside.
  useEffect(() => {
    if (loading) return;
    checkWatchRef.current().catch(() => {});
    planAutomationRef.current();
  }, [loading]);
  // A slow or offline boot reconciles after loading; the automation's once-per-boot turn is then.
  useEffect(() => subscribeStoreReconciled(() => planAutomationRef.current()), []);

  // The one reader of the stashed landing intent: only a loaded, reconciled, onboarded app reads it.
  // An invite opens the race page and is spent once the race resolved, never by a failed read.
  // The watch page's plan intent (docs/watch-cta.md) is spent on the spot, or by onboarding beginning.
  const claimGroupJoinRef = useRef<() => void>(() => {});
  // Once per app session: a later claim could pull the runner off a screen holding unsaved work.
  const groupJoinClaimed = useRef(false);
  const claimGroupJoin = () => {
    if (!loading && onboarding) consumePlanIntent();
    if (groupJoinClaimed.current || loading || onboarding || recorderOpen || pendingGroupJoin || !isStoreLoaded() || !isStoreReconciled()) return;
    if (peekPlanIntent()) {
      groupJoinClaimed.current = true;
      consumePlanIntent();
      if (plan || logPrefill) return;
      if (inRaceDayMode(settings, plan)) openRaceDayPlan(upcomingRace(races.participations, ymd(new Date())), { promote: promoteEdition, goTab: setTab });
      else setTab("plan");
      return;
    }
    const j = peekJoinIntent();
    if (!j) return;
    groupJoinClaimed.current = true;
    setPendingGroupJoin({ token: j.token, editionId: j.editionId });
    setTab("races");
  };
  const endGroupJoin = () => { clearLandingIntent(); setPendingGroupJoin(null); };
  // eslint-disable-next-line react-hooks/refs
  claimGroupJoinRef.current = claimGroupJoin;
  useEffect(() => { claimGroupJoinRef.current(); }, [loading, onboarding, recorderOpen]);
  useEffect(() => subscribeStoreReconciled(() => claimGroupJoinRef.current()), []);

  // Race field (docs/race-field.md). The public name lives on profiles, never in the blob;
  // undefined = not read (yet, or the read failed).
  const uid = user?.id ?? null;
  const { publicName, setPublicName, reloadPublicName } = usePublicName(uid);
  // A race that leaves the list on this device owes its membership a delete, retried until
  // it lands (docs/race-field.md). Never before the store is loaded and reconciled.
  const listedIds = () => (racesRef.current.participations || []).map(p => p.editionId).filter((id): id is string => !!id);
  const fieldReconciler = useRef<ReturnType<typeof createFieldReconciler> | null>(null);
  useEffect(() => {
    if (!uid) return;
    const rec = createFieldReconciler(async () => {
      if (!isStoreLoaded() || !isStoreReconciled()) return true;
      return leavePendingFields(uid, listedIds);
    });
    fieldReconciler.current = rec;
    const onVisible = () => { if (document.visibilityState === "visible") rec.run(); };
    window.addEventListener("online", rec.run);
    document.addEventListener("visibilitychange", onVisible);
    const unsub = subscribeStoreReconciled(rec.run);
    return () => {
      rec.stop(); unsub();
      window.removeEventListener("online", rec.run);
      document.removeEventListener("visibilitychange", onVisible);
      fieldReconciler.current = null;
    };
  }, [uid]);
  useCardSweep(uid, loading);
  // Read once the store is reconciled and on each foreground, never polled; a failed read is null and spends nothing.
  const loadGroupNewsRef = useRef<() => void>(() => {});
  const newsGen = useRef(0);
  // News seen, or voided by leaving a group or clearing the name; a read already in flight is dropped.
  const clearGroupNews = (editionId?: string) => {
    newsGen.current++;
    setGroupNews(prev => !editionId || prev?.editionId === editionId ? null : prev);
  };
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    loadGroupNewsRef.current = () => {
      if (!isStoreLoaded() || !isStoreReconciled()) return;
      const gen = newsGen.current;
      void fetchGroupNews(uid).then(next => {
        if (alive && gen === newsGen.current) setGroupNews(prev => prev?.key === next?.key ? prev : next);
      });
    };
    const run = () => loadGroupNewsRef.current();
    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", onVisible);
    const unsub = subscribeStoreReconciled(run);
    run();
    return () => { alive = false; unsub(); document.removeEventListener("visibilitychange", onVisible); };
  }, [uid]);
  const spendGroupNews = (editionId: string) => {
    if (!uid) return;
    void markGroupSeen(uid, [editionId]).then(ok => { if (ok) setGroupNews(prev => prev?.editionId === editionId ? null : prev); });
  };
  const listedEditions = (races.participations || []).map(p => p.editionId).filter(Boolean).sort().join(",");
  const prevListed = useRef<string[] | null>(null);
  useEffect(() => {
    if (loading || !uid) return;
    const now = listedEditions ? listedEditions.split(",") : [];
    const prev = prevListed.current;
    prevListed.current = now;
    noteListedEditions(uid, prev ? prev.filter(id => !now.includes(id)) : [], now);
    fieldReconciler.current?.run();
  }, [listedEditions, loading, uid]);

  const savePlan     = (p: Plan) => { setPlan(p); db.set(STORAGE_KEYS.PLAN, p); track("plan_generated", {}); };
  const restorePlan  = (p: Plan) => { setPlan(p); db.set(STORAGE_KEYS.PLAN, p); };
  // Complete a cloud provider's OAuth return (no-op on a normal load or unconfigured provider).
  // On success enable the provider and scan now; on a failed exchange tell the user.
  // Two triggers: the boot effect (web reload / native cold start) and the
  // "rc-cloud-oauth-return" event App.tsx fires when the deep link lands warm.
  const finishCloudReturn = (id: string) => {
    const complete = cloudAuthCompleters[id];
    if (!complete) return;
    complete().then(result => {
      if (result === "idle") return;
      if (result === "failed") { showToast(t("settings.integrations.connectFailed"), "err"); return; }
      const next = { ...settingsRef.current, imports: { ...settingsRef.current.imports, [id]: true } };
      saveSettings(next);
      // Update the ref synchronously too: the [settings] sync effect only runs
      // after React commits (a macrotask), but the scan below runs this tick and
      // gates the provider on providerEnabledInSettings(settingsRef.current) —
      // without this, the "scan straight away" would skip it until the next boot.
      settingsRef.current = next;
      showToast(t("settings.integrations.connectSuccess"));
      // Cache it for the next Settings open, and flip an open panel's row now
      // (the event's id scopes it to that one row).
      setCloudStatus(id, true);
      track("integration_connect", { provider: id, outcome: "connected" });
      window.dispatchEvent(new CustomEvent("rc-cloud-connected", { detail: { id } }));
      checkWatchRef.current({ manual: true }).catch(() => {});
    }).catch(() => {});
  };
  const finishCloudReturnRef = useRef(finishCloudReturn);
  // Latest-ref pattern (same as checkWatchRef above): the long-lived deep-link
  // listener below must call this render's closure, not a stale one.
  // eslint-disable-next-line react-hooks/refs
  finishCloudReturnRef.current = finishCloudReturn;
  useEffect(() => {
    if (loading) return;
    for (const id of Object.keys(cloudAuthCompleters)) finishCloudReturnRef.current(id);
  }, [loading]);
  useEffect(() => {
    const onCloudReturn = (e: Event) => {
      const id = (e as CustomEvent).detail?.id;
      if (typeof id === "string") finishCloudReturnRef.current(id);
    };
    window.addEventListener("rc-cloud-oauth-return", onCloudReturn);
    return () => window.removeEventListener("rc-cloud-oauth-return", onCloudReturn);
  }, []);

  // App.tsx handles auth callbacks (deep link on native, URL params on web) but
  // has no toast of its own — it emits this instead. Today that's the
  // email-change confirmation coming back from the mail app: it must say
  // something, because the user just left the app, tapped a link and returned.
  useEffect(() => {
    const drain = () => {
      const notice = takeAuthNotice();
      if (notice) showToastRef.current(t(notice.key, notice.vars || {}), notice.type);
    };
    drain(); // a deep link that cold-started the app was handled before this mounted
    window.addEventListener(AUTH_NOTICE_EVENT, drain);
    return () => window.removeEventListener(AUTH_NOTICE_EVENT, drain);
  }, [t]);
  const saveUserContext = (next: Partial<UserContextState>) => {
    const clean = withLimitNotice({ notes: String(next?.notes || "").slice(0, USER_CONTEXT_MAX_CHARS), lastLimitNoticeAt: next?.lastLimitNoticeAt || null });
    userContextRef.current = clean;
    setUserContext(clean);
    db.set(STORAGE_KEYS.USER_CONTEXT, clean);
  };
  const appendUserContext = (lines: string | string[]) => {
    const incoming = (Array.isArray(lines) ? lines : [lines]).map(x => String(x || "").trim()).filter(Boolean);
    if (!incoming.length) return false;
    const prev = userContextRef.current || { notes: "" };
    const baseNotes = String(prev.notes || "");
    const existing = new Set(baseNotes.split("\n").map(memoryKey).filter(Boolean));
    const nextLines = [];
    let joined = baseNotes.trim();
    for (const line of incoming) {
      const key = memoryKey(line);
      if (!key || existing.has(key)) continue;
      const candidate = [joined, line].filter(Boolean).join("\n");
      if (candidate.length > USER_CONTEXT_MAX_CHARS) continue;
      existing.add(key);
      nextLines.push(line);
      joined = candidate;
    }
    if (!nextLines.length) return false;
    const next = withLimitNotice({ ...prev, notes: joined });
    userContextRef.current = next;
    setUserContext(next);
    db.set(STORAGE_KEYS.USER_CONTEXT, next);
    return true;
  };

  // Fold badge state into a races object: silently seed `seenBadges` the first
  // time (no toast flurry for existing users), then toast only genuinely new
  // unlocks. Pure-ish — only side effect is the toast — so it's safe to call
  // from event handlers (badges are derived, never an effect/cascading render).
  const reconcileBadges = (nextRuns: Run[], nextRaces: RacesState, nextStretch: StretchLogEntry[] = stretchLog): RacesState => {
    const badges = computeBadges(nextRuns, nextRaces.participations || [], nextStretch);
    const unlocked = unlockedIds(badges);
    if (nextRaces.seenBadges == null) return { ...nextRaces, seenBadges: unlocked };
    const seenBadges = nextRaces.seenBadges;
    const fresh = unlocked.filter(id => !seenBadges.includes(id));
    if (!fresh.length) return nextRaces;
    const first = badges.find(b => b.id === fresh[0]);
    const moment = unlockMoment(badges, fresh, unlocked.length);
    const share = moment && canShareImage()
      ? { label: t("shareCard.badges.open"), onClick: () => setShareMoment({ moment, entry: "toast" }) }
      : undefined;
    showToast(fresh.length === 1 ? t("app.toasts.badgeUnlocked", { count: 1, label: first?.label || t("app.toasts.newBadge") }) : t("app.toasts.badgeUnlocked", { count: fresh.length }), "badge", share);
    return { ...nextRaces, seenBadges: unlocked };
  };
  const commitRaces = (next: RacesState) => { setRaces(next); db.set(STORAGE_KEYS.RACES, next); };
  // Passed to children: persist a races change and reconcile badges off it.
  const saveRaces  = (next: RacesState) => commitRaces(reconcileBadges(runs, next));

  // Apply a coach-accepted plan. "coach" mode re-stamps done/skipped/runId by session id
  // (the proposal derives from the current plan; coach tools never edit done sessions).
  // Deliberately NOT savePlan: that tracks "plan_generated", this is an edit.
  const applyCoachPlan = (p: Plan) => {
    const merged = carryProgress(plan, p, "coach");
    setPlan(merged);
    db.set(STORAGE_KEYS.PLAN, merged);
  };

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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuiltPlan reads exactly these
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
    const nextSettings = moveTarget ? { ...settings, raceDate: c.newDate } : settings;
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
  const dateChanges = raceDateChanges(races.participations, catalogue,
    { editionId: settings.targetEditionId, raceDate: settings.raceDate }, races.dateAcks, ymd(new Date()));

  // Re-fetch + re-hydrate the catalogue (after a user contributes), so the new
  // entry shows immediately — contributions are instant + global.
  const refreshCatalogue = async () => {
    setCatalogue([...await loadCatalogue({ editionIds: referencedEditionIds(races.participations, settings, plan), userId: currentUserId() })]);
  };

  // Promote a catalogue edition to the training target: list it, stash the prefill and open
  // PlanView's setup. The target itself waits for the build (PlanView sets targetEditionId),
  // so no unrealistic auto-goal is left behind; a cancelled setup leaves a wishlist race.
  const promoteEdition = (joined: JoinedEdition | Promotable) => {
    const e = joined.edition;
    const goalSec = (races.participations || []).find(p => p.editionId === e.id)?.goalSec || null;
    // The outgoing target keeps the goal it was trained for on its own race.
    const outgoing = settings.targetEditionId !== e.id ? settings.targetEditionId : null;
    const withOutgoing = withGoal(races.participations || [], outgoing, Number(settings.goalSec) || 0);
    // The race trained for is always on the list: the Races tab lists participations only.
    const kept = withOutgoing.some(p => p.editionId === e.id) ? withOutgoing : [...withOutgoing, {
      editionId: e.id, raceId: joined.raceId || "", label: editionLabel({ name: String(joined.name) }, e),
      raceDate: e.date, distanceKm: e.distanceKm, status: "wishlist", timeSec: null, runId: null, source: "manual", notes: "",
    }];
    if (kept !== races.participations) commitRaces({ ...races, participations: kept });
    setPlanPrefill({ raceDate: e.date, distanceKm: e.distanceKm, raceElevation: e.elevation || 0, editionId: e.id, label: editionLabel({ name: String(joined.name) }, e), goalSec });
    setTab("plan");
    track("race_target_set", {});
  };

  // Take a race off the list, with an Undo that puts back that race alone, into the list as it is
  // by then (racesRef), so a change made in between survives.
  const removeRace = (editionId: string) => {
    const before = racesRef.current;
    const removed = (before.participations || []).find(p => p.editionId === editionId);
    if (!removed) return;
    // Neither side can unlock a badge, so no reconcile: a stale one could rewrite seenBadges.
    commitRaces({ ...before, participations: (before.participations || []).filter(p => p.editionId !== editionId) });
    showToast(t("races.toast.removed"), "ok", { label: t("common.undo"), onClick: () => {
      const cur = racesRef.current;
      if ((cur.participations || []).some(p => p.editionId === editionId)) return;
      commitRaces({ ...cur, participations: [...(cur.participations || []), removed] });
    } });
  };

  // Race-day auto-detect (src/utils/raceCompletion.ts): a saved run matching a plan race's
  // date + distance yields the races with that edition done (plus pre-change participations for
  // Undo) and the RACE session to tick. `isMain` gates confetti; null when nothing matches.
  const detectCompletion = (added: Run[], baseRaces: RacesState) =>
    detectRaceCompletion({ added, plan, settings, races: baseRaces, yourRaceLabel: t("app.toasts.yourRace") });

  // The one place a "what's next?" answer is acted on. Every answer spends the
  // prompt (whatsNextFor records which race it was for); a race goes to the
  // Plan setup via promoteEdition, Keep improving / a lighter plan build an
  // open plan over the old one, with an Undo.
  const startNextGoal = (a: WhatsNextAnswer, feeling: Feeling | null, variant: WhatsNextVariant, km: number) => {
    const info = planPhase({ plan, settings, participations: races.participations || [], runs }, ymd(new Date()));
    const key = info?.race ? raceKey(info.race) : "";
    // Only a race that is over is answered for: before it, a dismissed manual sheet must not spend the real one.
    const over = info?.phase === "debrief" || info?.phase === "recovery" || info?.phase === "choosing";
    const stamp: Partial<SettingsState> = { ...(key && over ? { whatsNextFor: key } : {}), ...(variant === "raceFirst" ? { raceBridgeSeen: true } : {}) };
    track("whats_next_answered", {
      variant, choice: a.choice, ...(feeling ? { feeling } : {}),
      ...(a.choice === "improve" ? { target: a.target } : a.choice === "lighter" ? { target: "healthy" } : {}),
    });
    setWhatsNext(null);
    if (a.choice === "later" || a.choice === "race") {
      patchSettings(stamp);
      if (a.choice === "race") { if (a.edition) promoteEdition(a.edition); else setTab("races"); }
      return;
    }
    const choice: OpenChoice = a.choice === "lighter"
      ? { target: "healthy", light: true, distanceKm: km || Number(settings.distanceKm) || 10 }
      : { target: a.target, distanceKm: a.distanceKm || km || Number(settings.distanceKm) || 10 };
    const prevPlan = plan;
    const built = buildOpenPlan(settings, choice, {
      runs, races: secondaryRaces(races.participations || [], null),
      afterRace: recentRace({ plan, participations: races.participations, runs, settings }, ymd(new Date())),
    });
    // Undo reverts only the fields the plan start changed; the stamp stays so it can't re-open the prompt.
    const patch = openSettingsPatch(choice);
    const before = Object.fromEntries(Object.keys(patch).map(k => [k, settings[k as keyof SettingsState]])) as Partial<SettingsState>;
    const next = carryProgress(plan, built, "rebuild");
    patchSettings({ ...stamp, ...patch });
    savePlan(next);
    planRef.current = next;
    showToast(t(a.choice === "lighter" ? "whatsNext.toast.lighter" : "whatsNext.toast.started"), "ok",
      prevPlan ? { label: t("common.undo"), onClick: () => {
        if (planRef.current !== next) return;
        patchSettings(before);
        restorePlan(prevPlan);
        planRef.current = prevPlan;
        showToast(t("whatsNext.toast.undone"));
      } } : undefined);
  };

  // The only automatic plan writes, once per boot (never on foreground: a long-lived WebView
  // cache can be stale). They wait for a loaded AND reconciled store and never run over a
  // recording. Reads refs, so a second call in the same tick sees the first one's write.
  const runPlanAutomation = () => {
    if (loading || onboarding || recorderOpen || !isStoreLoaded() || !isStoreReconciled()) return;
    const p = planRef.current;
    if (!p) return;
    const s = settingsRef.current, today = ymd(new Date());
    // Refs older than the cache (a newer server row adopted without a remount) must not be written back.
    if (!isCached(STORAGE_KEYS.PLAN, p) || !isCached(STORAGE_KEYS.SETTINGS, s)) return;
    const parts = racesRef.current.participations || [];
    const rs = runsRef.current;
    if (goalKind(p) !== "race") {
      // An open plan keeps a block ahead of the runner: append the next ones.
      if (!extensionDue(p, today)) return;
      const next = extendedOpenPlan(p, s, rs, secondaryRaces(parts, null), today);
      if (!next) return;
      setPlan(next); db.set(STORAGE_KEYS.PLAN, next); planRef.current = next;
      track("open_plan_extended", {});
      return;
    }
    // A runner who never answered "what's next" gets a gentle plan that keeps them going.
    const due = autoStartDue({ plan: p, settings: s, participations: parts, runs: rs }, today);
    if (!due) return;
    const choice: OpenChoice = { target: "healthy", distanceKm: due.info.race.km || Number(s.distanceKm) || 10 };
    const built = buildOpenPlan(s, choice, {
      runs: rs, races: secondaryRaces(parts, null),
      afterRace: recentRace({ plan: p, participations: parts, runs: rs, settings: s }, today),
    });
    const np = carryProgress(p, { ...built, goal: { ...built.goal!, autoFor: due.key } }, "rebuild");
    const ns = { ...s, ...openSettingsPatch(choice) };
    saveSettings(ns); settingsRef.current = ns;
    savePlan(np); planRef.current = np;
    track("open_plan_autostarted", { hadRuns: due.hadRuns });
  };
  // eslint-disable-next-line react-hooks/refs
  planAutomationRef.current = runPlanAutomation;

  // `opts.skipDetect` is set when the run is created by the Races "log result"
  // flow, which already marks the race done — so we don't double-detect it.
  // `opts.celebrated`: the recorder's finish screen already showed the efforts.
  // `opts.fresh`: saved by the runner from a recorder or the form, not imported.
  const addRuns = (rs: Partial<Run>[], opts: { skipDetect?: boolean; celebrated?: boolean; fresh?: boolean } = {}) => {
    const added: Run[] = rs.map((r, i) => ({...r, date: r.date || ymd(new Date()), km: Number(r.km) || 0, id: r.id || ("r" + Date.now() + i)} as Run));
    const nextRuns = added.concat(runs).sort((a, b) => b.date.localeCompare(a.date));
    setRuns(nextRuns); db.set(STORAGE_KEYS.RUNS, nextRuns);
    // Watch imports: remember which Health Connect sessions have landed so a
    // rescan never re-offers them (idempotent even if the run is later deleted).
    markSeen(added.map(r => r.hcId).filter((id): id is string => !!id));
    // Telemetry-safe: how a run reached the log (GPS vs manual) and how many at once
    // (CSV import lands as a batch). No run contents are sent.
    track("run_logged", { count: rs.length, source: rs[0]?.source || "manual" });
    // Race-day auto-detect, then reconcile badges against the new runs + races.
    const det = opts.skipDetect ? null : detectCompletion(added, races);
    const merged = reconcileBadges(nextRuns, det ? det.nextRaces : races);
    commitRaces(merged);
    if (det) {
      track("race_completed", { source: "auto" });
      if (det.isMain) setCelebrate(true);
      if (det.raceDay && settings.raceBridgeSeen === false) setWhatsNext({ variant: "raceFirst", label: det.label, km: det.km });
      // Not re-dated: the race happened on its own day.
      const link = det.link;
      if (link) linkSess(link.wNum, link.sId, link.runId);
      showToast(t("app.toasts.loggedAsRace", { label: det.label }), "ok", { label: t("common.undo"), onClick: () => {
        commitRaces(reconcileBadges(nextRuns, { ...merged, participations: det.undoParts }));
        if (link) unlinkSess(link.wNum, link.sId);
      } });
    }
    // Post-run reward: how the run that just landed ranks against the log. Only
    // for a SINGLE run — a CSV/watch batch would otherwise stack sheets over an
    // import the user is only skimming. Pure and local, so this costs nothing.
    if (opts.fresh && added.length === 1 && !isCrossTraining(added[0]) && ranRecently(added[0].date)) review.armMoment();
    if (added.length === 1 && !opts.celebrated) {
      const efforts = runAchievements(added[0], nextRuns);
      // One burst per save: race day already fires its own confetti.
      if (efforts.length) setAchievement({ run: added[0], efforts, confetti: !det?.isMain && efforts.some(isPersonalBest) });
    }
    // Return the runs as stored (with generated ids) so a caller can flag them.
    return added;
  };

  // Every session-progress edit goes through the pure writers in sessionMatch.ts,
  // so done/skipped/runId/date can never drift apart across the handlers below.
  const updatePlan = (fn: (plan: Plan) => Plan) => {
    setPlan(prev => {
      if (!prev) return prev;
      const p = fn(prev);
      if (p === prev) return prev;
      db.set(STORAGE_KEYS.PLAN, p);
      return p;
    });
  };
  const patchSess = (wNum: number, sId: string, patch: (s: PlanSession) => PlanSession) =>
    updatePlan(p => patchSession(p, wNum, sId, patch));
  const toggleSess = (wNum: number, sId: string) => updatePlan(p => toggleSession(p, wNum, sId));
  // Only ever called from a confirmed tap; `date` re-dates the session to the day the run happened.
  const linkSess = (wNum: number, sId: string, runId: string | null, date?: string) =>
    updatePlan(p => linkSession(p, wNum, sId, runId, date));
  // The confirmation card's Undo: `date` puts back the date the link moved it from.
  const unlinkSess = (wNum: number, sId: string, date?: string) =>
    updatePlan(p => unlinkSession(p, wNum, sId, date));
  const skipSess = (wNum: number, sId: string) => updatePlan(p => skipSession(p, wNum, sId));

  // The main race's outcome from outside the recorder (the debrief, Races): the
  // RACE session is ticked and, for a catalogue race, its participation written.
  // One Undo puts both back; `quiet` leaves the toast to the caller.
  const racesWith = (race: MainRace, fields: Partial<Participation>): RacesState => {
    const parts = races.participations || [];
    const prev = parts.find(p => p.editionId === race.editionId);
    if (prev) return { ...races, participations: parts.map(p => p === prev ? { ...p, ...fields } : p) };
    const joined = findEdition(race.editionId);
    return { ...races, participations: [...parts, {
      editionId: race.editionId, raceId: joined?.raceId, raceDate: race.date, distanceKm: race.km,
      label: joined ? editionLabel({ name: String(joined.name) }, joined.edition) : t("app.toasts.yourRace"),
      status: "wishlist", timeSec: null, runId: null, source: "manual", notes: "", ...fields }] };
  };
  const settleRace = (runId: string | null, timeSec: number | null, opts: { notes?: string; quiet?: boolean } = {}) => {
    const race = mainRace(planRef.current ?? plan, settings);
    if (!race) return false;
    const prevRaces = races;
    if (race.editionId) {
      const prev = (races.participations || []).find(p => p.editionId === race.editionId);
      saveRaces(racesWith(race, { status: "done", timeSec: timeSec ?? prev?.timeSec ?? null, runId,
        source: prev?.status === "done" ? prev.source : "manual", notes: opts.notes ?? prev?.notes ?? "" }));
    }
    linkSess(race.wNum, race.sId, runId);
    if (!opts.quiet) showToast(t("dashboard.debrief.toast.linked"), "ok", { label: t("common.undo"), onClick: () => {
      commitRaces(prevRaces);
      unlinkSess(race.wNum, race.sId);
    } });
    return true;
  };
  const skipRace = () => {
    const race = mainRace(planRef.current ?? plan, settings);
    if (!race) return;
    const prevRaces = races;
    if (race.editionId) saveRaces(racesWith(race, { status: "skipped", timeSec: null, runId: null }));
    patchSess(race.wNum, race.sId, s => ({...s, skipped: true, done: false, runId: null}));
    showToast(t("dashboard.debrief.toast.skipped"), "ok", { label: t("common.undo"), onClick: () => {
      commitRaces(prevRaces);
      patchSess(race.wNum, race.sId, s => ({...s, skipped: false}));
    } });
  };
  // Opens the Plan tab straight on its goal editor (the one-shot request is
  // cleared by setTab on the way out).
  const openPlanGoalEdit = () => { setPlanEditNonce(n => n + 1); setTab("plan"); };
  const openChangePlan = (source: "overdue") => {
    track("plan_change_opened", { source });
    setPlanChangeNonce(n => n + 1); setTab("plan");
  };

  // The runner's own plan edit (src/utils/planEdit.ts). Warnings were already
  // shown and accepted in the sheet; the toast's Undo restores the plan as it
  // was, unless something else has changed it since.
  const editSession = (edit: SessionEdit, warnings: number) => {
    const before = planRef.current;
    const next = before ? applySessionEdit(before, edit, ymd(new Date()), { runWalk: settings }) : null;
    if (!before || !next) { showToast(t("plan.editor.toast.failed"), "err"); return; }
    setPlan(next);
    db.set(STORAGE_KEYS.PLAN, next);
    planRef.current = next;
    const orig = edit.kind !== "add" ? findSession(before, edit.sessionId)?.session : null;
    track("plan_session_edited", {
      action: edit.kind, warnings,
      ...(edit.kind === "update" && orig ? {
        moved: edit.date !== orig.date, swapped: !!edit.swapWith,
        retyped: edit.type !== orig.type, resized: edit.km !== Number(orig.km),
      } : {}),
    });
    showToast(t("plan.editor.toast." + edit.kind), "ok", { label: t("common.undo"), onClick: () => {
      if (planRef.current !== next) return;
      restorePlan(before);
      planRef.current = before;
      showToast(t("plan.toast.restored"));
    } });
  };

  // "Sore or injured?" during the recovery after a race: shorten what's left.
  const lightenRecoveryPlan = () => {
    const before = planRef.current;
    const next = before ? lightenRecovery(before, ymd(new Date())) : null;
    if (!before || !next) { showToast(t("dashboard.sore.toast.nothing")); return; }
    setPlan(next);
    db.set(STORAGE_KEYS.PLAN, next);
    planRef.current = next;
    showToast(t("dashboard.sore.toast.lighter"), "ok", { label: t("common.undo"), onClick: () => {
      if (planRef.current !== next) return;
      restorePlan(before);
      planRef.current = before;
      showToast(t("plan.toast.restored"));
    } });
  };

  const deleteRun = (id: string) => {
    // The run's public card pages go with it; a failure is remembered for the card sweep.
    if (uid) void removeRunCardsOrQueue(uid, id);
    setRuns(prev => {
      const r = prev.find(x => x.id === id);
      // Drop the trace too (privacy) — whether already synced (routeId, or an
      // HR-only sidecar under hrRouteId) or still waiting in the offline queue
      // (routeTmp), so a deleted run never leaks its route/HR to the cloud on a
      // later flush.
      if (r?.routeId) deleteRoute(r.routeId);
      if (r?.hrRouteId) deleteRoute(r.hrRouteId);
      if (r?.routeTmp) removePendingRoute(r.routeTmp);
      const next = prev.filter(x => x.id !== id);
      db.set(STORAGE_KEYS.RUNS, next);
      return next;
    });
    // A session that pointed at this run must let go of it, or the plan keeps
    // asserting evidence that no longer exists.
    setPlan(prev => {
      const released = releaseRun(prev, id);
      if (released === prev) return prev;
      db.set(STORAGE_KEYS.PLAN, released);
      return released;
    });
    showToast(t("app.toasts.runDeleted"));
  };

  const updateRun = (id: string, patch: RunPatch) => {
    setRuns(prev => {
      // The date may have changed, so re-sort to keep the list newest-first.
      const next = prev.map(r => r.id === id ? {...r, ...patch} : r)
        .sort((a, b) => b.date.localeCompare(a.date));
      db.set(STORAGE_KEYS.RUNS, next);
      return next;
    });
    showToast(t("app.toasts.runUpdated"));
  };

  // A fresher cheer count for a published run (RunDetailModal's gated re-read); silent, and only a change is written.
  const onCheers = (id: string, cheers: number) => {
    setRuns(prev => {
      if (!prev.some(r => r.id === id && r.cheers !== cheers)) return prev;
      const next = prev.map(r => r.id === id ? { ...r, cheers } : r);
      db.set(STORAGE_KEYS.RUNS, next);
      return next;
    });
  };

  const exportData    = async () => {
    // GPS traces live in their own table, so pull them in to make the backup
    // self-contained (and portable for data-export requests).
    let routes: RouteBackup[] = [];
    try { routes = await getAllRoutes(); } catch { /* backup still works without */ }
    setBackupRoutes(routes);
    setShowBackup(true);
  };
  const handleRestore = (d: { runs?: Run[]; plan?: Plan | null; settings?: Partial<SettingsState>; races?: RacesState; userContext?: UserContextState; routes?: RouteBackup[]; stretchLog?: StretchLogEntry[] }) => {
    if (d.runs)     { setRuns(d.runs);         db.set(STORAGE_KEYS.RUNS, d.runs); }
    if (d.plan)     { setPlan(d.plan);          db.set(STORAGE_KEYS.PLAN, d.plan); }
    if (d.settings) { const nextSettings = { ...settings, ...d.settings }; setSettings(nextSettings);  db.set(STORAGE_KEYS.SETTINGS, nextSettings);
      // Apply a restored language immediately (like the boot-load path), so the
      // UI switches to the backup's preference instead of staying on the old one.
      if (isLangId(nextSettings.language)) void setLocale(nextSettings.language); }
    if (d.races)    { setRaces(d.races);         db.set(STORAGE_KEYS.RACES, d.races); }
    if (d.userContext) saveUserContext(d.userContext);
    if (Array.isArray(d.stretchLog)) { const sl = readStretchLog(d.stretchLog); setStretchLog(sl); db.set(STORAGE_KEYS.STRETCH_LOG, sl); }
    if (d.routes)   { restoreRoutes(d.routes as Parameters<typeof restoreRoutes>[0]); }
    showToast(t("app.toasts.restored", { n: d.runs ? d.runs.length : 0 }));
  };

  if (loading) return (
    <div className="h-screen bg-page flex items-center justify-center">
      <Loader className="text-accent-fg animate-spin" size={32}/>
    </div>
  );

  // Always remounts the log screen (prefillVer is its key) so a bare goLog() can pull it back to the
  // form. A recorder hand-off carries the session this run most likely settles
  // (src/utils/sessionMatch.ts): an OFFER the log form lets the runner decline, never a silent
  // plan edit. An explicit link (Start run from a plan row) is already chosen, not an offer.
  const offeredSession = (run: Partial<Run>) =>
    ({ session: bestSessionForRun(planRef.current, run), sessionOffered: true });

  // The full row behind a {wNum, sId} the runner already chose (a plan session's
  // "Start run"), so every hand-off carries a session the log form can re-check.
  const sessionRow = (link: { wNum: number; sId: string } | null): SessionWithWeek | null => {
    const s = planRef.current?.weeks?.find(w => w.weekNumber === link?.wNum)
      ?.sessions?.find(x => x.id === link?.sId);
    return s && link ? { ...s, wNum: link.wNum } : null;
  };

  const chosenOrOffered = (link: { wNum: number; sId: string } | null, run: Partial<Run>) => {
    const chosen = sessionRow(link);
    return chosen ? { session: chosen, sessionOffered: false } : offeredSession(run);
  };

  const goLog = (prefill?: RunPrefill) => { setLogPrefill(prefill || null); setLogImportOpen(false); setTab("log"); setPrefillVer(v => v + 1); };
  // Land on the Log tab with the file-import panel open (Settings ->
  // Integrations vendor guides). Bumps prefillVer so LogView remounts and reads
  // openImport as initial state even when already on the Log tab.
  const goImport = () => { setLogPrefill(null); setLogImportOpen(true); setTab("log"); setPrefillVer(v => v + 1); };

  // Scan every registered import integration (src/imports/registry.ts) for finished runs.
  // Auto scans a 7-day window once per session; the Settings button passes manual + a wider
  // window. One run goes through the LogView review, several land as a batch. Returns the
  // count of new runs found.
  const scanImports = async ({ days, manual = false }: { days?: number; manual?: boolean } = {}) => {
    // The once-per-session gate exists to keep health-store round-trips quiet;
    // a cloud backfill mid-flight (more history behind the page cap) is exempt
    // so it can continue on later foreground scans. The cooldown still applies.
    if (!manual && ((watchAutoShownRef.current && !cloudBackfillPending()) || Date.now() - watchLastScanRef.current < WATCH_AUTO_SCAN_COOLDOWN_MS)) return 0;
    watchLastScanRef.current = Date.now();
    // The unsaved draft is a run too: its watch copy must not be offered beside it.
    const scanned = await scanAllProviders(runDraftRef.current ? [runDraftRef.current as Run, ...runsRef.current] : runsRef.current, {
      ...(days ? { days } : {}),
      trigger: manual ? "manual" : "auto", // diagnostics label for the sync-log
      // The synced preference gates the health-store providers (watchImport is
      // shared by Health Connect and HealthKit); providers only check
      // device-local state (grant markers) themselves.
      enabled: p => providerEnabledInSettings(settingsRef.current, p.id) || !p.connect,
    });
    // Persist any route trace / raw HR series a provider returned and swap them
    // for a routeId (GPS) or hrRouteId (HR-only) — the transient points/hrSamples
    // never belong in the stored run (blob bloat). HealthKit imports Apple Watch
    // routes + HR; Health Connect imports HR series (no routes exist there yet).
    const found = scanned.length ? await persistImportedRoutes(scanned) : [];
    if (!found.length) {
      // Nothing survived dedupe → nothing for the user to confirm, but a cloud
      // provider may still hold a deferred ack for pages whose candidates all
      // collapsed as duplicates — commit it or those pages re-serve forever.
      await commitCloudScans();
      return 0;
    }
    if (!manual) watchAutoShownRef.current = true;
    // Both toast actions navigate to a tab, and a manual scan is started from
    // Settings — which stays open over the destination, so tapping the action
    // looked like the sync button had done nothing. Close what's open through
    // its own handler first, the same way the header's go-Home reset does.
    const goVia = (nav: () => void) => { dismissAll(); nav(); };
    // Name the integration that delivered these runs ("from Suunto"). Read off `scanned`: the
    // stamp is transient and persistImportedRoutes already stripped it from `found`. A merged
    // scan falls back to the generic name.
    const source = t(`app.toasts.sources.${scanSourceId(scanned) ?? "generic"}`,
      { defaultValue: t("app.toasts.sources.generic") });
    if (found.length === 1) {
      const r = found[0];
      // The deferred cloud ack for this run rides LogView's onSaved (the
      // prefill carries extId) — a dismissed review re-serves it next scan.
      showToast(t("app.toasts.foundRun", { source, km: r.km, date: fmt.sht(r.date || "") }), "ok",
        // Imports only ever map to running types (watch/mapping.ts), so this
        // must not reach that day's cross-training session either.
        { label: t("app.toasts.review"), onClick: () => goVia(() => goLog({ ...r, ...offeredSession(r) })) });
    } else {
      showToast(t("app.toasts.foundRuns", { source, n: found.length }), "ok",
        { label: t("app.toasts.importAll"), onClick: () => {
          const added = addRuns(found);
          // The runs are saved — cloud providers may now ack their pages
          // (a missed toast would instead re-serve them next scan).
          commitCloudScans();
          // Jump to History and flag the freshly imported runs as "New".
          goVia(() => goToRuns(added.map(a => a.id).filter((id): id is string => !!id), t("progress.history.newBadge")));
        } });
    }
    return found.length;
  };
  // Latest-ref pattern: keep the ref pointing at this render's scanner so the
  // long-lived boot/foreground listeners always call one with fresh runs/plan.
  // eslint-disable-next-line react-hooks/refs
  checkWatchRef.current = scanImports;
  const goProgress = (sub?: string) => { setProgressSub(sub === "stats" || sub === "badges" ? sub : "log"); setProgressNonce(n => n + 1); setTab("progress"); };
  // Header brand mark's "back to Home": a full reset. Every overlay is dismissed through its
  // OWN close handler (a guarded one can refuse) and every pending navigation intent is dropped.
  // Coach in-app links (src/utils/coachLinks.ts): close the chat first, it is a full-screen modal
  // that would hide the navigation.
  const goCoachLink = (target: CoachLinkTarget) => {
    setShowCoach(false);
    switch (target) {
      case "goal":         openPlanGoalEdit(); break;
      case "log":          goLog(); break;
      case "training":     openSettings("training"); break;
      case "integrations": openSettings("integrations"); break;
      case "history":      goProgress("log"); break;
      case "next":         setWhatsNext({ variant: "manual" }); break;
    }
  };

  const goHome = () => {
    resumeRecorderRef.current = null;
    dismissAll();
    setLogPrefill(null); setLogImportOpen(false); setPlanPrefill(null); setCoachResume(null);
    setProgressSub("log"); setHighlight(null); setStretchOpen(null); setShareMoment(null); setYearStory(null);
    setPendingGroupJoin(null); setOpenGroupEdition(null); clearLandingIntent();
    setTab("dash"); setHomeNonce(n => n + 1);
  };
  // A page id deep-links onto that sub-page; a bare call (or an event from
  // onClick={openSettings}) opens the hub menu. Guard on value so a click event
  // never counts as a page, the same shape openTracker/openCoach use.
  const openSettings = (page?: unknown) => {
    saveUserContext(userContextRef.current);
    setSettingsPage(page === "account" || page === "integrations" || page === "training" || page === "help" || page === "publicName" || page === "sharedCards" || page === "premium" ? page : null);
    setShowSettings(true);
  };
  // Leaving settings FOR another full-screen flow (backup, restore, coach,
  // import, delete): drop the pending recorder so it can't reappear when that
  // flow is done — only closing settings itself returns to the recorder.
  const leaveSettings = () => { resumeRecorderRef.current = null; setShowSettings(false); };
  const closeSettings = () => {
    setShowSettings(false);
    reloadPublicName();
    const resume = resumeRecorderRef.current;
    resumeRecorderRef.current = null;
    if (resume === "tracker") setShowTracker(true);
    if (resume === "indoor") setShowIndoor(true);
  };
  const configureHrFrom = (recorder: "tracker" | "indoor", page?: SettingsPage) => {
    if (recorder === "tracker") setShowTracker(false); else setShowIndoor(false);
    resumeRecorderRef.current = recorder;
    openSettings(page || "integrations");
  };
  // The overdue explainer's half of the two one-time coach signposts; the
  // coachmark's `markCoachIntroSeen` sits up with `setTab`, which spends it.
  const markCoachOverdueIntroSeen = () => saveSettings({...settings, coachOverdueIntroSeen: true});
  // Beta feedback: one sheet, three doors (the floating pill, the coach chat
  // header, the settings hub). `source` names the screen in the stored row and
  // in the context block the user is shown before sending.
  const openFeedback = (source: FeedbackSource) => {
    setFeedbackSource(source);
    // Opening it answers the pointer, whatever led here.
    if (settings.feedbackIntroSeen === false) {
      if (tab === "dash" && settings.coachIntroSeen !== false && !onboarding) track("hint_resolved", { hint: "feedback_intro", how: "acted" });
      markFeedbackIntroSeen();
    }
    track("feedback_opened", { source });
  };
  // A session-context object opens the coach about that session; a bare call
  // (or an event from onClick={openCoach}) opens a fresh chat. Guard on shape
  // so the click event never counts as a session. `source` is analytics only.
  const openCoach = (session?: unknown, source?: CoachSource) => {
    const ctx = session && typeof session === "object" && "session" in session ? session as CoachSessionContext : null;
    // Opening about a specific session is an explicit fresh start — unless the
    // retained conversation is already about that same session. A bare open
    // (header pill, dashboard) always resumes what was left.
    if (ctx) setCoachResume(r => (r && r.sessionKey === coachSessionKey(ctx) ? r : null));
    setCoachSession(ctx); setCoachReviewWeek(null); setCoachDraft(null); setShowCoach(true);
    // Opening the coach answers the pointer, whatever led here.
    coachIntroActed();
    if (settings.coachIntroSeen === false) markCoachIntroSeen();
    track("coach_opened", { source: source || (ctx ? "plan_session" : "other") });
  };
  const openWeekReview = (week: string) => {
    setCoachResume(null); setCoachSession(null); setCoachReviewWeek(week); setCoachDraft(null); setShowCoach(true);
    coachIntroActed();
    if (settings.coachIntroSeen === false) markCoachIntroSeen();
    track("coach_opened", { source: "weekly_review" });
  };
  // Home's coach signal: a fresh chat with the message waiting in the input, for the runner to send.
  const openCoachWith = (draft: string, seen: { kind: string; week: string }) => {
    setCoachResume(null); setCoachSession(null); setCoachReviewWeek(null); setCoachDraft(draft); setShowCoach(true);
    coachIntroActed();
    patchSettings({ coachSignalSeen: seen, ...(settings.coachIntroSeen === false ? { coachIntroSeen: true } : {}) });
    track("coach_opened", { source: "signal" });
  };
  const logStretch = (routine: RoutineId, variant: VariantId, sec: number) => {
    const now = new Date();
    const next = appendStretchLog(stretchLog, { date: ymd(now), at: now.getTime(), routine, variant, sec });
    setStretchLog(next);
    db.set(STORAGE_KEYS.STRETCH_LOG, next);
    const reconciled = reconcileBadges(runs, races, next);
    if (reconciled !== races) commitRaces(reconciled);
    track("stretch_completed", { routine, variant });
  };
  // Premium affordances show when the tier is unveiled too; a free tap re-reads the
  // entitlement first (an offline sign-in reads as free) and only then gets the teaser.
  // Never over a recording: the player's audio and screen lock would fight the recorder's.
  const openStretch = async (target?: StretchTarget) => {
    if (recorderOpen) return;
    setStretchOpen({ target: target ?? null });
  };
  // A live run just saved: offer its cool-down straight away, by the same rules as Home's banner.
  const offerStretchAfterRun = (saved: Run[]) => {
    const s = stretchSuggestion({ runs: [...saved, ...runs], plan, log: stretchLog, now: new Date(),
      enabled: settings.stretchSuggest !== false, dismissedOn: settings.stretchDismissed });
    if (s?.routine === "cooldown" && !recorderOpen) setStretchOpen({ target: s, afterRun: true });
  };
  const onLogDone = () => { setLogPrefill(null); setTab("dash"); };
  const reviewDraft = (draft: RunPrefill) => { setRunDraft(draft); saveRunDraft(user?.id, draft); goLog(draft); };
  const dropDraft = () => { setRunDraft(null); clearRunDraft(); };
  // The draft's session was matched at finish time; the plan may have moved on since.
  const openDraft = () => {
    if (!runDraft) return;
    const s = runDraft.session;
    const live = s && plan?.weeks.find(w => w.weekNumber === s.wNum)?.sessions.find(x => x.id === s.id);
    const draft = !s || (live && live.date === s.date && !live.done && !live.skipped) ? runDraft
      : { ...runDraft, session: null, sessionOffered: false };
    if (draft !== runDraft) { setRunDraft(draft); saveRunDraft(user?.id, draft); }
    goLog(draft);
  };
  // One unsaved run at a time: a second recording would overwrite the first.
  const draftBlocksRecording = () => {
    if (!runDraft) return false;
    setShowRecordSheet(false);
    // Already on screen: reopening would remount the review and drop what was typed.
    if (!reviewingDraft) openDraft();
    showToast(t("tracker.minimize.saveFirst"), "info");
    return true;
  };
  const reviewingDraft = tab === "log" && !!logPrefill && logPrefill.source !== "watch" && isRecordedArrival(logPrefill);
  const discardDraft = () => {
    if (runDraft?.routeId) void deleteRoute(runDraft.routeId);
    if (runDraft?.hrRouteId) void deleteRoute(runDraft.hrRouteId);
    if (runDraft?.routeTmp) removePendingRoute(runDraft.routeTmp);
    dropDraft(); onLogDone();
  };
  // The link is whatever the save screen ended up with: the session the runner arrived on,
  // or the offered one they didn't decline.
  const onLogSaved = (saved: Run[], link: { wNum: number; sId: string } | null) => {
    if (link) {
      // A race addRuns detected is already linked, and its own toast carries the Undo that also reverts the result.
      const before = planRef.current?.weeks.find(w => w.weekNumber === link.wNum)?.sessions.find(s => s.id === link.sId);
      const byDetection = !!before?.done && !!saved[0]?.id && before.runId === saved[0].id;
      linkSess(link.wNum, link.sId, saved[0]?.id || null);
      const ticked = before;
      if (ticked && !byDetection) showToast(t("log.session.ticked", { date: fmt.sht(ticked.date) }), "ok",
        { label: t("common.undo"), onClick: () => unlinkSess(link.wNum, link.sId) });
    }
    // A saved single-run import review (prefill carries the provider extId) confirms the cloud page.
    if (logPrefill?.extId) commitCloudScans();
    if (logPrefill?.source === "gps") offerStretchAfterRun(saved);
    // Premium only, and only a run saved through the finish/review flow, never a batch or an imported one
    // (the server refuses those too).
    if (wantsDebrief(isPremium, logPrefill, saved)) requestDebrief(saved[0]);
    if (reviewingDraft) dropDraft();
  };
  const requestDebrief = (run: Run) => {
    const id = run.id;
    if (!id) return;
    void coachDebrief(id).then(text => {
      track("run_debrief", { outcome: text ? "ready" : "none" });
      if (!text) return;
      setRuns(prev => {
        const next = prev.map(r => r.id === id ? { ...r, debrief: text } : r);
        db.set(STORAGE_KEYS.RUNS, next);
        return next;
      });
      // Never opens a sheet: a quiet toast the runner can ignore (the note stays on the run's detail).
      if (!recorderOpenRef.current) {
        showToastRef.current(t("coach.debrief.toast"), "ok",
          { label: t("coach.debrief.toastAction"), onClick: () => setDetailRun({ ...run, debrief: text }) });
      }
    });
  };
  // "What's next?": the post-race trigger is derived from where the runner
  // stands (and waits for anything else that is up); the race-first and manual
  // variants are opened by state. An answer of any kind spends the trigger.
  const todayStr = ymd(new Date());
  const phaseInfo = planPhase({ plan, settings, participations: races.participations || [], runs }, todayStr);
  const calm = tab === "dash" && !onboarding && !recorderOpen && !achievement && !showSettings && !showCoach && !showRecordSheet
    && !stretchOpen && !detailRun && !feedbackSource && !showRaceForm && !showLiveWatch && !showBackup && !showRestore && !showDeleteAccount
    && settings.coachIntroSeen !== false && settings.feedbackIntroSeen !== false;
  const nextSheet = whatsNext ?? (calm && whatsNextDue(phaseInfo, plan, settings.whatsNextFor, todayStr)
    && !autoStartDue({ plan, settings, participations: races.participations || [], runs }, todayStr) ? { variant: "afterRace" as const } : null);
  const nextSheetKm = (nextSheet && "km" in nextSheet ? nextSheet.km : 0) || phaseInfo?.race?.km || Number(settings.distanceKm) || Number(plan?.goal?.distanceKm) || 0;
  const shared = {groupNews, spendGroupNews, clearGroupNews, openRaceGroup: (editionId: string) => { setOpenGroupEdition(editionId); setTab("races"); }, publicName, onPublicNameSaved: setPublicName, reviewCard: review.card, openFeedback, openWhatsNext: () => setWhatsNext({ variant: "manual" }), isPremium, premiumOpen, garminIntroOpen, stretchLog, openStretch, openShareMoment, openYearStory, recorderOpen, availableUpdate, runs, plan, settings, races, userContext, addRuns, savePlan, restorePlan, saveSettings, saveUserContext, patchSettings, saveRaces, setRaceInPlan, removeRace, promoteEdition, previewTargetGoal, updateTargetGoal, updatePlanDays, dismissHorizon, horizonNote, dateChanges, applyRaceDateChange, keepRaceDate, toggleSess, skipSess, settleRace, skipRace, openPlanGoalEdit, openChangePlan, editSession, lightenRecovery: lightenRecoveryPlan, linkSess, unlinkSess, buildPlan, exportData, deleteRun, updateRun, showToast, goTab: setTab, goLog, goProgress, goToRuns, highlight, openSettings, openRaceForm: (onPicked?: (race: CatalogueRace, editionId: string | null) => void) => setRaceForm({ onPicked }),
    // A {wNum, sId} link opens the tracker from that plan session so the saved
    // run auto-ticks it; a bare call (or an event from onClick={openTracker})
    // opens it unlinked. Guard on shape so a click event never counts as a link.
    openTracker: (link?: unknown) => {
      if (recorderOpen) { setRecorderMinimized(false); return; }
      if (draftBlocksRecording()) return;
      const l = link && typeof link === "object" && "sId" in link && "wNum" in link ? link as { wNum: number; sId: string; findRouteKm?: number } : null;
      setTrackerLink(l ? { wNum: l.wNum, sId: l.sId } : null);
      setTrackerFindKm(l && typeof l.findRouteKm === "number" && l.findRouteKm > 0 ? l.findRouteKm : undefined);
      setShowTracker(true);
    },
    // Same {wNum, sId} link contract as openTracker, for the indoor recorder —
    // a plan's cross-training day records here rather than through GPS.
    openIndoor: (link?: unknown) => {
      if (recorderOpen) { setRecorderMinimized(false); return; }
      if (draftBlocksRecording()) return;
      const l = link && typeof link === "object" && "sId" in link && "wNum" in link ? link as { wNum: number; sId: string; activity?: RunActivity } : null;
      setIndoorLink(l ? { wNum: l.wNum, sId: l.sId, activity: l.activity } : null);
      setShowIndoor(true);
    },
    // Open the full-screen per-run analytics view. Guard on shape so a click
    // event (onClick={openRunDetail}) never counts as a run. Keys on `durationSec`
    // (a Run field) rather than `km`, which a PlanSession also has — so a
    // plan-session card wired bare here can't slip through as a Run.
    openRunDetail: (run?: unknown) => {
      const r = run && typeof run === "object" && "durationSec" in run ? run as Run : null;
      if (r) setDetailRun(r);
    },
    openCoach, openCoachWith, openWeekReview, markCoachOverdueIntroSeen,
    // An interrupted run waiting to be resumed/saved (Dashboard banner). The
    // tracker owns the actual resume/discard; the banner is just the way in.
    recovery: recoveryInfo,
    // A live run to follow, and the way in. Suppressed while the tracker is open:
    // the recording device must not offer to watch itself.
    liveRun: showTracker ? null : (liveRun.active ? liveRun.row : null),
    openLiveWatch: () => setShowLiveWatch(true),
    // Manual "scan older runs" for the Integrations settings panel — wider window,
    // bypasses the once-per-session auto throttle.
    scanImportsNow: () => checkWatchRef.current({ days: WATCH_MANUAL_SCAN_DAYS, manual: true })};
  // Record is a center FAB (an action, not a destination), so the row holds the
  // four real destinations, split 2 / 2 around it.
  return (
    <div className="bg-page text-fg min-h-screen" style={{fontFamily:"system-ui,-apple-system,sans-serif"}}>
      {toastP.rendered && <Toast key={toastP.rendered.id} {...toastP.rendered} closing={toastP.closing}/>}
      {celebrate   && <Confetti onDone={() => setCelebrate(false)}/>}
      {onboarding  && <OnboardingWizard settings={settings}
        addRace={addRace} addEdition={addEdition}
        refreshCatalogue={refreshCatalogue} showToast={showToast}
        onSaveProgress={(partial, step) => saveSettings({...settings, ...partial, onboardStep: step})}
        onComplete={result => {
          const { live } = result;
          const next = onboardedSettings(settings, result);
          saveSettings(next);
          if (onboardingBuildsPlan(next, !!live)) {
            const afterRace = recentRace({ plan: null, participations: races.participations, runs, settings: next }, ymd(new Date()));
            // A fitness runner trains in blocks of their own, not towards an invented race.
            savePlan(next.goalKind === "block"
              ? buildOpenPlan(next, { kind: "block", target: next.openTarget ?? "further", distanceKm: Number(next.distanceKm) || 5 }, { runs, afterRace, startNow: true, races: secondaryRaces(races.participations, null) })
              : seenHorizon(buildPlan(next.raceDate, next.goalSec, next.planSessions, next.distanceKm, next.raceElevation, {recentRuns: runs, style: next.planStyle, level: next.trainingLevel, runWalk: next, recovery: true, afterRace, startNow: true,
                races: secondaryRaces(races.participations, next.targetEditionId), mainEditionId: next.targetEditionId ?? null})));
          }
          // A catalogue race picked in onboarding is the training target — also
          // surface it in the Races tab as a wishlist participation (the tab lists
          // participations, not the settings target). Skip if already present.
          const pickedEdition = live ? live.editionId : next.targetEditionId;
          const joined = findEdition(pickedEdition);
          if (joined && !(races.participations || []).some(p => p.editionId === pickedEdition)) {
            const ed = joined.edition;
            const participations = [...(races.participations || []), {
              editionId: ed.id, raceId: joined.raceId, label: editionLabel({ name: String(joined.name) }, ed),
              raceDate: ed.date, distanceKm: ed.distanceKm,
              status: "wishlist" as const, timeSec: null, runId: null, source: live ? RACE_DAY_SOURCE : "onboarding", notes: "",
            }];
            // Seen without a toast: the first Home already carries the Coach pointer, and a badge over it hid the greeting.
            commitRaces({ ...races, participations, seenBadges: unlockedIds(computeBadges(runs, participations, stretchLog)) });
          }
          setOnboarding(false);
          track("onboarding_completed", {intent: live ? "live" : settings.intent || "race"});
        }}/>}
      {/* Unlinked opens: a run recorded from here is OFFERED whatever plan
          session it plausibly settles (offeredSession), to confirm on the save
          screen, rather than claiming one up front the way a plan row's
          Start run does. */}
      {showRecordSheet && <RecordSheet
        onTrack={() => shared.openTracker()}
        onIndoor={() => shared.openIndoor()}
        onManual={() => goLog()}
        onStretch={() => openStretch()}
        onClose={() => setShowRecordSheet(false)}/>}
      {stretchOpen && !(stretchOpen.afterRun && achievement) && (
        <ChunkLoadBoundary fallback={null}
          onError={() => { setStretchOpen(null); showToast(t("stretch.loadError"), "err"); }}>
          <Suspense fallback={<div className="fixed inset-0 bg-page z-50"/>}>
            <StretchSheet target={stretchOpen.target} weekCount={stretchesThisWeek(stretchLog, new Date())} log={stretchLog}
              voice={settings.stretchVoice !== false} onVoiceChange={on => patchSettings({ stretchVoice: on })}
              onComplete={logStretch} onClose={() => setStretchOpen(null)}/>
          </Suspense>
        </ChunkLoadBoundary>
      )}
      {showTracker && <LiveRunTracker showToast={showToast} hrMethod={settings.hrMethod} hrOptOut={settings.hrOptOut}
        initialFindKm={trackerFindKm} session={trackerSession} runs={runs} plan={plan} participations={races.participations} isPremium={isPremium} premiumOpen={premiumOpen} onRefreshPremium={onRefreshPremium}
        settings={settings} onSettingsPatch={patchSettings}
        minimized={recorderMinimized} onMinimize={() => setRecorderMinimized(true)} onRestore={() => setRecorderMinimized(false)}
        onConfigureHr={page => configureHrFrom("tracker", page)}
        onDeclineHr={() => patchSettings({ hrOptOut: true })} onHrSetupAsked={() => patchSettings({ hrSetupAsked: true })}
        onFinish={prefill => { setShowTracker(false); setRecorderMinimized(false); reviewDraft({ ...prefill, ...chosenOrOffered(trackerLink, prefill) }); setTrackerLink(null); setTrackerFindKm(undefined); }}
        onClose={() => { setShowTracker(false); setRecorderMinimized(false); setTrackerLink(null); setTrackerFindKm(undefined); }}/>}
      {showIndoor && <IndoorTracker showToast={showToast} settings={settings} runs={runs} plan={plan} participations={races.participations} session={indoorSession} initialActivity={indoorLink?.activity}
        minimized={recorderMinimized} onMinimize={() => setRecorderMinimized(true)} onRestore={() => setRecorderMinimized(false)}
        onConfigureHr={page => configureHrFrom("indoor", page)}
        onDeclineHr={() => patchSettings({ hrOptOut: true })} onHrSetupAsked={() => patchSettings({ hrSetupAsked: true })}
        // An indoor save can only tick a cross-training day, never that day's
        // easy run — and the GPS tracker above is filtered the other way.
        onFinish={prefill => { setShowIndoor(false); setRecorderMinimized(false); reviewDraft({ ...prefill, ...chosenOrOffered(indoorLink, prefill) }); setIndoorLink(null); }}
        onClose={() => { setShowIndoor(false); setRecorderMinimized(false); setIndoorLink(null); }}/>}
      {showLiveWatch && <LiveWatchModal row={liveRun.row} onClose={() => setShowLiveWatch(false)}/>}
      {showBackup && <BackupModal
        data={{runs, plan, settings, races, userContext, ...(stretchLog.length ? {stretchLog} : {}), ...(backupRoutes.length ? {routes: backupRoutes} : {})}}
        onClose={() => setShowBackup(false)}/>
      }
      {yearStory && <YearStoryGate runs={runs} participations={races?.participations || []} stretch={stretchLog} year={yearStory.year} today={yearStory.today} showToast={showToast} onClose={() => setYearStory(null)}/>}
      {shareMoment && <MomentShareGate moment={shareMoment.moment} entry={shareMoment.entry} showToast={showToast} onClose={() => setShareMoment(null)}/>}
      {showRestore && <RestoreModal onRestore={handleRestore}     onClose={() => setShowRestore(false)}/>}
      {showSettings && <SettingsModal
        settings={settings} saveSettings={saveSettings} userContext={userContext} saveUserContext={saveUserContext} showToast={showToast}
        scanImportsNow={shared.scanImportsNow} user={user} plan={plan} initialPage={settingsPage ?? undefined}
        publicName={publicName} onPublicNameSaved={setPublicName} clearGroupNews={clearGroupNews}
        isPremium={isPremium} premiumOpen={premiumOpen} premiumUntil={premiumUntil} onRefreshPremium={onRefreshPremium}
        canRate={!!reviewChannel?.link} onRate={review.rateFromSettings}
        onBackup={()  => { leaveSettings(); exportData(); }}
        onRestore={() => { leaveSettings(); setShowRestore(true); }}
        onSignOut={signOutClearingReminders}
        onOpenCoach={plan ? () => { leaveSettings(); openCoach(null, "settings"); } : undefined}
        onImportFile={() => { leaveSettings(); goImport(); }}
        onFeedback={() => openFeedback("settings")}
        onDeleteAccount={() => { leaveSettings(); setShowDeleteAccount(true); }}
        onClose={closeSettings}/>}
      {showDeleteAccount && <DeleteAccountModal
        onSignOut={signOutClearingReminders}
        onClose={() => setShowDeleteAccount(false)}/>}
      {showCoach && plan && (
        // A stale-chunk / transient network failure loading the lazy CoachChat
        // module must not white-screen the app: close the modal and toast instead
        // (unmounting resets the boundary so re-opening retries the import).
        <ChunkLoadBoundary fallback={null}
          onError={() => { setShowCoach(false); showToast(t("coach.errors.transport.offline"), "err"); }}>
          <Suspense fallback={<div className="fixed inset-0 bg-page z-50"/>}>
            <CoachChat plan={plan} garminData={garminData} onApplyPlan={applyCoachPlan} sessionContext={coachSession}
              appendUserContext={appendUserContext} showToast={showToast}
              onFeedback={() => openFeedback("coach")} onClose={() => setShowCoach(false)}
              onNavigate={goCoachLink} resume={coachResume} onSuspend={setCoachResume}
              reviewWeek={coachReviewWeek} initialDraft={coachDraft}
              onOpenPremium={isPremium || premiumOpen ? () => { setShowCoach(false); openSettings("premium"); } : undefined}
              onReviewShown={week => patchSettings({ weeklyReviewSeen: week })}/>
          </Suspense>
        </ChunkLoadBoundary>
      )}
      {showRaceForm && <RaceFormModal
        addRace={addRace} addEdition={addEdition}
        onContributed={refreshCatalogue} showToast={showToast} onCreated={undefined}
        onUseExisting={raceForm?.onPicked} onClose={() => setRaceForm(null)}/>}
      {detailRun && <RunDetailModal run={detailRun} settings={settings} runs={runs} plan={plan} participations={races.participations} showToast={showToast} onCheers={onCheers} onOpenSharedCards={() => { setDetailRun(null); openSettings("sharedCards"); }} onClose={() => setDetailRun(null)}
        {...(detailRun.id ? { onEdit: () => setEditingDetail(true) } : {})}/>}
      {detailRun?.id && editingDetail && <EditRunModal run={detailRun}
        onSave={(patch: RunPatch) => { updateRun(detailRun.id!, patch); setDetailRun(d => (d ? { ...d, ...patch } : d)); }}
        onClose={() => setEditingDetail(false)}/>}
      {achievement && <RunAchievementSheet {...achievement} onClose={() => setAchievement(null)}/>}
      <StorePrompts calm={calm && !nextSheet} update={availableUpdate} runs={runs}
        reviewChannel={reviewChannel} reviewState={settings.reviewPrompt} reviewMoment={review.moment} onMomentSpent={review.spendMoment}/>
      {/* After the achievement sheet, never stacked on it. Spent on any answer. */}
      {nextSheet && !achievement && <WhatsNextSheet key={nextSheet.variant} variant={nextSheet.variant}
        label={"label" in nextSheet ? nextSheet.label : undefined} kmRef={nextSheetKm}
        recap={nextSheet.variant === "raceFirst" ? null : blockRecap({ plan, runs, today: todayStr, settings,
          race: phaseInfo?.race ? { date: phaseInfo.race.date, runId: phaseInfo.raceRunId } : null })}
        blockRunner={!!plan && goalKind(plan) !== "race"} participations={races.participations || []} runs={runs}
        onAnswer={(a, f) => startNextGoal(a, f, nextSheet.variant, nextSheetKm)}/>}

      {/* The one-time pointer at the header's Coach pill (seeded at onboarding
          completion). Home only, and gated on `plan` exactly like the pill it
          points at — with no plan there is no pill to point to. */}
      {plan && !onboarding && tab === "dash" && settings.coachIntroSeen === false && (
        <Coachmark hint="coach_intro" title={t("app.coachmark.title")} body={t("app.coachmark.body")}
          cta={t("app.coachmark.cta")} onDismiss={markCoachIntroSeen}/>
      )}

      {/* The beta feedback sheet — above the coach chat's own z-50, because the
          coach header is one of the three doors into it. */}
      {feedbackSource && (
        <FeedbackSheet source={feedbackSource}
          introSeen={settings.feedbackIntroSeen !== false}
          onIntroSeen={markFeedbackIntroSeen}
          onSent={() => saveSettings({...settings, feedbackSent: true})}
          showToast={showToast} onClose={() => setFeedbackSource(null)}/>
      )}

      {/* The one-time pointer at the feedback pill (seeded at onboarding
          completion). Waits for the coach pointer to be spent so the two never
          stack on a fresh account's first Home. */}
      {!onboarding && tab === "dash" && settings.feedbackIntroSeen === false
        && settings.coachIntroSeen !== false && (
        <Coachmark hint="feedback_intro" anchor="feedback" title={t("feedback.coachmark.title")}
          body={t("feedback.coachmark.body")} cta={t("app.coachmark.cta")}
          onDismiss={markFeedbackIntroSeen}/>
      )}

      <header className="fixed top-0 inset-x-0 bg-page border-b border-line-subtle flex items-center justify-between px-4 z-20"
        style={{height:"calc(44px + var(--safe-top))", paddingTop:"var(--safe-top)"}}>
        {/* The brand mark doubles as the way Home from anywhere. No aria-label:
            the wordmark beside it is the accessible name. */}
        <button onClick={goHome} title={t("app.header.home")}
          className="flex items-center gap-1.5 -mx-1 px-1 py-1 rounded-lg hover:bg-surface transition-colors">
          <BrandLogo size={15} className="text-accent-fg"/>
          <span translate="no" className="text-sm font-semibold">Running Coach</span>
        </button>
        <div className="flex items-center gap-2">
          {/* Coach in the header so it's reachable from every view; gated on `plan`
              (nothing to adjust without one). Orange so it reads as the headline
              feature, not a utility next to the gear. */}
          {plan && (
            // Labelled, not icon-only: a speech bubble alone doesn't say "AI
            // coach". The cog beside it stays bare on purpose — see the comment
            // there. No aria-label: the visible text is the accessible name.
            <button onClick={() => openCoach(null, "header")} title={t("app.header.coachTitle")}
              className="flex items-center gap-1.5 px-2.5 py-1 text-sm font-semibold text-accent-fg hover:text-accent-fg-soft rounded-full border border-accent/50 bg-accent/10 hover:bg-accent/20 transition-colors">
              <MessageCircle size={14}/>{t("app.header.coach")}
            </button>
          )}
          <button onClick={openSettings} aria-label={t("app.header.settings")}
            className="flex items-center justify-center text-fg-muted hover:text-fg p-1.5 rounded-lg border border-line hover:border-line-hover hover:bg-surface transition-colors">
            <Settings size={15}/>
          </button>
        </div>
      </header>

      <div key={`${tab}:${homeNonce}`} className="animate-view-fade" style={{paddingTop:"calc(44px + var(--safe-top))", paddingBottom:`calc(64px + var(--safe-bottom)${recorderMinimized || (runDraft && !reviewingDraft) ? " + 80px" : ""})`}}>
        {tab === "dash"  && <Dashboard  {...shared}/>}
        {tab === "plan"  && <PlanView   {...shared} planPrefill={planPrefill} clearPlanPrefill={() => setPlanPrefill(null)}
          openEditNonce={planEditNonce} openChangeNonce={planChangeNonce}/>}
        {tab === "log" && (isRecordedArrival(logPrefill)
          ? <RunReview addRuns={addRuns} key={prefillVer} prefill={logPrefill!} onSaved={onLogSaved} onDone={onLogDone}
              {...(reviewingDraft ? { onDiscard: discardDraft } : {})}/>
          : <LogView {...shared} key={prefillVer} prefill={logPrefill} openImport={logImportOpen} onSaved={onLogSaved} onDone={onLogDone}/>)}
        {tab === "races" && <RacesView {...shared} pendingGroupJoin={pendingGroupJoin} onGroupJoinClosed={endGroupJoin} onGroupJoinResolved={() => clearLandingIntent()}
          openEditionId={openGroupEdition} onEditionOpened={() => setOpenGroupEdition(null)}/>}
        {tab === "progress" && <ProgressView {...shared} initialSub={progressSub} navKey={progressNonce}/>}
      </div>

      {!onboarding && !showTracker && !showIndoor && (
        <FeedbackButton collapsed={settings.feedbackSent === true}
          onClick={() => openFeedback(feedbackSourceForTab(tab))}/>
      )}

      {runDraft && !reviewingDraft && !recorderOpen && !onboarding && (
        <MinimizedRecorderBar state="stopped" title={t(runDraft.source === "indoor" ? "tracker.minimize.stoppedSession" : "tracker.minimize.stopped")}
          detail={[runDraft.km ? `${runDraft.km} km` : "", fmt.dur(runDraft.durationSec || 0)].filter(Boolean).join(" · ")}
          onOpen={openDraft}/>
      )}

      <BottomNav
        active={tab}
        className="fixed bottom-0 inset-x-0 z-20"
        onTab={setTab}
        onRecord={() => (recorderOpen ? setRecorderMinimized(false) : setShowRecordSheet(true))}
        onProgress={() => goProgress("stats")}
      />
    </div>
  );
}
