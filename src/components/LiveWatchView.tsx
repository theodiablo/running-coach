// The run-in-progress display, shared by the in-app watch modal and the public
// /watch/:token page so the two can't drift on the STALENESS MODEL. The recorder publishes
// only when a GPS fix lands, so a stop, a tunnel and a killed app look identical from out
// here: report how long it has been quiet, never assert a fault. docs/live-sharing.md.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Radio } from "lucide-react";
import { fmt } from "../utils/format";
import { RouteMap } from "./RouteMap";
import { RunChart, Readout } from "./RunChart";
import { buildRunSeries } from "../utils/runSeries";
import { flattenTrack, elevGainM } from "../utils/geo";
import type { PublicLiveRun } from "../live/shareLink";
import { freshness, liveRowState, type LiveRowState } from "../live/liveStatus";
import { useNow } from "../hooks/useNow";
import { Card } from "./ui/Card";
import { Notice } from "./ui/Notice";

export type LiveWatchStatus = {
  ended: boolean;
  paused: boolean;
  quiet: boolean;
  hasTrack: boolean;
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface rounded-xl px-3 py-2.5 text-center">
      <p className="text-2xl font-bold text-fg leading-tight tabular-nums">{value}</p>
      <p className="text-2xs text-fg-muted uppercase tracking-wide">{label}</p>
    </div>
  );
}

// The live/paused/ended dot, so both headers read identically at a glance.
export function LiveWatchDot({ ended, paused }: { ended: boolean; paused: boolean }) {
  if (ended) return <Radio size={15} className="text-fg-faint" />;
  if (paused) return <Pause size={15} className="text-warn-bright" />;
  return (
    <span className="relative flex h-2.5 w-2.5" aria-hidden>
      <span className="absolute inline-flex h-full w-full rounded-full bg-danger-fg opacity-75 animate-ping" />
      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-danger" />
    </span>
  );
}

// The stats grid, shared by the single-runner view and the follow list's
// focused runner. `elevGain` is the caller's: only it knows whether a trace is
// there to fall back on.
export function LiveRunStats(
  { stats, state, elevGain, hasElev }:
  { stats: PublicLiveRun["stats"]; state: LiveRowState; elevGain: number; hasElev: boolean },
) {
  const { t } = useTranslation();
  const { ended, paused } = state;
  // Current pace only means something while the run is moving: an ended or
  // paused run's last window is history, not "now".
  const showCurPace = !ended && !paused && stats.curPace != null;
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t("liveShare.watch.stats.distance")} value={(stats.km ?? 0).toFixed(2)} />
        <Stat label={t("liveShare.watch.stats.time")}
          value={fmt.dur(stats.durationSec ?? 0) === "--" ? "0:00" : fmt.dur(stats.durationSec ?? 0)} />
        <Stat label={t("liveShare.watch.stats.pace")} value={fmt.pace(Math.round(stats.avgPace ?? 0))} />
      </div>
      {(showCurPace || hasElev) && (
        <div className={"grid gap-2 " + (showCurPace && hasElev ? "grid-cols-2" : "grid-cols-1")}>
          {showCurPace && <Stat label={t("liveShare.watch.stats.curPace")} value={fmt.pace(Math.round(stats.curPace ?? 0))} />}
          {hasElev && <Stat label={t("liveShare.watch.stats.elevGain")} value={elevGain + " m"} />}
        </div>
      )}
    </>
  );
}

// The one status line, under the chart on both views.
export function LiveRunStatus({ state }: { state: LiveRowState }) {
  const { t } = useTranslation();
  const { ended, paused, waiting, quiet } = state;
  const fresh = freshness(state);
  return ended ? (
    <p className="text-sm text-center text-fg-muted">{t("liveShare.watch.ended")}</p>
  ) : quiet ? (
    <Notice tone="warn" className="text-center">{t("liveShare.watch.signalLost")}</Notice>
  ) : waiting ? (
    <p className="text-sm text-center text-fg-muted">
      {t("liveShare.watch.notStarted")}{fresh ? " · " + t(fresh.key, fresh.params ?? {}) : ""}
    </p>
  ) : (
    <p className="text-2xs text-center text-fg-faint">
      {paused ? t("liveShare.watch.paused") + " · " : ""}{fresh ? t(fresh.key, fresh.params ?? {}) : ""}
    </p>
  );
}

// Map + stats + chart + the one status line. The caller owns the chrome around
// it (the modal's close button, the public page's masthead), because that is
// the only part the two surfaces legitimately disagree about.
export function LiveWatchView(
  { run, onStatus, bottomInset = true, panelFooter, cacheTiles = true, recap, action }:
  // `bottomInset` false when the caller renders its own chrome below this (the
  // public page's footer), so the iOS home-indicator gap is padded once.
  // `panelFooter` closes the stats panel (the public page's app promo); with `recap` (null
  // included, replacing the stats grid) it leads the chart. `cacheTiles` false on the public page. `action` sits under the stats.
  { run: PublicLiveRun | null; onStatus?: (s: LiveWatchStatus) => void; bottomInset?: boolean; panelFooter?: ReactNode; cacheTiles?: boolean; recap?: ReactNode; action?: ReactNode },
) {
  const { t } = useTranslation();
  const now = useNow();

  const points = useMemo(() => run?.points || [], [run?.points]);
  const stats = run?.stats || {};
  const state = liveRowState(run, now);
  const { ended, paused, quiet } = state;
  const hasTrack = points.some(Boolean);

  // Chart data off the published points. flat[i] is the SAME point as series[i] (both
  // walk flattenTrack in order), so the chart-to-map cursor link is a plain index.
  // The GAIN TOTAL is not recomputed here: the wire trace is simplified horizontally and
  // under-reports ascent, so read the recorder's number and fall back only for old rows.
  const derived = useMemo(() => {
    const series = points.length ? buildRunSeries(points) : [];
    return {
      series,
      flat: points.length ? flattenTrack(points) : [],
      hasElev: series.some(r => r.elevM != null),
    };
  }, [points]);
  const { series, flat, hasElev } = derived;
  const elevGain = Math.round(stats.elevation ?? elevGainM(points));
  // Two rows is the floor for a line worth drawing; a run that just started
  // keeps the compact stats-only panel instead of an empty chart frame.
  const hasChart = series.length >= 2 && !stats.waiting;

  const [cursor, setCursor] = useState<number | null>(null);
  const active = cursor != null && cursor >= 0 && cursor < flat.length ? cursor : null;
  const highlight = active != null ? { lat: flat[active]!.lat, lng: flat[active]!.lng } : null;
  const onCursor = useCallback((i: number | null) => setCursor(i), []);

  // Report the derived state up so the caller's header can show the same dot
  // without recomputing (and re-deriving) it. Effect rather than render-time so
  // the parent's setState never lands during this component's render.
  useEffect(() => { onStatus?.({ ended, paused, quiet, hasTrack }); }, [ended, paused, quiet, hasTrack, onStatus]);

  return (
    // The query container must be an ancestor: an element's own @-variants never
    // match itself, which left the wide layout stacked with the map squashed.
    <div className="flex-1 min-h-0 @container flex flex-col">
    <div className="flex-1 min-h-0 flex flex-col @3xl:flex-row">
      <div className="flex-1 min-h-0 relative">
        <RouteMap points={points} follow={!ended} endpoints={ended && hasTrack} highlight={highlight}
          interactive cacheTiles={cacheTiles} className="h-full w-full" style={{}} />
        {!hasTrack && (
          <div className="absolute inset-x-0 bottom-3 flex justify-center pointer-events-none">
            <span className="rounded-full bg-page/85 border border-line px-3 py-1.5 text-xs text-fg-subtle">
              {t("liveShare.watch.waiting")}
            </span>
          </div>
        )}
      </div>

      {/* Beside the map when the container is wide, below it when narrow. The
          panel scrolls on its own so a tall chart can never squeeze the map away
          on a phone. */}
      <div className="border-t border-line-subtle max-h-[55%] overflow-y-auto shrink-0
          @3xl:border-t-0 @3xl:border-l @3xl:w-96 @3xl:max-h-none"
        style={bottomInset ? { paddingBottom: "var(--safe-bottom)" } : undefined}>
        <div className="p-4 space-y-3">
          {recap === undefined
            ? <><LiveRunStats stats={stats} state={state} elevGain={elevGain} hasElev={hasElev} />{action}</>
            : <>{recap}{panelFooter}{hasElev && <Stat label={t("liveShare.watch.stats.elevGain")} value={elevGain + " m"} />}</>}

          {hasChart && (
            <Card padding="sm" className="space-y-2">
              <RunChart series={series} show={{ elev: true, pace: true, hr: false }}
                hasElev={hasElev} hasHr={false} onCursor={onCursor} />
              <Readout row={active != null ? series[active] ?? null : null} hasHr={false} hasElev={hasElev} />
            </Card>
          )}

          <LiveRunStatus state={state} />
          {recap === undefined && panelFooter}
        </div>
      </div>
    </div>
    </div>
  );
}
