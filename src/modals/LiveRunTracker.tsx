import { useState, useRef, useEffect, useCallback, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { getGpsServiceState, subscribeGpsServiceState } from "../geo/liveNotification";
import { useTranslation } from "react-i18next";
import { Play, Pause, Square, X, Loader, MapPin, HeartPulse, LocateFixed, Search, Lock, Radio, BatteryCharging, Volume2, VolumeX } from "lucide-react";
import { fmt, ymd } from "../utils/format";
import { ROUTE_SIMPLIFY_M, distanceKm, simplify } from "../utils/geo";
import { trimIdleEnds } from "../utils/idleEdges";
import { tracePausesRemoved } from "../utils/pauses";
import { saveRoute, queuePendingRoute } from "../routes";
import { canPublishNow, endLiveRun, publishLiveRun, resetLivePublisher, sweepOwnLiveRun } from "../live/publisher";
import { fetchRunCheers } from "../live/runCheers";
import { mintPublishToken, readPublishToken, storePublishToken } from "../live/publishToken";
import { enableLiveUpload, disableLiveUpload } from "../geo/liveUpload";
import { bestEffortsFromTrack } from "../utils/bestEfforts";
import { celebrate } from "../utils/celebrationHistory";
import type { Celebration } from "../utils/runCelebration";
import { useRunTracker } from "../hooks/useRunTracker";
import { useGuidedWorkout } from "../hooks/useGuidedWorkout";
import { useCountdown } from "../hooks/useCountdown";
import { usePrefersReducedMotion } from "../hooks/usePrefersReducedMotion";
import { useDismissable } from "../hooks/useDismissable";
import { useShareLink } from "../hooks/useShareLink";
import { getHrSource } from "../hr/source";
import { recorderHrSetup, resolveRunHr, runHrFields } from "../hr/runHr";
import { isHrStale, liveHrStatusLine } from "../utils/hr";
import { requestRunNotificationsOnce } from "../geo/notifications";
import { markBatteryNudgeDismissed, openBatteryOptimizationSettings, shouldNudgeBatteryOptimization } from "../geo/battery";
import { RouteMap } from "../components/RouteMap";
import { GuidedWorkoutPanel } from "../components/GuidedWorkoutPanel";
import { WorkoutCard } from "../components/WorkoutCard";
import { workoutTitle } from "../utils/workoutCopy";
import { RecorderOptionRow } from "../components/RecorderOptionRow";
import { GuidanceTour, SPOTLIGHT_CLS } from "../components/GuidanceTour";
import { WorkoutSheet } from "./WorkoutSheet";
import { AudioGuideSheet } from "./AudioGuideSheet";
import { LiveShareSheet } from "./LiveShareSheet";
import { HrNudgeSheet } from "../components/HrNudgeSheet";
import type { HrNudgeChoice } from "../utils/hrNudge";
import { Ctrl, HoldCtrl, CountdownOverlay, DiscardConfirm, RecorderExitBtn, MinimizedRecorderBar } from "../components/RecorderChrome";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { ShareLinkPanel } from "../components/ShareLinkPanel";
import { NotSentTag } from "../components/NotSentTag";
import { shouldOpenShareFlow, showNotSentTag } from "../live/linkSent";
import { BetaBadge } from "../components/BetaBadge";
import { BgLocationDisclosure } from "./BgLocationDisclosure";
import { RouteFinderSheet } from "./RouteFinderSheet";
import { PremiumTeaserSheet } from "./PremiumTeaserSheet";
import { RunCelebration } from "./RunCelebration";
import { isNative } from "../native";
import { routeSuggestEnabled } from "../constants";
import { liveShareArmed, setLiveShareArmed } from "../live/shareSwitch";
import { isBgLocationDisclosed, markBgLocationDisclosed } from "../geo/disclosure";
import { isPremiumActive } from "../premium";
import { premiumLink } from "../utils/premiumLink";
import { previewCue, primeCues } from "../cues";
import { compileSpec, isOpenSpec, readSpec, specFromSession, specWantsAudio, zoneBpm, type WorkoutSpec } from "../utils/workoutSpec";
import { readAudioPrefs, type AudioPrefs } from "../utils/callout";
import { track } from "../telemetry";
import type { HrMethod, Participation, Plan, PlanSession, Run, SettingsPage, SettingsState, SuggestedRoute } from "../types";
import type { RunPrefill } from "../utils/runPrefill";
import type { TrackPointOrGap } from "../utils/geo";

type LiveRunTrackerProps = {
  onFinish: (prefill: RunPrefill) => void;
  onClose: () => void;
  // Hidden behind the rest of the app while a recording carries on: the screen
  // stays mounted (see MinimizedRecorderBar), so nothing about the run stops.
  minimized?: boolean;
  onMinimize?: () => void;
  onRestore?: () => void;
  showToast?: (msg: string, type?: string) => void;
  hrMethod: HrMethod;
  hrOptOut?: boolean;
  // Deep-links into settings; the page defaults to Integrations (where a
  // sensor is paired), but the profile nudge asks for Training profile.
  onConfigureHr?: (page?: SettingsPage) => void;
  onDeclineHr?: () => void;
  onHrSetupAsked?: () => void;
  // When set (e.g. opened from a plan session), auto-open the route finder with
  // this distance pre-filled.
  initialFindKm?: number;
  // The plan session the tracker was opened from — it seeds "Today's run"
  // (docs/guided-workouts.md).
  session?: PlanSession | null;
  // For the finish screen's share card only.
  plan?: Plan | null;
  participations?: Participation[];
  // Read for the recorder's synced preferences (audio guidance, the last free
  // run's setup, the one-time tour) and the HR profile behind zone targets.
  settings?: Partial<SettingsState>;
  onSettingsPatch?: (patch: Partial<SettingsState>) => void;
  // "Find a route" is premium-only. UI affordance only — the route-suggest edge
  // function is the gate that matters. onRefreshPremium resolves with the fresh
  // entitlement so the tap can act on it immediately.
  isPremium?: boolean;
  // Premium affordances may show for this account (feature flag).
  premiumOpen?: boolean;
  onRefreshPremium?: () => Promise<string | null>;
  // The log before this run, for the finish celebration's comparisons.
  runs?: Run[];
};

// `pulseKey` (optional): when it changes, the value re-mounts (via `key`) and
// plays a subtle tick. Used only for the km stat, keyed on the whole-kilometre
// count, so it pulses once per km rather than on every ~1s GPS update.
function Stat({ label, value, pulseKey, sub, valueCls = "text-fg" }: { label: string; value: ReactNode; pulseKey?: number; sub?: ReactNode; valueCls?: string }) {
  return (
    <div className="bg-surface rounded-xl px-2 py-2.5 text-center">
      <p key={pulseKey} className={"text-2xl font-bold leading-tight tabular-nums " + valueCls + (pulseKey != null ? " animate-tick" : "")}>{value}</p>
      <p className="text-2xs text-fg-muted uppercase tracking-wide">{label}</p>
      {sub != null && <p className="text-2xs text-fg-faint tabular-nums">{sub}</p>}
    </div>
  );
}

type RecorderSheetId = "workout" | "audio" | "share";

export function LiveRunTracker({ onFinish, onClose, minimized = false, onMinimize, onRestore, showToast, hrMethod, hrOptOut, onConfigureHr, onDeclineHr, onHrSetupAsked, initialFindKm, session, settings = {}, onSettingsPatch, isPremium = false, premiumOpen = false, onRefreshPremium, runs = [], plan = null, participations = [] }: LiveRunTrackerProps) {
  // Same pre-start read as the indoor recorder, from the same helper
  // (src/hr/runHr.ts).
  const hr = recorderHrSetup(hrMethod, hrOptOut, settings.hrSetupAsked, runs.length === 0);
  const { t, i18n } = useTranslation();
  // Guided-workout step line for lock-screen surfaces. The guide hook needs tracker state, so the value
  // feeds BACK into useRunTracker as state, reconciled during render so the notification effect
  // always pushes the settled value.
  const [stepText, setStepText] = useState<string | null>(null);
  const rt = useRunTracker({ hrMethod: hr.method, stepText });
  const { state, points, stats, error, pending, location } = rt;
  const [busy, setBusy] = useState(false);
  // ── Today's run + audio guidance (docs/guided-workouts.md) ───────────────
  // The plan session seeds the workout; edits are this recording's only. A
  // free run starts from the last free run's setup (synced).
  const planSpec = useMemo(() => (session ? specFromSession(session) : null), [session]);
  const [spec, setSpec] = useState<WorkoutSpec>(() => planSpec ?? readSpec(settings.freeWorkout));
  const prefs = useMemo(() => readAudioPrefs(settings.audioGuide), [settings.audioGuide]);
  const [audioOn, setAudioOn] = useState(() => (planSpec ? specWantsAudio(planSpec) : prefs.freeOn));
  const [sheet, setSheet] = useState<RecorderSheetId | null>(null);
  const specEdited = !!planSpec && JSON.stringify(spec) !== JSON.stringify(planSpec);
  const hrTarget = zoneBpm(spec.hrZone, settings);
  const hrLo = hrTarget?.lo, hrHi = hrTarget?.hi;
  const specOpen = isOpenSpec(spec);
  const preview = useMemo(
    () => compileSpec(spec, { band: prefs.band, hr: hrLo != null && hrHi != null ? { lo: hrLo, hi: hrHi } : null }),
    [spec, prefs.band, hrLo, hrHi]);
  // The schedule is fixed once the run starts: a synced prefs or HR-profile
  // change landing mid-run must not restart it at step one.
  const [runSchedule, setRunSchedule] = useState<typeof preview | null>(null);
  if (state === "idle" ? runSchedule !== null : runSchedule === null) setRunSchedule(state === "idle" ? null : preview);
  // An open run with audio off has nothing to guide: no panel, no engine.
  const workout = specOpen && !audioOn ? null : runSchedule ?? preview;
  const guide = useGuidedWorkout({ workout, audioOn, prefs, state, stats, kind: spec.type });
  const updateSpec = (next: WorkoutSpec) => {
    setSpec(next);
    // Picking a structured run turns guidance on, as a plan tempo/intervals would.
    if (next.type !== spec.type && specWantsAudio(next) && !audioOn) setAudioOn(true);
    if (!planSpec) onSettingsPatch?.({ freeWorkout: next });
  };
  const updatePrefs = (next: AudioPrefs) => onSettingsPatch?.({ audioGuide: next });
  const toggleAudio = (from: "sheet" | "run") => {
    const on = !audioOn;
    setAudioOn(on);
    track("audio_guide_toggled", { on, from });
    if (on) primeCues();
    if (!planSpec) updatePrefs({ ...prefs, freeOn: on });
  };
  // First tempo/intervals session ever: a two-step tour of the workout and
  // audio rows. Spent the moment it shows, like every full-screen pointer.
  const [tourStep, setTourStep] = useState<number | null>(() =>
    planSpec && (planSpec.type === "tempo" || planSpec.type === "intervals")
      && settings.guidanceTourSeen !== true && !pending ? 0 : null);
  const tourSpentRef = useRef(false);
  useEffect(() => {
    if (tourStep == null || tourSpentRef.current) return;
    tourSpentRef.current = true;
    onSettingsPatch?.({ guidanceTourSeen: true });
  }, [tourStep, onSettingsPatch]);
  const endTour = (how: "acted" | "dismissed") => {
    if (tourStep != null) track("hint_resolved", { hint: "guidance_tour", how });
    setTourStep(null);
  };
  const workoutCardRef = useRef<HTMLButtonElement>(null);
  const audioRowRef = useRef<HTMLDivElement>(null);
  const liveStepText =
    guide.display && (state === "tracking" || state === "paused") ? guide.display.stepText : null;
  if (liveStepText !== stepText) setStepText(liveStepText);
  // Live map: `following` mirrors RouteMap's nav-follow (false once the user pans,
  // which surfaces the recenter button); bumping `recenterSignal` snaps back to
  // the current position at the default zoom and re-arms follow.
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [following, setFollowing] = useState(true);
  // Full-screen map: RouteMap lifts itself over the viewport, so the recenter
  // button has to leave the (unchanged) map slot and float over the screen too.
  const [mapExpanded, setMapExpanded] = useState(false);
  // "Find a route" loop finder (needs the map capability AND premium). The
  // chosen loop becomes a sky dashed guide line under the recorded track —
  // purely visual, the runner follows it by eye. Ephemeral: never saved, gone
  // on close.
  const routeFinderReady = routeSuggestEnabled && isPremium;
  // A free runner reaches the finder only where the premium tier may show at all; the server alone
  // decides whether they get the monthly taste (ROUTE_FREE_TASTE) and answers PREMIUM_REQUIRED otherwise.
  const freeFinderReachable = routeSuggestEnabled && !isPremium && premiumOpen;
  // Outside the premium cohort a free user has no entry point to tap and can't be sent here
  // from a plan session either, so both of these stay false for them.
  const [showFinder, setShowFinder] = useState((routeFinderReady || freeFinderReachable) && !!initialFindKm);
  // Which premium feature slug the teaser is standing in for (null = closed);
  // more than one entry point on this screen now routes here.
  const [premiumTeaser, setPremiumTeaser] = useState<string | null>(null);
  const [plannedRoute, setPlannedRoute] = useState<SuggestedRoute | null>(null);
  // Re-read the entitlement on tap and DECIDE ON THAT READ: the sign-in fetch runs once and may have
  // failed offline or predated a grant, so a premium user can look free here (and a lapsed grant gets
  // the teaser rather than a dead button).
  const [checkingPremium, setCheckingPremium] = useState(false);
  const openFinderOrTeaser = async () => {
    if (routeFinderReady) { setShowFinder(true); return; }
    if (checkingPremium) return;
    setCheckingPremium(true);
    const until = await onRefreshPremium?.();
    setCheckingPremium(false);
    if (routeSuggestEnabled && (isPremiumActive(until) || freeFinderReachable)) setShowFinder(true);
    else setPremiumTeaser("routeFinder");
  };
  // ── Live sharing ──────────────────────────────────────────────────────────
  // ONE switch (docs/live-sharing.md): on means readable at the standing share link and by the runner's
  // own sessions. Free, no premium gate. Per-device (LIVE_SHARE_KEY): another device must not decide it.
  const [shareLive, setShareLive] = useState(liveShareArmed);
  // What actually governs publishing and the on-air indicator.
  // Set the moment the broadcast is torn down, so a re-render after the row has
  // been deleted can't resurrect it with one last "ended" write.
  const shareEndedRef = useRef(false);
  const sweptRef = useRef(false);
  const publishTokenRef = useRef<string | null>(pending ? readPublishToken() : null);
  const uploaderArmedRef = useRef(false);
  // The broadcast's start instant while this run published publicly: the cheers ledger key. Reset only by
  // startTracking, so Save's endShare and takeOffAir can't lose it (docs/cheers.md).
  const cheerKeyRef = useRef<string | null>(null);
  const cheersRef = useRef<number | null>(null);
  const [cheers, setCheers] = useState<number | null>(null);
  const readCheers = useCallback(async () => {
    const key = cheerKeyRef.current;
    if (!key) return;
    const n = await fetchRunCheers(key);
    if (n == null || cheerKeyRef.current !== key) return;
    cheersRef.current = n;
    setCheers(n);
  }, []);
  const disarmLiveUpload = useCallback(() => {
    if (!uploaderArmedRef.current) return;
    uploaderArmedRef.current = false;
    disableLiveUpload();
  }, []);
  // Turning the switch off MID-RUN has to take the run off the air every time,
  // including on an off → on → off sequence: this is now the only control that
  // hides a run, so leaning on the once-per-mount leftover sweep below would
  // silently leave the second one published until save.
  const takeOffAir = useCallback(() => {
    // Claim the sweep before yielding: endLiveRun awaits the write on the wire
    // before reading the publish token, and the leftover-sweep effect below
    // spends that token the moment `shareLive` flips — which would leave the
    // teardown deleting by user_id alone, unscoped from another device's row.
    sweptRef.current = true;
    disarmLiveUpload();
    void endLiveRun();
  }, [disarmLiveUpload]);
  // Back on: a new broadcast, so a fresh write capability (the old one was
  // spent by the teardown) and a publisher that re-opens the row on the next
  // fix rather than updating one that no longer exists.
  const markShareUsed = useCallback(() => {
    if (settings.liveShareUsed !== true) onSettingsPatch?.({ liveShareUsed: true });
  }, [settings.liveShareUsed, onSettingsPatch]);
  const putOnAir = useCallback(() => {
    markShareUsed();
    shareEndedRef.current = false;
    resetLivePublisher();
    const token = mintPublishToken();
    storePublishToken(token);
    publishTokenRef.current = token;
  }, [markShareUsed]);
  const armShare = (on: boolean) => {
    setShareLive(on);
    setLiveShareArmed(on, "recorder");
    // Idle: nothing is on the air yet, and startTracking mints the token.
    if (state === "idle") return;
    if (on) putOnAir(); else takeOffAir();
  };
  const [shareFlow, setShareFlow] = useState(0);
  const toggleShareLive = () => {
    const on = !shareLive;
    armShare(on);
    if (shouldOpenShareFlow(on, { hasLink: !!link.token, linkSent: settings.liveLinkSent })) { setSheet("share"); setShareFlow(n => n + 1); }
  };
  const endShare = () => {
    if (shareEndedRef.current) return;
    shareEndedRef.current = true;
    // Disarm the native uploader FIRST and directly (never via the notification
    // queue): endLiveRun is about to delete the row, and a native batch landing
    // after that is a no-op server-side, but there is no reason to send it.
    disarmLiveUpload();
    void endLiveRun();
  };
  // ── Native screen-off uploads (Android) ─────────────────────────────────
  // One writer at a time: native uploads only while the WebView is hidden, disarmed when JS returns. The publish token is minted per run, adopted from storage only with a recoverable run.
  // ── The standing share link (docs/live-sharing.md) ───────────────────────
  const link = useShareLink(showToast, "recorder");
  const [publicUnavailable, setPublicUnavailable] = useState(false);

  // Throwing away a recovered run takes it off the air with it. The boot sweep
  // deliberately spared the row while the buffer existed — this is the moment
  // that decision is resolved, and nothing else will resolve it.
  const discardRecovered = () => {
    track("live_run_recovery_discarded", {});
    sweptRef.current = true;
    void sweepOwnLiveRun();
    rt.discardPrevious();
  };
  const resumeRecovered = () => {
    track("live_run_recovery_resumed", {});
    rt.resumePrevious();
  };
  const [celebration, setCelebration] = useState<{ c: Celebration; run: Run; points: TrackPointOrGap[] } | null>(null);
  // Set once shown, so the post-save best-effort sheet doesn't repeat it.
  const celebratedRef = useRef(false);
  // Pairs with live_run_started as a start→finish funnel; km/duration only
  // (never location or free text — see docs/telemetry.md).
  const finishRun = () => {
    track("live_run_stopped", { km: +stats.km.toFixed(2), durationSec: stats.movingSec });
    const { startedAt } = rt.runWindow();
    const stoppedAt = Date.now();
    rt.stop();
    // Measured exactly as handleSave will, so its best efforts are the ones saved.
    const cut = trimIdleEnds(stats.movingSec, points, startedAt, stoppedAt);
    const simplified = simplify(cut.points, ROUTE_SIMPLIFY_M);
    const firstAt = points.find(Boolean)?.[2] || startedAt || stoppedAt;
    const run: Run = {
      date: ymd(new Date(firstAt)), type: "EASY", km: +distanceKm(cut.points).toFixed(2),
      durationSec: cut.durationSec,
      elevation: stats.elevation, source: "gps", bestEfforts: bestEffortsFromTrack(simplified),
    };
    const moving = tracePausesRemoved(simplified, rt.pauses());
    const c = celebrate({ run, runs, points: moving, session, at: new Date(startedAt || firstAt) });
    if (!c) return;
    celebratedRef.current = true;
    setCelebration({ c, run, points: moving });
  };

  // One-time Android nudge: with battery optimization active the OS can kill the
  // app mid-run — the #1 cause of a lost recording. Shown as an idle-screen card
  // (never a Start gate); either button dismisses it for good.
  const [showBatteryNudge, setShowBatteryNudge] = useState(false);
  useEffect(() => {
    let cancelled = false;
    shouldNudgeBatteryOptimization().then(show => { if (!cancelled && show) setShowBatteryNudge(true); });
    return () => { cancelled = true; };
  }, []);
  const dismissBatteryNudge = (openSettings: boolean) => {
    markBatteryNudgeDismissed();
    setShowBatteryNudge(false);
    if (openSettings) openBatteryOptimizationSettings();
  };
  const reducedMotion = usePrefersReducedMotion();
  // A 3-2-1-Go overlay before a fresh start (never Resume), AFTER guardedStart's gates. The analytics
  // event fires when tracking actually begins, never on the tap or Resume, so it counts genuine
  // starts only. No properties (consent-gated in track()).
  const startTracking = () => {
    track("live_run_started", {});
    // Unlock cue audio while we're still in a user gesture (autoplay policy /
    // the iOS audio session). No-op when nothing will ever cue.
    if (audioOn) primeCues();
    // Fresh broadcast state so this run stamps its own started_at rather than
    // inheriting a previous one, and re-arms after an earlier run was ended.
    resetLivePublisher();
    shareEndedRef.current = false;
    cheerKeyRef.current = null;
    cheersRef.current = null;
    setCheers(null);
    // A fresh run mints its own write capability — NEVER inherited from a
    // previous run in the same mount, or a retained native batch could append
    // the last run's positions to this one's broadcast.
    const publishToken = mintPublishToken();
    storePublishToken(publishToken);
    publishTokenRef.current = publishToken;
    if (shareLive) markShareUsed();
    rt.start();
  };
  const countdown = useCountdown(startTracking);
  // rt.prepare: the countdown can end behind a locked screen, where Android refuses the service.
  const startWithCountdown = () => {
    if (reducedMotion) { startTracking(); return; }
    rt.prepare();
    countdown.start(3);
  };
  const cancelCountdown = () => { countdown.cancel(); rt.cancelPrepare(); };
  // Null off web/"off"/unknown; a post-run source (Health Connect) is fetched in
  // handleSave instead of streaming, so it gets no live tile.
  const hrSrc = getHrSource(hr.method);
  const liveHr = !!hrSrc?.live;
  // A strap that dies leaves its last bpm on screen, and hrAvg stays non-null
  // for the rest of the run, so the status line would read "avg · max" forever
  // and never surface hrStatus again. Read at render time: accepted fixes and
  // the 1s clock tick both re-render, so it refreshes without its own timer.
  const hrStale = liveHr && isHrStale(stats.hrAt);
  // Same ladder as the indoor recorder's, from the same helper.
  const hrLine = liveHrStatusLine({ stale: hrStale, status: rt.hrStatus, hrAvg: stats.hrAvg, hrMax: stats.hrMax, hr: stats.hr });
  // The HR prompt Start raised, held so answering it (which clears hr.nudge) can't swap the sheet. Never blocks Start.
  const [hrNudge, setHrNudge] = useState<HrNudgeChoice | null>(null);
  // On native, surface the disclosure the moment the tracker opens (not only on
  // Start), so consent is the first thing shown. The flag is set only once the OS
  // grant succeeds (acceptDisclosure), so a denial naturally re-shows the disclosure
  // next time — no need to watch the error text. guardedStart gates Start/Resume too.
  const [showDisclosure, setShowDisclosure] = useState(() => isNative && !isBgLocationDisclosed());
  const pendingStartRef = useRef<(() => void) | null>(null); // deferred Start/Resume action, run once consented/nudged
  const pendingHrCheckRef = useRef(false); // whether that deferred action should also offer the HR nudge
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const live = state === "tracking" || state === "paused";
  // Android refused the location service, so screen-off GPS isn't recording (docs/live-tracking.md).
  const gpsService = useSyncExternalStore(subscribeGpsServiceState, getGpsServiceState, getGpsServiceState);
  const pendingPoints = (pending?.points || []).filter(Boolean).length;

  // Once stopped, the run that saves: standing at the start/finish trimmed off.
  const trim = useMemo(() => {
    if (state !== "stopped") return null;
    const { startedAt, stoppedAt } = rt.runWindow();
    const cut = trimIdleEnds(stats.movingSec, points, startedAt, stoppedAt);
    return { ...cut, km: cut.points === points ? stats.km : distanceKm(cut.points) };
  }, [state, stats.movingSec, stats.km, points, rt]);
  const runSec = trim?.durationSec ?? stats.movingSec;
  const runKm = trim?.km ?? stats.km;
  const avgPace = trim && runKm > 0 ? runSec / runKm : stats.avgPace;

  // Returning from a locked screen / app background snaps the live map back to the
  // current position at the default zoom (the requested reset). visibilitychange
  // fires in the native WebView on screen lock/unlock and app foreground, and on
  // web when the tab is refocused.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && (state === "tracking" || state === "paused")) {
        setRecenterSignal(n => n + 1);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [state]);
  const [prevMinimized, setPrevMinimized] = useState(minimized);
  if (minimized !== prevMinimized) {
    setPrevMinimized(minimized);
    if (!minimized && live) setRecenterSignal(n => n + 1);
  }
  // Offer the HR nudge in place of `fn`, deferring it the same way the
  // disclosure does. Returns whether the nudge took over (caller must not also
  // call fn in that case).
  const maybeShowHrNudge = (fn: () => void) => {
    if (hr.nudge) {
      pendingStartRef.current = fn;
      setHrNudge(hr.nudge);
      return true;
    }
    return false;
  };
  // Run `fn` (starts a background watch on native) but gate the FIRST one behind the prominent
  // disclosure (Play requirement) and, for a genuine start (checkHr), the HR setup nudge, never on
  // Resume. Covers idle Start and paused/recovery Resume, so background-location is never requested
  // without a prior disclosure. No-op on web / once disclosed.
  const guardedStart = async (fn: () => void, checkHr = false) => {
    if (isNative && !isBgLocationDisclosed()) {
      pendingStartRef.current = fn;
      pendingHrCheckRef.current = checkHr;
      setShowDisclosure(true);
      return;
    }
    // Native: confirm permission AND Location Services BEFORE entering the recording state, so a run never
    // starts with a running clock and a blank map. On denial requestPermissions sets an actionable error
    // and returns false: abort rather than start a location-less run. Guards every Start/Resume after
    // the first-ever run (which requests permission in acceptDisclosure).
    if (isNative) {
      const granted = await rt.requestPermissions();
      if (!mountedRef.current) return;
      if (!granted) return;
    }
    // Ask once (Android 13+) for notification permission so the recording
    // foreground-service notification is visible — before the watch/service
    // starts. Never blocks: no-op after the first ask or off-Android.
    await requestRunNotificationsOnce();
    if (!mountedRef.current) return;
    if (checkHr && maybeShowHrNudge(fn)) return;
    fn();
  };
  const acceptDisclosure = async () => {
    setShowDisclosure(false);
    const run = pendingStartRef.current;
    const checkHr = pendingHrCheckRef.current;
    pendingStartRef.current = null;
    pendingHrCheckRef.current = false;
    // Ask the OS for location right after consent (native) so the prompt is part of
    // the disclosure flow, not deferred to Start. Mark disclosed only on success, so
    // a denial leaves it unset and the disclosure re-explains next time; the upfront
    // grant also means a later Start won't prompt again.
    const granted = isNative ? await rt.requestPermissions() : true;
    if (!granted || !mountedRef.current) return;
    markBgLocationDisclosed();
    // Same one-time notification ask as guardedStart, here on the first-ever run
    // (which goes through the disclosure), before the run's foreground service starts.
    await requestRunNotificationsOnce();
    if (!mountedRef.current) return;
    if (checkHr && run && maybeShowHrNudge(run)) return;
    run?.();
  };
  const cancelDisclosure = () => {
    setShowDisclosure(false);
    pendingStartRef.current = null;
    pendingHrCheckRef.current = false;
  };
  // "Not now"/"Don't record" both let the deferred Start/Resume proceed (the
  // nudge never blocks Start); "Set up" hands off to Settings instead.
  const dismissHrNudge = (run: boolean) => {
    if (hrNudge?.id === "setup") onHrSetupAsked?.();
    setHrNudge(null);
    const fn = pendingStartRef.current;
    pendingStartRef.current = null;
    if (run) fn?.();
  };

  // Mirror of the lock-screen notification effect in useRunTracker, and driven by
  // One switch, so "publishing" and "public" are the same decision — except
  // while the column is missing, where the broadcast still reaches the runner's
  // own sessions and nothing reaches the link.
  const sharePublic = shareLive && !publicUnavailable;
  // the same renders: an accepted GPS fix changes `points`, which re-runs this. Never a timer (throttled
  // in the background, when a run is recorded screen-off). canPublishNow is checked BEFORE simplify()
  // so ~1/s clock ticks don't re-simplify a long trace.
  useEffect(() => {
    if (!shareLive || shareEndedRef.current) return;
    const status = state === "tracking" ? "live" : state === "paused" ? "paused" : state === "stopped" ? "ended" : null;
    if (!status) return;
    if (!canPublishNow(status, sharePublic)) return;
    const runStart = rt.runWindow().startedAt;
    if (sharePublic && runStart) cheerKeyRef.current = new Date(runStart).toISOString();
    void publishLiveRun({
      status,
      points: simplify(points, 5),
      stats: { km: +runKm.toFixed(2), durationSec: runSec, elevation: stats.elevation,
        avgPace: Math.round(avgPace), curPace: Math.round(stats.curPace) },
      startedAt: rt.runWindow().startedAt,
      sharePublic,
      publishToken: publishTokenRef.current,
      // The column isn't there yet (a deploy ahead of its migration): nothing
      // will reach the link for the rest of this run, so stop offering one
      // rather than leave a link row over a page that never fills in.
      onSharePublicUnavailable: () => {
        setPublicUnavailable(true);
        showToast?.(t("liveShare.link.unavailable"), "err");
      },
      // Astronomically unlikely, but a distinct branch: the publisher re-minted
      // after a collision, and a hidden-armed uploader must follow the new key.
      onPublishTokenChanged: (token) => {
        publishTokenRef.current = token;
        if (uploaderArmedRef.current) enableLiveUpload(token);
      },
    });
    // `stats` is in the deps because the moving clock (and HR) can advance
    // without `points` changing — e.g. a paused runner resuming.
  }, [shareLive, state, points, stats, runSec, runKm, avgPace, rt, sharePublic, showToast, t]);

  // Cheers arrive after Stop (the watcher's page lags 30 to 55 s), so read now, +20 s and +45 s while the
  // stopped screen is up; a backgrounded app reads when timers resume, and Save reads once more.
  useEffect(() => {
    if (state !== "stopped") return;
    void readCheers();
    const ids = [20_000, 45_000].map(ms => setTimeout(() => { void readCheers(); }, ms));
    return () => { ids.forEach(clearTimeout); };
  }, [state, readCheers]);

  // Single-writer handoff: arm the native uploader when the page goes hidden mid-broadcast (fires before
  // Android freezes the WebView), disarm when visible. Pause/stop/toggle-off disarm via deps (a paused
  // run must not keep appending). Never armed without a token: a pre-token recovered run degrades to v2.
  useEffect(() => {
    const sync = () => {
      const shouldArm = document.visibilityState === "hidden" &&
        shareLive && state === "tracking" && !shareEndedRef.current && !!publishTokenRef.current;
      if (shouldArm && !uploaderArmedRef.current) {
        uploaderArmedRef.current = true;
        enableLiveUpload(publishTokenRef.current as string);
      } else if (!shouldArm) {
        disarmLiveUpload();
      }
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      // Unmount (header go-Home, dismissAll): JS is demonstrably running, so
      // the frozen-WebView writer has no business staying armed.
      disarmLiveUpload();
    };
  }, [shareLive, state, disarmLiveUpload]);

  // Recording with sharing OFF ends any broadcast this device left behind — a
  // killed app, then a resume. The boot sweep skipped it (the recovery buffer was
  // still there) and nothing will publish over it, so this is its last chance to
  // come down before the 6h window expires.
  useEffect(() => {
    if (shareLive || sweptRef.current || state !== "tracking") return;
    sweptRef.current = true;
    void sweepOwnLiveRun();
  }, [shareLive, state]);

  // In-DOM confirm, never window.confirm (see CLAUDE.md): the Android back
  // gesture routes here, and a native dialog raised as the activity backgrounds
  // never answers, freezing the recorder with it.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmRecovered, setConfirmRecovered] = useState(false);
  const discardRun = () => {
    setConfirmDiscard(false);
    // Discarding takes the run off the air too — the trace is being thrown away,
    // so leaving a row behind would show a watcher a run that no longer exists.
    if (live || state === "stopped") endShare();
    // Only tear down (which clears the crash-recovery buffer) for an in-progress
    // or just-finished run. Backing out while idle must NOT wipe an unresumed
    // recovery buffer — it should still be offered next time the tracker opens.
    if (live || state === "stopped") rt.reset();
    onClose();
  };
  const handleClose = () => {
    // Any started recording, not just one with accepted fixes: a run under
    // cover can log 90s on the clock with stats.n still 0, and that is exactly
    // when a stray X or back gesture used to throw it away without asking.
    if (live || state === "stopped") { setConfirmDiscard(true); return; }
    discardRun();
  };

  const handleSave = async () => {
    setBusy(true);
    // Read alongside the HR resolve (the read caps itself at 3 s), before endShare tears the live row down.
    const cheerRead = readCheers();
    // Off the air first, and deliberately not awaited: the run is over either
    // way, and a failed delete must never stand between the runner and a saved
    // run (the boot sweep clears an orphan row).
    endShare();
    const simplified = simplify(trim?.points ?? points, ROUTE_SIMPLIFY_M);
    const km = +runKm.toFixed(2);
    // Heart rate via the shared resolver (src/hr/runHr.ts), same as the indoor recorder: live stream folded
    // with the native journal, coverage-guarded; a post-run store is queried over the tracker's window
    // (point timestamps if startedAt is missing). Resolved BEFORE the route upload so samples ride the sidecar.
    const { startedAt, stoppedAt } = rt.runWindow();
    let endMs = stoppedAt || Date.now();
    if (!stoppedAt) for (let i = points.length - 1; i >= 0; i--) { const p = points[i]; if (p) { endMs = p[2]; break; } }
    const [resolved] = await Promise.all([resolveRunHr({
      hrSrc, liveSamples: rt.hrSamples, durationSec: stats.movingSec,
      startMs: startedAt || points.find(Boolean)?.[2] || Date.now(), endMs,
    }), cheerRead]);
    const hrSamples = resolved.samples;
    const pauses = rt.pauses();
    const statObj = { km, durationSec: runSec, elevation: stats.elevation, avgPace: Math.round(avgPace),
      ...(hrSamples.length ? { hrSamples } : {}), ...(pauses.length ? { pauses } : {}) };
    const date = ymd(new Date(points.find(Boolean)?.[2] || startedAt || Date.now()));
    let routeId = null, routeTmp = null;
    try {
      routeId = await saveRoute({ points: simplified, stats: statObj });
    } catch {
      // Offline / save failed — queue the trace so it isn't lost; it relinks on
      // the next load (see flushPendingRoutes in RunningCoach). Don't fail
      // silently: the route is viewable locally but won't be in the cloud yet.
      routeTmp = "rt" + Date.now();
      queuePendingRoute({ tmpId: routeTmp, points: simplified, stats: statObj });
      showToast?.(t("tracker.routeUploadFailed"), "err");
    }
    // After the upload, so the single-slot toast doesn't drop this one. A dropped link leaves a fragment's
    // mean that would feed the coach, zones and predictions; samples still store and run detail recomputes
    // coverage to say why there is no average.
    if (resolved.partialCoverage != null)
      showToast?.(t("tracker.hr.partial", { pct: Math.round(resolved.partialCoverage * 100) }), "err");
    // Fastest 1K/5K/10K/half/marathon inside the trace, measured once here off
    // the SAME simplified points that get stored, so the run detail view and any
    // later comparison read identical numbers. Cheap (a two-pointer sweep) and
    // local — the post-run PB check never refetches a trace or calls the server.
    const bestEfforts = bestEffortsFromTrack(simplified);
    // Stamp the run's real start instant so a later watch import of the same run
    // (Health Connect) can dedupe by time overlap instead of double-logging it.
    const startedAtMs = startedAt || points.find(Boolean)?.[2] || null;
    rt.finalize();
    setBusy(false);
    onFinish({
      date, type: "EASY", km,
      durationSec: runSec,
      elevation: stats.elevation || undefined,
      source: "gps",
      // Always stamped, even when empty ("measured, covers no standard
      // distance") — that's what keeps the one-time backfill off this run.
      bestEfforts,
      ...(startedAtMs ? { startedAt: new Date(startedAtMs).toISOString() } : {}),
      ...(routeId ? { routeId } : {}),
      ...(routeTmp ? { routeTmp, routePending: true } : {}),
      ...runHrFields(resolved),
      ...(celebratedRef.current ? { celebrated: true } : {}),
      ...(cheerKeyRef.current ? { liveStartedAt: cheerKeyRef.current } : {}),
      ...(cheersRef.current != null ? { cheers: cheersRef.current } : {}),
      previewTrack: simplified,
    });
  };

  // Back/Escape dismissal, innermost first: countdown, discard confirm, then the tracker, which MINIMIZES
  // a started recording (leaving must never cost the run) else closes via handleClose. Each registers only
  // while shown. The HR nudge and bg-location disclosure self-register.
  const canMinimize = !!onMinimize && (live || state === "stopped");
  useDismissable(!minimized, () => (canMinimize ? onMinimize?.() : handleClose()));
  useDismissable(confirmDiscard, () => setConfirmDiscard(false));
  useDismissable(countdown.count !== null, cancelCountdown);

  // Rendered both before and during a run: a runner who forgot to send the
  // link shouldn't have to stop to fix that.
  const notSent = showNotSentTag(shareLive, { hasLink: !!link.token, linkSent: settings.liveLinkSent });
  const shareLinkRow = <ShareLinkPanel link={link} active={sharePublic} publicUnavailable={publicUnavailable} showNotSent={notSent} flow={shareFlow} />;

  const hrFresh = liveHr && stats.hr != null && !hrStale;
  const gpsAcc = location?.acc;
  const routeRowShown = routeSuggestEnabled && (isPremium || premiumOpen);
  const freqLabel = prefs.freq === "km" ? "" : prefs.freq >= 120 ? `${prefs.freq / 60} min` : `${prefs.freq} s`;
  const perKm = prefs.freq === "km";
  const audioStatus = audioOn ? t(perKm ? "tracker.options.audioOnKm" : "tracker.options.audioOn", { every: freqLabel }) : t("tracker.options.off");
  const shareStatus = !shareLive ? t("tracker.options.off")
    : !link.token ? t("tracker.options.shareNoLink")
    : settings.liveLinkSent === false ? t("tracker.options.shareUnsent") : t("tracker.options.shareLive");
  const tourSteps = [
    { target: workoutCardRef, title: t("tracker.tour.workoutTitle"), body: <p>{t("tracker.tour.workoutBody")}</p> },
    { target: audioRowRef, title: t("tracker.tour.audioTitle"), body: (
      <ul className="list-disc pl-4 space-y-0.5">
        <li>{t(perKm ? "tracker.tour.audio1Km" : "tracker.tour.audio1", { every: freqLabel })}</li>
        <li>{t(spec.type === "intervals" ? "tracker.tour.audio2Reps" : "tracker.tour.audio2Steps")}</li>
        <li>{t("tracker.tour.audio3")}</li>
      </ul>
    ) },
  ];
  const showTour = tourStep != null && state === "idle" && !minimized && !sheet && !pending;
  const startBlocked = !!pending;
  const tourShownRef = useRef(false);
  useEffect(() => {
    if (!showTour || tourShownRef.current) return;
    tourShownRef.current = true;
    track("hint_shown", { hint: "guidance_tour" });
  }, [showTour]);

  return (
    <>
    {minimized && (
      <MinimizedRecorderBar state={state} onOpen={() => onRestore?.()}
        title={t(state === "stopped" ? "tracker.minimize.stopped" : state === "paused" ? "tracker.minimize.paused" : "tracker.minimize.tracking")}
        detail={`${runKm.toFixed(2)} km · ${fmt.dur(runSec) === "--" ? "0:00" : fmt.dur(runSec)}`} />
    )}
    <div className={"fixed inset-0 bg-page z-50 flex-col animate-slide-up " + (minimized ? "hidden" : "flex")}>
      <header className="flex items-center justify-between px-4 border-b border-line-subtle"
        style={{ height: "calc(44px + var(--safe-top))", paddingTop: "var(--safe-top)" }}>
        {/* Discarding a started run goes through Finish, whose stopped screen offers it. */}
        <RecorderExitBtn onClick={() => (canMinimize ? onMinimize?.() : handleClose())}
          label={canMinimize ? t("tracker.minimize.label") : t("common.close")} />
        <div className="flex items-center gap-1.5">
          {state === "tracking" ? (
            <span className="relative flex h-2.5 w-2.5" aria-hidden>
              <span className="absolute inline-flex h-full w-full rounded-full bg-danger-fg opacity-75 animate-ping" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-danger" />
            </span>
          ) : state === "paused" ? (
            <span className="h-2.5 w-2.5 rounded-full bg-warn-bright" aria-hidden />
          ) : (
            <MapPin size={15} className="text-accent-fg" />
          )}
          <span className="text-sm font-semibold">{state === "stopped" ? t("tracker.header.complete") : t("tracker.header.live")}</span>
        </div>
        <span className="w-8" aria-hidden />
      </header>

      <div className="flex-1 min-h-[96px] relative">
        <RouteMap points={points} follow={state === "tracking"} interactive
          recenterSignal={recenterSignal} onFollowingChange={setFollowing}
          guidePoints={plannedRoute?.points}
          expandable onExpandedChange={setMapExpanded}
          location={location} className="h-full w-full" style={{}} />
        {live && !following && (
          <button type="button" onClick={() => setRecenterSignal(n => n + 1)} aria-label={t("tracker.map.recenter")}
            className={(mapExpanded ? "fixed z-[1050]" : "absolute z-[1000]")
              + " right-3 flex items-center justify-center w-11 h-11 rounded-full bg-page/85 text-accent-fg border border-line shadow-lg active:scale-95 transition-transform"}
            style={{ bottom: mapExpanded ? "calc(0.75rem + var(--safe-bottom))" : "0.75rem" }}>
            <LocateFixed size={20} />
          </button>
        )}
      </div>

      {/* Top to bottom: warnings, "can I go?", today's run, the extras, then the
          controls pinned under the thumb (docs/guided-workouts.md). */}
      <div className="flex flex-col max-h-[74%] border-t border-line-subtle">
      <div className="min-h-0 overflow-y-auto px-4 pt-3 space-y-3">
        {error && <div className="bg-danger/15 text-danger-fg-soft text-sm rounded-xl px-3 py-2">{error}</div>}
        {live && gpsService && (
          <div role="status" className="bg-warn/15 text-warn-fg-pale text-sm rounded-xl px-3 py-2">
            {t(gpsService === "refused" ? "tracker.gps.refused" : "tracker.gps.recovered")}
          </div>
        )}

        {state === "idle" && pending && (
          <div className="bg-surface rounded-xl p-3 space-y-2 border border-line">
            <p className="text-sm text-fg-soft">{t("tracker.resume.title")}
              <span className="text-fg-muted"> {pendingPoints
                ? t("tracker.resume.pointsSaved", { count: pendingPoints })
                : t("tracker.resume.noGps")}</span></p>
            {(pending.startedAt || pending.savedAt) ? (
              <p className="text-xs text-fg-muted">
                {t("tracker.resume.from", { date: fmt.sht(ymd(new Date(pending.startedAt || pending.savedAt))) })}
              </p>
            ) : null}
            <div className="flex gap-2">
              <button onClick={resumeRecovered}
                className="flex-1 bg-accent hover:bg-accent-strong text-fg py-2 rounded-lg text-sm font-semibold">{t("tracker.resume.resume")}</button>
              <button onClick={() => setConfirmRecovered(true)}
                className="px-4 bg-raised hover:bg-raised-hover text-fg-soft py-2 rounded-lg text-sm font-semibold">{t("tracker.resume.discard")}</button>
            </div>
          </div>
        )}

        {state === "idle" && showBatteryNudge && (
          <div className="bg-surface rounded-xl p-3 space-y-2 border border-warn/30">
            <div className="flex items-center gap-2">
              <BatteryCharging size={16} className="text-warn-bright shrink-0" />
              <p className="text-sm font-semibold text-fg-soft">{t("tracker.batteryNudge.title")}</p>
            </div>
            <p className="text-xs text-fg-muted leading-snug">{t("tracker.batteryNudge.body")}</p>
            <div className="flex gap-2">
              <button onClick={() => dismissBatteryNudge(true)}
                className="flex-1 bg-warn/20 hover:bg-warn/30 border border-warn/40 text-amber-100 py-2 rounded-lg text-sm font-semibold">{t("tracker.batteryNudge.open")}</button>
              <button onClick={() => dismissBatteryNudge(false)}
                className="px-4 bg-raised hover:bg-raised-hover text-fg-soft py-2 rounded-lg text-sm font-semibold">{t("tracker.batteryNudge.dismiss")}</button>
            </div>
          </div>
        )}

        {state === "idle" && (
          <>
            {/* Can I go? GPS and heart-rate readiness, one chip each. */}
            <div className="flex flex-wrap gap-1.5">
              <span className={"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs "
                + (gpsAcc == null ? "border-line text-fg-muted"
                  : gpsAcc <= 15 ? "border-ok/40 text-ok-fg"
                  : gpsAcc <= 30 ? "border-warn/40 text-warn-fg" : "border-danger/40 text-danger-fg-soft")}>
                <MapPin size={12} />
                {gpsAcc == null ? t("tracker.ready.gpsSearching")
                  : t(gpsAcc <= 15 ? "tracker.ready.gpsGood" : "tracker.ready.gpsWait", { acc: Math.round(gpsAcc) })}
              </span>
              {liveHr && (
                <span className={"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs "
                  + (hrFresh ? "border-ok/40 text-ok-fg" : "border-line text-fg-muted")}>
                  <HeartPulse size={12} />
                  {hrFresh ? t("tracker.ready.hrLive", { bpm: stats.hr }) : t(hrLine.key, hrLine.params ?? {})}
                </span>
              )}
              {hrSrc && !hrSrc.live && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-fg-subtle">
                  <HeartPulse size={12} className="text-danger-fg" />
                  {t("tracker.ready.hrAfter", { store: hrSrc.id === "healthkit" ? "Apple Health" : "Health Connect" })}
                </span>
              )}
              {isNative && !hrSrc && (
                <button onClick={() => onConfigureHr?.()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-line-strong px-2.5 py-1 text-xs text-accent-fg-soft">
                  <HeartPulse size={12} />{t("tracker.hr.offChipCta")}
                </button>
              )}
            </div>

            <p className="text-2xs font-semibold uppercase tracking-wide text-fg-faint">{t("tracker.setup.todaysRun")}</p>
            <WorkoutCard ref={workoutCardRef} spec={spec} workout={preview} hr={hrTarget}
              planType={planSpec && spec.type === planSpec.type ? String(session?.type || "") : null}
              edited={specEdited} onEdit={() => { setSheet("workout"); if (tourStep === 0) setTourStep(1); }}
              className={showTour && tourStep === 0 ? SPOTLIGHT_CLS : ""} />

            <div className="rounded-xl border border-line bg-surface divide-y divide-line/70">
              <RecorderOptionRow ref={audioRowRef} onOpen={() => { setSheet("audio"); endTour("acted"); }}
                className={"rounded-t-xl " + (showTour && tourStep === 1 ? SPOTLIGHT_CLS : "")}
                icon={audioOn ? <Volume2 size={16} className="text-accent-fg" /> : <VolumeX size={16} className="text-fg-muted" />}
                title={t("tracker.audio.title")} badge={<BetaBadge label={t("app.beta")} />} status={audioStatus} tone={audioOn ? "on" : "off"} />
              <RecorderOptionRow onOpen={() => setSheet("share")}
                className={routeRowShown ? "" : "rounded-b-xl"}
                icon={<Radio size={16} className={shareLive ? "text-ok-fg" : "text-fg-muted"} />}
                title={t("tracker.options.share")} status={shareStatus} tone={shareLive ? "live" : "off"}
                badge={notSent ? <NotSentTag /> : undefined}
                trailing={<span onClick={e => e.stopPropagation()} className="flex shrink-0">
                  <ToggleSwitch on={shareLive} onToggle={toggleShareLive} label={t("liveShare.toggle.label")} />
                </span>} />
              {routeRowShown && (
                <RecorderOptionRow onOpen={() => { void openFinderOrTeaser(); }} className="rounded-b-xl"
                  icon={isPremium ? <Search size={16} className="text-info-fg" />
                    : checkingPremium ? <Loader size={16} className="animate-spin text-fg-subtle" />
                    : <Lock size={16} className="text-fg-subtle" />}
                  title={t("routeFinder.button")} tone={plannedRoute ? "info" : "off"}
                  status={plannedRoute ? t("routeFinder.card.distance", { km: plannedRoute.km.toFixed(1) }) : t("tracker.options.routeHint")}
                  trailing={plannedRoute ? (
                    <button onClick={e => { e.stopPropagation(); setPlannedRoute(null); }} aria-label={t("tracker.options.clearRoute")}
                      className="p-1 text-fg-muted hover:text-fg"><X size={15} /></button>
                  ) : !isPremium ? (
                    <span className="text-2xs font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 bg-accent/20 border border-accent/40 text-accent-fg-pale">
                      {t("premium.badge")}
                    </span>
                  ) : undefined} />
              )}
            </div>
          </>
        )}

        {guide.display && state !== "idle" && state !== "stopped" && !specOpen && (
          <GuidedWorkoutPanel display={guide.display} live={state === "tracking"} hr={hrTarget} />
        )}

        {state !== "idle" && (
          <>
            <div className="grid grid-cols-4 gap-2">
              <Stat label={t("tracker.stats.km")} value={runKm.toFixed(2)} pulseKey={live ? Math.floor(stats.km) : undefined} />
              <Stat label={t("tracker.stats.time")} value={fmt.dur(runSec) === "--" ? "0:00" : fmt.dur(runSec)} />
              <Stat label={t(state === "tracking" ? "tracker.stats.pace" : "tracker.stats.avgPace")} value={fmt.pace(state === "tracking" ? stats.curPace : avgPace)}
                sub={liveHr ? `↑ ${stats.elevation} m` : undefined} />
              {liveHr ? (
                <Stat label={t("tracker.stats.heart")} value={hrStale || stats.hr == null ? "--" : stats.hr}
                  valueCls={hrStale ? "text-fg-faint" : guide.display?.hrHigh ? "text-danger-fg-soft" : "text-fg"} />
              ) : (
                <Stat label={t("tracker.stats.elev")} value={stats.elevation + "m"} />
              )}
            </div>
            {liveHr && (
              <p className="flex items-center justify-center gap-2 text-2xs text-fg-faint">
                <BetaBadge />{t(hrLine.key, hrLine.params ?? {})}
              </p>
            )}
            {trim && trim.trimmedSec >= 60 && (
              <p className="text-xs text-fg-muted text-center">
                {t("tracker.idleTrimmed", { dur: fmt.mins(Math.round(trim.trimmedSec / 60)) })}
              </p>
            )}
          </>
        )}

        {live && (
          <div className="flex gap-2">
            <button onClick={() => toggleAudio("run")} aria-pressed={audioOn}
              className={"flex-1 flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold "
                + (audioOn ? "border-accent/40 text-accent-fg-soft bg-accent/10" : "border-line text-fg-muted bg-surface")}>
              {audioOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
              {t(audioOn ? "tracker.quick.audioOn" : "tracker.quick.audioOff")}
            </button>
            {/* The SAME share control during the run, not a read-only echo: a
                broadcast in progress must be visible on the recording device,
                and taking a run off the air mid-run is what the switch is for. */}
            <button onClick={() => setSheet("share")}
              className={"flex-1 flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold "
                + (shareLive ? "border-ok/40 text-ok-fg bg-ok/10" : "border-line text-fg-muted bg-surface")}>
              <Radio size={14} />{t(shareLive ? "tracker.quick.sharing" : "tracker.quick.notShared")}
            </button>
          </div>
        )}

        {live && !isNative && (
          <p className="text-2xs text-fg-faint text-center leading-snug">
            {t("tracker.keepScreenOn")}
          </p>
        )}
      </div>

      <div className="px-4 pt-3 space-y-2" style={{ paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
        {state === "idle" && (
          <div className="flex">
            <Ctrl onClick={() => guardedStart(startWithCountdown, true)} disabled={startBlocked}
              color="bg-accent hover:bg-accent-strong text-fg">
              <Play size={20} />{t("tracker.controls.start")}
            </Ctrl>
          </div>
        )}
        {state === "tracking" && (
          <div className="flex gap-2">
            <Ctrl onClick={rt.pause} color="bg-raised hover:bg-raised-hover text-fg-strong"><Pause size={20} />{t("tracker.controls.pause")}</Ctrl>
            <HoldCtrl onHold={finishRun} hint={t("tracker.controls.holdToFinish")} color="bg-danger hover:bg-danger-strong text-fg"><Square size={18} />{t("tracker.controls.finish")}</HoldCtrl>
          </div>
        )}
        {state === "paused" && (
          <div className="flex gap-2">
            <Ctrl onClick={() => guardedStart(rt.resume)} color="bg-accent hover:bg-accent-strong text-fg"><Play size={20} />{t("tracker.controls.resume")}</Ctrl>
            <HoldCtrl onHold={finishRun} hint={t("tracker.controls.holdToFinish")} color="bg-danger hover:bg-danger-strong text-fg"><Square size={18} />{t("tracker.controls.finish")}</HoldCtrl>
          </div>
        )}
        {state === "stopped" && (
          <div className="flex flex-col gap-2">
            <Ctrl onClick={handleSave} color="bg-accent hover:bg-accent-strong text-fg" disabled={busy}>
              {busy ? <Loader size={18} className="animate-spin" /> : null}{t("tracker.controls.save")}
            </Ctrl>
            {/* Never beside Save, and never where Pause just was: the two live
                rows share Ctrl's geometry, so a thumb reaching for Pause after
                a slipped Finish would land on the one button that loses the run. */}
            <button onClick={handleClose} disabled={busy}
              className="self-center px-4 py-2 text-sm font-semibold text-fg-muted hover:text-fg-soft disabled:opacity-50">
              {t("tracker.controls.discard")}
            </button>
          </div>
        )}
      </div>
      </div>

      {showTour && (
        <GuidanceTour steps={tourSteps} index={tourStep} onNext={() => setTourStep(tourStep + 1)}
          onDone={() => endTour(tourStep + 1 >= tourSteps.length ? "acted" : "dismissed")} />
      )}

      {sheet === "workout" && state === "idle" && (
        <WorkoutSheet spec={spec} fromPlan={planSpec ? workoutTitle(planSpec, t) : null} edited={specEdited}
          band={prefs.band} zoneBpm={z => zoneBpm(z, settings)}
          onChange={updateSpec} onRestore={() => planSpec && setSpec(planSpec)} onClose={() => setSheet(null)} />
      )}
      {sheet === "audio" && (
        <AudioGuideSheet on={audioOn} prefs={prefs} pace={spec.type === "runwalk" ? null : spec.pace} hr={hrTarget}
          hasHrSensor={liveHr} sample={guide.sample(prefs)}
          onToggle={() => toggleAudio("sheet")} onPrefs={updatePrefs} onEditWorkout={() => setSheet("workout")}
          onHear={() => previewCue(guide.sample(prefs), i18n.language || "en")} onClose={() => setSheet(null)} />
      )}
      {sheet === "share" && (
        <LiveShareSheet on={shareLive} onToggle={toggleShareLive} onClose={() => setSheet(null)}>
          {shareLinkRow}
        </LiveShareSheet>
      )}

      {showDisclosure && (
        <BgLocationDisclosure onAccept={acceptDisclosure} onCancel={cancelDisclosure} />
      )}

      {confirmRecovered && (
        <DiscardConfirm message={t("tracker.resume.discardConfirm")}
          onCancel={() => setConfirmRecovered(false)} onAccept={() => { setConfirmRecovered(false); discardRecovered(); }} />
      )}
      {confirmDiscard && (
        <DiscardConfirm message={t("tracker.discardConfirm")}
          onCancel={() => setConfirmDiscard(false)} onAccept={discardRun} />
      )}

      {/* Start's HR prompt (never Resume's). The generic one asks once; the idle chip stands in after. */}
      {hrNudge && (
        <HrNudgeSheet recorder="gps" choice={hrNudge} onDismiss={dismissHrNudge}
          onConfigure={() => onConfigureHr?.()} onDecline={onDeclineHr} />
      )}

      {countdown.count !== null && (
        <CountdownOverlay count={countdown.count} onCancel={cancelCountdown} />
      )}

      {showFinder && (
        <RouteFinderSheet
          location={location ? { lat: location.lat, lng: location.lng } : null}
          showToast={showToast}
          initialKm={initialFindKm}
          isPremium={isPremium}
          onPremiumRequired={() => { setShowFinder(false); setPremiumTeaser("routeFinder"); }}
          onOpenPremium={premiumLink(isPremium || premiumOpen, onConfigureHr, () => setShowFinder(false))}
          onSelect={setPlannedRoute}
          onClose={() => setShowFinder(false)} />
      )}

      {premiumTeaser && (
        <PremiumTeaserSheet feature={premiumTeaser} onClose={() => setPremiumTeaser(null)}
          onOpenPremium={premiumLink(isPremium || premiumOpen, onConfigureHr, () => setPremiumTeaser(null))} />
      )}

      {celebration && (
        <RunCelebration celebration={celebration.c} run={celebration.run} cheers={cheers} onClose={() => setCelebration(null)}
          share={{ runs, plan, settings: settings as SettingsState, participations, points: celebration.points, session: session ?? null, showToast }} />
      )}
    </div>
    </>
  );
}
