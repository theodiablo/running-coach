import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Play, Pause, Square, Loader, HeartPulse, Bike } from "lucide-react";
import { fmt, ymd } from "../utils/format";
import { persistImportedRoute } from "../imports/persistRoutes";
import { useRunTracker } from "../hooks/useRunTracker";
import { useCountdown } from "../hooks/useCountdown";
import { usePrefersReducedMotion } from "../hooks/usePrefersReducedMotion";
import { useDismissable } from "../hooks/useDismissable";
import { recorderHrSetup, resolveRunHr, runHrFields } from "../hr/runHr";
import { getHrSource } from "../hr/source";
import { effectiveMaxHR, isHrStale, liveHrStatusLine } from "../utils/hr";
import { HrNudgeSheet } from "../components/HrNudgeSheet";
import type { HrNudgeChoice } from "../utils/hrNudge";
import { LiveHrZone } from "../components/LiveHrZone";
import { HRTarget } from "../components/HRTarget";
import { Ctrl, HoldCtrl, CountdownOverlay, DiscardConfirm, RecorderExitBtn, MinimizedRecorderBar } from "../components/RecorderChrome";
import { BetaBadge } from "../components/BetaBadge";
import { RunCelebration } from "./RunCelebration";
import { celebrate } from "../utils/celebrationHistory";
import type { Celebration } from "../utils/runCelebration";
import { isAndroid, isNative } from "../native";
import { INDOOR_ACTIVITY_KEY } from "../constants";
import { track } from "../telemetry";
import { RUN_ACTIVITIES, type Participation, type Plan, type PlanSession, type Run, type RunActivity, type SettingsPage, type SettingsState } from "../types";

type IndoorTrackerProps = {
  onFinish: (prefill: Partial<Run>) => void;
  onClose: () => void;
  // Same contract as LiveRunTracker's: hidden, never unmounted, while minimized.
  minimized?: boolean | undefined;
  onMinimize?: (() => void) | undefined;
  onRestore?: (() => void) | undefined;
  showToast?: ((msg: string, type?: string) => void) | undefined;
  settings: SettingsState;
  onConfigureHr?: ((page?: SettingsPage) => void) | undefined;
  onDeclineHr?: (() => void) | undefined;
  onHrSetupAsked?: (() => void) | undefined;
  // The log before this session, for the finish celebration's comparisons.
  runs?: Run[] | undefined;
  // The plan session's own activity (a coach-scheduled bike day), over the remembered pick.
  initialActivity?: RunActivity | undefined;
  // For the finish screen's share card only.
  plan?: Plan | null | undefined;
  participations?: Participation[] | undefined;
  // The plan session the recorder was opened from, so the card can show it settled.
  session?: PlanSession | null | undefined;
};

// Indoor / static cardio recorder (bike, elliptical): heart rate is the whole signal.
// Deliberately separate from LiveRunTracker: its map, live sharing, route finder, guided
// workouts and background-location consent don't apply without GPS, and an `indoor`
// branch through all of it would leave two half-features. See docs/indoor-sessions.md.
export function IndoorTracker({ onFinish, onClose, minimized = false, onMinimize, onRestore, showToast, settings, onConfigureHr, onDeclineHr, onHrSetupAsked, runs = [], initialActivity, plan = null, participations = [], session = null }: IndoorTrackerProps) {
  const { t } = useTranslation();
  // Same pre-start read as LiveRunTracker, from the same helper.
  const hr = recorderHrSetup(settings.hrMethod, settings.hrOptOut, settings.hrSetupAsked);
  const rt = useRunTracker({ hrMethod: hr.method, indoor: true });
  const { state, stats, pending } = rt;
  const [busy, setBusy] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  const [activity, setActivity] = useState<RunActivity>(() => {
    if (initialActivity && (RUN_ACTIVITIES as string[]).includes(initialActivity)) return initialActivity;
    try {
      const saved = localStorage.getItem(INDOOR_ACTIVITY_KEY);
      if (saved && (RUN_ACTIVITIES as string[]).includes(saved)) return saved as RunActivity;
    } catch { /* unavailable — fall through to the default */ }
    return "bike";
  });
  const pickActivity = (a: RunActivity) => {
    setActivity(a);
    try { localStorage.setItem(INDOOR_ACTIVITY_KEY, a); } catch { /* quota — non-fatal */ }
  };

  const hrSrc = getHrSource(hr.method);
  const liveHr = !!hrSrc?.live;
  const effMax = effectiveMaxHR(settings);
  const restHR = settings.restHR || 60;
  const live = state === "tracking" || state === "paused";
  // A dead strap leaves its last bpm on screen, and once one sample is recorded hrAvg is
  // non-null, so the status line would never surface hrStatus again. Read at render time;
  // the 1s tick (tracking) and hrStatus changes (idle) refresh it without a timer.
  const hrStale = liveHr && isHrStale(stats.hrAt);
  // Same ladder as the run recorder's, from the same helper.
  const hrLine = liveHrStatusLine({ stale: hrStale, status: rt.hrStatus, hrAvg: stats.hrAvg, hrMax: stats.hrMax, hr: stats.hr });

  // An indoor session with no HR source is the one case where the whole point
  // of the screen is missing, and it still never blocks Start.
  const [hrNudge, setHrNudge] = useState<HrNudgeChoice | null>(null);

  const startSession = () => {
    track("indoor_session_started", { activity });
    rt.start();
  };
  const countdown = useCountdown(startSession);
  // rt.prepare: the countdown can end behind a locked screen, where Android refuses the service.
  const startWithCountdown = () => {
    if (reducedMotion) { startSession(); return; }
    rt.prepare();
    countdown.start(3);
  };
  const cancelCountdown = () => { countdown.cancel(); rt.cancelPrepare(); };
  // The nudge replaces this Start; the deferred action runs once it's dismissed.
  const handleStart = () => {
    if (hr.nudge) { setHrNudge(hr.nudge); return; }
    startWithCountdown();
  };
  const dismissHrNudge = (thenStart: boolean) => {
    if (hrNudge?.id === "setup") onHrSetupAsked?.();
    setHrNudge(null);
    if (thenStart) startWithCountdown();
  };

  const [celebration, setCelebration] = useState<{ c: Celebration; run: Run } | null>(null);
  const finishSession = () => {
    track("indoor_session_stopped", { activity, durationSec: stats.movingSec });
    const { startedAt } = rt.runWindow();
    rt.stop();
    const run: Run = { date: ymd(new Date(startedAt || Date.now())), type: "OTHER", km: 0, durationSec: stats.movingSec, activity, source: "indoor" };
    const c = celebrate({ run, runs, at: new Date(startedAt || Date.now()) });
    if (c) setCelebration({ c, run });
  };

  // In-DOM confirm, never window.confirm (see CLAUDE.md): the Android back
  // gesture routes here, and a native dialog raised as the activity backgrounds
  // never answers, freezing the recorder with it.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmRecovered, setConfirmRecovered] = useState(false);
  const discardSession = () => {
    setConfirmDiscard(false);
    if (live || state === "stopped") rt.reset();
    onClose();
  };
  const handleClose = () => {
    if (live || state === "stopped") { setConfirmDiscard(true); return; }
    discardSession();
  };

  const handleSave = async () => {
    setBusy(true);
    const { startedAt, stoppedAt } = rt.runWindow();
    // HR through the one shared resolver (src/hr/runHr.ts): live stream plus native journal,
    // coverage-guarded, or a post-run store queried over the session window. The journal
    // matters more here: with no location service, backgrounding freezes JS at once.
    const resolved = await resolveRunHr({
      hrSrc, liveSamples: rt.hrSamples, durationSec: stats.movingSec,
      startMs: startedAt || Date.now(), endMs: stoppedAt || Date.now(),
    });
    // On this screen heart rate IS the session, so a fragment's average would
    // misreport the whole thing. Run detail recomputes the coverage from the
    // samples, which save either way, to say why there is no average.
    if (resolved.partialCoverage != null)
      showToast?.(t("tracker.hr.partial", { pct: Math.round(resolved.partialCoverage * 100) }), "err");
    // No distance axis: km stays 0 so volume, pace, PBs and the predictor never see a bike
    // session (docs/indoor-sessions.md). bestEfforts is stamped empty ON PURPOSE ("measured,
    // no standard distance") so the backfill skips it. persistImportedRoute with no points
    // returns hrRouteId, as a health-store import does; offline it drops the raw stream, avg/max still save.
    const prefill = await persistImportedRoute({
      date: ymd(new Date(startedAt || Date.now())),
      type: "OTHER",
      km: 0,
      durationSec: stats.movingSec,
      activity,
      source: "indoor",
      bestEfforts: {},
      ...runHrFields(resolved),
      ...(startedAt ? { startedAt: new Date(startedAt).toISOString() } : {}),
      hrSamples: resolved.samples,
    });
    rt.finalize();
    setBusy(false);
    onFinish(prefill);
  };

  // Back/Escape, innermost first: countdown → discard confirm → the screen
  // itself, which minimizes a started session and otherwise closes through
  // handleClose. The HR nudge self-registers.
  const canMinimize = !!onMinimize && (live || state === "stopped");
  useDismissable(!minimized, () => (canMinimize ? onMinimize?.() : handleClose()));
  useDismissable(confirmDiscard, () => setConfirmDiscard(false));
  useDismissable(countdown.count !== null, cancelCountdown);

  const clock = fmt.dur(stats.movingSec) === "--" ? "0:00" : fmt.dur(stats.movingSec);

  return (
    <>
    {minimized && (
      <MinimizedRecorderBar state={state} onOpen={() => onRestore?.()}
        title={t(state === "stopped" ? "tracker.indoor.complete" : state === "paused" ? "tracker.minimize.paused" : "tracker.indoor.title")}
        detail={clock + (liveHr && stats.hr != null && !hrStale ? ` · ${stats.hr} ${t("tracker.hr.bpm")}` : "")} />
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
            <Bike size={15} className="text-type-other" />
          )}
          <span className="text-sm font-semibold">
            {state === "stopped" ? t("tracker.indoor.complete") : t("tracker.indoor.title")}
          </span>
        </div>
        <span className="w-8" aria-hidden />
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col justify-center p-4 gap-5">
        {/* The whole point of the screen: heart rate, big enough to read from
            the handlebars, with the zone it lands in. */}
        <div className="text-center">
          <p className="flex items-center justify-center gap-2 text-fg-muted text-xs uppercase tracking-wide">
            <HeartPulse size={14} className={stats.hr != null && !hrStale ? "text-danger-fg" : "text-fg-dim"} />
            {t("tracker.hr.bpm")}
            <BetaBadge />
          </p>
          <p className={"text-7xl font-extrabold tabular-nums leading-none mt-1 "
            + (hrStale ? "text-fg-dim" : "text-fg")}>{stats.hr ?? "--"}</p>
          <p className="text-xs text-fg-faint mt-2">
            {!liveHr ? (hrSrc
              ? t("tracker.hr.postRun", { store: hrSrc.id === "healthkit" ? "Apple Health" : "Health Connect" })
              : t("tracker.indoor.noSensor"))
              : t(hrLine.key, hrLine.params ?? {})}
          </p>
          {/* The nudge only fires on Start, so without this a "Not now" leaves
              no way to set a sensor up — on the screen where HR is the session.
              Same affordance as the run recorder's. */}
          {isNative && !hrSrc && state === "idle" && (
            <button onClick={() => onConfigureHr?.()}
              className="mt-2 mx-auto bg-surface hover:bg-raised rounded-xl px-3 py-2 flex items-center justify-center gap-2 transition-colors">
              <HeartPulse size={16} className="text-fg-faint shrink-0" />
              <span className="text-xs font-semibold text-accent-fg-soft">{t("tracker.hr.offChipCta")}</span>
            </button>
          )}
        </div>

        {/* No zone claim off a reading we no longer trust. */}
        <LiveHrZone bpm={hrStale ? null : stats.hr} effMax={effMax} restHR={restHR} />

        <div className="text-center">
          <p className="text-5xl font-bold text-fg tabular-nums leading-none">{clock}</p>
          <p className="text-2xs text-fg-muted uppercase tracking-wide mt-1.5">{t("tracker.stats.time")}</p>
        </div>

        {state === "idle" && (
          <div className="space-y-3">
            <div>
              <p className="text-xs text-fg-muted mb-1.5">{t("tracker.indoor.machine")}</p>
              <div className="grid grid-cols-4 gap-2">
                {RUN_ACTIVITIES.map(a => (
                  <button key={a} onClick={() => pickActivity(a)} aria-pressed={activity === a}
                    className={"py-2 rounded-xl text-xs font-semibold border transition-colors "
                      + (activity === a
                        ? "bg-type-other-tint/20 border-type-other-tint/50 text-violet-200"
                        : "bg-surface border-line text-fg-subtle hover:bg-raised")}>
                    {t("common.activities." + a)}
                  </button>
                ))}
              </div>
            </div>
            {/* Cross-training targets the aerobic base zone — the same band the
                plan's "Optional cross-training" day is asking for. */}
            <div className="text-center">
              <HRTarget type="OTHER" settings={settings} openSettings={page => onConfigureHr?.(page)} />
            </div>
          </div>
        )}
      </div>

      <div className="p-4 space-y-3 border-t border-line-subtle" style={{ paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
        {state === "idle" && pending && (
          <div className="bg-surface rounded-xl p-3 space-y-2 border border-line">
            <p className="text-sm text-fg-soft">{t("tracker.indoor.resumeTitle")}
              <span className="text-fg-muted"> {t("tracker.indoor.resumeElapsed", { time: fmt.dur(Math.round(pending.accSec)) })}</span></p>
            <div className="flex gap-2">
              <button onClick={rt.resumePrevious}
                className="flex-1 bg-accent hover:bg-accent-strong text-fg py-2 rounded-lg text-sm font-semibold">{t("tracker.resume.resume")}</button>
              <button onClick={() => setConfirmRecovered(true)}
                className="px-4 bg-raised hover:bg-raised-hover text-fg-soft py-2 rounded-lg text-sm font-semibold">{t("tracker.resume.discard")}</button>
            </div>
          </div>
        )}

        {state === "idle" && (
          <div className="flex">
            <Ctrl onClick={handleStart} color="bg-accent hover:bg-accent-strong text-fg">
              <Play size={20} />{t("tracker.indoor.start")}
            </Ctrl>
          </div>
        )}
        {state === "tracking" && (
          <div className="flex gap-2">
            <Ctrl onClick={rt.pause} color="bg-raised hover:bg-raised-hover text-fg-strong"><Pause size={20} />{t("tracker.controls.pause")}</Ctrl>
            <HoldCtrl onHold={finishSession} hint={t("tracker.controls.holdToFinish")} color="bg-danger hover:bg-danger-strong text-fg"><Square size={18} />{t("tracker.controls.finish")}</HoldCtrl>
          </div>
        )}
        {state === "paused" && (
          <div className="flex gap-2">
            <Ctrl onClick={rt.resume} color="bg-accent hover:bg-accent-strong text-fg"><Play size={20} />{t("tracker.controls.resume")}</Ctrl>
            <HoldCtrl onHold={finishSession} hint={t("tracker.controls.holdToFinish")} color="bg-danger hover:bg-danger-strong text-fg"><Square size={18} />{t("tracker.controls.finish")}</HoldCtrl>
          </div>
        )}
        {state === "stopped" && (
          <div className="flex flex-col gap-2">
            <Ctrl onClick={handleSave} color="bg-accent hover:bg-accent-strong text-fg" disabled={busy}>
              {busy ? <Loader size={18} className="animate-spin" /> : null}{t("tracker.indoor.save")}
            </Ctrl>
            <button onClick={handleClose} disabled={busy}
              style={{ marginBottom: "var(--safe-bottom)" }}
              className="self-center px-4 py-2 text-sm font-semibold text-fg-muted hover:text-fg-soft disabled:opacity-50">
              {t("tracker.controls.discard")}
            </button>
          </div>
        )}

        {/* Honest, and load-bearing: with no location session there is no Android
            foreground service and no iOS background execution, so the session
            only survives while this screen is up. */}
        {live && (
          <p className="text-2xs text-fg-faint text-center leading-snug">
            {/* A strapped session gets the foreground service and really does
                survive backgrounding; a strapless one has nothing holding it, so
                it keeps the original promise. Never claim the stronger one. */}
            {liveHr && isAndroid ? t("tracker.indoor.keepScreenOnStrap") : t("tracker.indoor.keepScreenOn")}
          </p>
        )}
      </div>

      {celebration && (
        <RunCelebration celebration={celebration.c} run={celebration.run} onClose={() => setCelebration(null)}
          share={{ runs, plan, settings, participations, points: null, session, showToast }} />
      )}

      {confirmRecovered && (
        <DiscardConfirm message={t("tracker.indoor.discardConfirm")}
          onCancel={() => setConfirmRecovered(false)} onAccept={() => { setConfirmRecovered(false); rt.discardPrevious(); }} />
      )}
      {confirmDiscard && (
        <DiscardConfirm message={t("tracker.indoor.discardConfirm")}
          onCancel={() => setConfirmDiscard(false)} onAccept={discardSession} />
      )}

      {hrNudge && (
        <HrNudgeSheet recorder="indoor" choice={hrNudge} onDismiss={dismissHrNudge}
          onConfigure={() => onConfigureHr?.()} {...(onDeclineHr && { onDecline: onDeclineHr })} />
      )}

      {countdown.count !== null && (
        <CountdownOverlay count={countdown.count} onCancel={cancelCountdown} />
      )}
    </div>
    </>
  );
}

