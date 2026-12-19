import { useEffect, useMemo, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { HandHeart, Pencil, Share2, X } from "lucide-react";
import { RouteMap } from "../components/RouteMap";
import { RunChart, Readout, Chip, ELEV_CLR, PACE_CLR, HR_CLR } from "../components/RunChart";
import { EffortRow } from "../components/EffortRow";
import { useDismissable } from "../hooks/useDismissable";
import { useRouteTrace } from "../hooks/useRouteTrace";
import { buildRunSeries } from "../utils/runSeries";
import { buildSplits } from "../utils/runSplits";
import { readPauses, samplesPausesRemoved, tracePausesRemoved } from "../utils/pauses";
import { runWalkBreakdown } from "../utils/runSegments";
import { rankRunEfforts } from "../utils/bestEfforts";
import { timeInZones, effectiveMaxHR, hrCoverage, expandHrSamples, HR_ZONES, zonePercents } from "../utils/hr";
import { flattenTrack, haversineM } from "../utils/geo";
import { fmt } from "../utils/format";
import type { HrSample } from "../utils/runSeries";
import type { TrackPointOrGap } from "../utils/geo";
import { isCrossTraining, type Participation, type Plan, type Run, type SettingsState } from "../types";
import { ShareCardGate } from "./ShareCardGate";
import { SharedAsLink } from "./SharedAsLink";
import { canShareImage } from "../share/shareImage";
import { CHEERS_MAX, shownCheers } from "../live/cheerCount";
import { fetchRunCheers, shouldReadCheers } from "../live/runCheers";

// `runs` is the whole log, used only to rank this run's best efforts against it
// (an in-memory scan — see src/utils/bestEfforts.ts). Optional so a render test
// can mount the modal without one.
type Props = {
  run: Run; settings: SettingsState; runs?: Run[]; onClose: () => void; onEdit?: () => void;
  // For the share card only.
  plan?: Plan | null; participations?: Participation[]; showToast?: ((msg: string, type?: string) => void) | undefined;
  // A fresher count read on open; the hub writes it to the run.
  onCheers?: ((runId: string, cheers: number) => void) | undefined;
  onOpenSharedCards?: (() => void) | undefined;
};

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface rounded-xl p-4">
      <p className="text-fg-muted text-xs">{label}</p>
      <p className="text-fg text-2xl font-bold mt-1">{value}</p>
    </div>
  );
}

// Full-screen per-run analytics: route map, a combined elevation/pace/HR chart
// with toggleable series, a per-km split table, an HR time-in-zone card (BLE runs
// only), best efforts, and summary tiles. Self-fetches the trace (kept out of
// the synced blob).
export function RunDetailModal({ run, settings, runs, onClose, onEdit, plan = null, participations = [], showToast, onCheers, onOpenSharedCards }: Props) {
  const { t } = useTranslation();
  const { route } = useRouteTrace(run, { withStats: true });
  const [show, setShow] = useState({ elev: true, pace: true, hr: true });
  const [sharing, setSharing] = useState(false);
  // Bumped when the share sheet closes: a page it just made is listed under "Shared as a link".
  const [linkVersion, setLinkVersion] = useState(0);
  useDismissable(true, onClose);

  const [cheers, setCheers] = useState<number | undefined>(run.cheers);
  const runId = run.id, liveStartedAt = run.liveStartedAt, storedCheers = run.cheers;
  useEffect(() => {
    if (!runId || !shouldReadCheers({ ...(liveStartedAt !== undefined && { liveStartedAt }), ...(storedCheers !== undefined && { cheers: storedCheers }) })) return;
    let alive = true;
    void fetchRunCheers(liveStartedAt as string).then(n => {
      if (!alive || n == null) return;
      setCheers(n);
      if (n !== storedCheers) onCheers?.(runId, n);
    });
    return () => { alive = false; };
    // Once per opened run: the stored count changing under it must not re-read.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);
  const cheerCount = shownCheers(cheers);

  // A GPS trace (map expected) vs. an HR-only import (hrRouteId, no GPS) which
  // has a trace to fetch but no map. The map-shaped loader and the "route
  // unavailable" message are for GPS-expected runs only; HR-only is handled apart.
  const hasGpsTrace = !!(run.routeId || run.routeTmp);
  const maxHR = effectiveMaxHR(settings);
  const restHR = settings.restHR || 60; // match every other zone call site's fallback

  // Derive all chart/table data once per trace change — NOT on every re-render.
  // The modal re-renders on any hub state change (toasts, background scans) and on
  // each toggle-chip click, and these scans are O(points)+O(HR samples); a
  // multi-hour run has thousands of each.
  const derived = useMemo(() => {
    // Analysed on the moving clock: a paused stretch is no km's time and no pace (utils/pauses.ts).
    const pauses = readPauses(route?.stats?.pauses);
    const points = tracePausesRemoved((route?.points ?? []) as unknown as TrackPointOrGap[], pauses);
    const expanded = samplesPausesRemoved(expandHrSamples(route?.stats?.hrSamples as HrSample[] | undefined), pauses);
    const hrSamples = expanded.length ? expanded : null;
    const series = points.length ? buildRunSeries(points, hrSamples) : [];
    return {
      points,
      hasPoints: points.length > 0,
      series,
      // flat[i] is the SAME point as series[i] (buildRunSeries walks flattenTrack
      // in order, one row per real point) — the backbone of the chart↔map link.
      flat: points.length ? flattenTrack(points) : [],
      splits: points.length ? buildSplits(points, hrSamples) : [],
      // Running-only figures, when the trace reads as run/walk at all (null on a
      // steady run — src/utils/runSegments.ts).
      runWalk: points.length ? runWalkBreakdown(points, hrSamples) : null,
      zones: timeInZones(hrSamples, maxHR, restHR),
      // HR presence is the RAW stream, not per-point alignment — so the chart HR
      // series and the time-in-zone card agree (a sparse GPS trace could otherwise
      // hide the chart line while the zone card still rendered).
      hasHr: !!(hrSamples && hrSamples.length),
      // Always derived from the samples, so it can't go stale against them.
      coverage: hrCoverage(hrSamples, run.durationSec || 0),
      hasElev: series.some(r => r.elevM != null),
    };
  }, [route, run.durationSec, maxHR, restHR]);
  const { hasPoints, series, flat, splits, zones, hasHr, hasElev, coverage, runWalk } = derived;
  const zoneTotal = zones.reduce((s, z) => s + z.sec, 0);
  const zonePct = zonePercents(zones.map(z => z.sec));

  // Shared chart↔map cursor: the active series/flat index (a single nullable
  // number). Derived during render (not an effect), clamped to the current trace
  // so a cursor left over from a prior run can't index out of range.
  const [cursor, setCursor] = useState<number | null>(null);
  const active = cursor != null && cursor >= 0 && cursor < flat.length ? cursor : null;
  const highlight = active != null ? { lat: flat[active]!.lat, lng: flat[active]!.lng } : null;
  const onCursor = useCallback((i: number | null) => setCursor(i), []);
  // Map tap → nearest flattened point (best-effort). Reads the memoised flat array.
  const onPick = useCallback((loc: { lat: number; lng: number }) => {
    const fp = derived.flat;
    if (!fp.length) return;
    let best = 0, bestD = Infinity;
    for (let i = 0; i < fp.length; i++) {
      const d = haversineM(loc, { lat: fp[i]!.lat, lng: fp[i]!.lng });
      if (d < bestD) { bestD = d; best = i; }
    }
    setCursor(best);
  }, [derived.flat]);

  const pace = run.km && run.durationSec ? run.durationSec / run.km : 0;

  // Reads the stored `bestEfforts` (or the whole-run estimate for a run that was
  // never measured) — never the fetched trace, so the card renders immediately
  // and identically for a manual run with no trace to fetch.
  const efforts = useMemo(() => rankRunEfforts(run, runs || []), [run, runs]);

  const kind = isCrossTraining(run) && run.activity
    ? t("common.activities." + run.activity, { defaultValue: "" })
    : t("common.types." + run.type, { defaultValue: "" });
  const header = (
    <header className="flex items-center justify-between px-4 border-b border-line-subtle shrink-0"
      style={{ height: "calc(44px + var(--safe-top))", paddingTop: "var(--safe-top)" }}>
      <div className="min-w-0">
        <p className="text-fg text-sm font-semibold truncate">{fmt.date(run.date)}</p>
        <p className="text-fg-muted text-xs truncate">
          {[kind, run.km ? run.km + " km" : "", fmt.dur(run.durationSec), run.device || ""].filter(Boolean).join(" · ")}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {onEdit && (
          <button onClick={onEdit} aria-label={t("progress.history.editRun")}
            className="flex items-center justify-center text-fg-muted hover:text-fg p-1.5 rounded-lg border border-line hover:border-line-hover transition-colors">
            <Pencil size={18} />
          </button>
        )}
        {canShareImage() && !(route === undefined && hasGpsTrace) && (
          <button onClick={() => setSharing(true)} aria-label={t("shareCard.open")}
            className="flex items-center justify-center text-fg-muted hover:text-fg p-1.5 rounded-lg border border-line hover:border-line-hover transition-colors">
            <Share2 size={18} />
          </button>
        )}
        <button onClick={onClose} aria-label={t("common.close")}
          className="flex items-center justify-center text-fg-muted hover:text-fg p-1.5 rounded-lg border border-line hover:border-line-hover transition-colors">
          <X size={18} />
        </button>
      </div>
    </header>
  );

  const tiles = (
    <div className="grid grid-cols-2 gap-3">
      {/* A cross-training session has no distance axis, so distance and pace
          tiles would only quote zeroes — the duration and HR are the session. */}
      {!!run.km && <Tile label={t("progress.detail.tiles.distance")} value={run.km + " km"} />}
      <Tile label={t("progress.detail.tiles.duration")} value={fmt.dur(run.durationSec)} />
      {!!run.km && <Tile label={t("progress.detail.tiles.avgPace")} value={fmt.pace(pace) + "/km"} />}
      {!!run.elevation && <Tile label={t("progress.detail.tiles.elevation")} value={run.elevation + " m"} />}
      {!!run.hr && <Tile label={t("progress.detail.tiles.avgHr")} value={t("progress.detail.tooltip.hr", { bpm: run.hr })} />}
      {!!run.hrMax && <Tile label={t("progress.detail.tiles.maxHr")} value={t("progress.detail.tooltip.hr", { bpm: run.hrMax })} />}
      {!!run.effort && <Tile label={t("progress.detail.tiles.effort")} value={t("log.fields.effortValue", { value: run.effort })} />}
    </div>
  );
  const cheersRow = cheerCount > 0 && (
    <p className="flex items-center gap-2 text-sm font-medium text-ok-fg">
      <HandHeart size={16} aria-hidden />
      {cheerCount >= CHEERS_MAX ? t("celebration.cheersMax") : t("celebration.cheers", { count: cheerCount })}
    </p>
  );

  return (
    <div className="fixed inset-0 bg-page z-50 flex flex-col animate-slide-up">
      {header}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 max-w-lg w-full mx-auto"
        style={{ paddingBottom: "calc(1rem + var(--safe-bottom))" }}>

        {tiles}
        {cheersRow}
        {run.id && <SharedAsLink runId={run.id} version={linkVersion} showToast={showToast} />}

        {/* Map-shaped loader only when a GPS route is actually expected. */}
        {route === undefined && hasGpsTrace && (
          <div className="h-56 rounded-xl bg-surface flex items-center justify-center text-fg-faint text-sm">
            {t("progress.history.loadingRoute")}
          </div>
        )}
        {/* HR-only import (no GPS): a compact loader, not a phantom map box. */}
        {route === undefined && !hasGpsTrace && run.hrRouteId && (
          <div className="rounded-xl bg-surface px-4 py-3 text-fg-faint text-sm text-center">
            {t("progress.history.loadingRoute")}
          </div>
        )}

        {hasPoints && route && (
          <>
            <RouteMap points={route.points} interactive endpoints highlight={highlight} onPick={onPick}
              expandable className="h-56 rounded-xl overflow-hidden" />

            {/* Series toggles + combined chart + highlighted-point readout */}
            <div className="bg-surface rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap gap-1">
                {hasElev && <Chip on={show.elev} color={ELEV_CLR} label={t("progress.detail.series.elevation")}
                  onToggle={() => setShow(s => ({ ...s, elev: !s.elev }))} />}
                <Chip on={show.pace} color={PACE_CLR} label={t("progress.detail.series.pace")}
                  onToggle={() => setShow(s => ({ ...s, pace: !s.pace }))} />
                {hasHr && <Chip on={show.hr} color={HR_CLR} label={t("progress.detail.series.heartRate")}
                  onToggle={() => setShow(s => ({ ...s, hr: !s.hr }))} />}
              </div>
              <RunChart series={series} show={show} hasElev={hasElev} hasHr={hasHr} onCursor={onCursor} />
              <Readout row={active != null ? (series[active] ?? null) : null} hasHr={hasHr} hasElev={hasElev} />
            </div>
          </>
        )}

        {/* HR time-in-zone. Rendered on the raw HR stream ALONE, not gated on GPS,
            so a watch import with HR but no route (Garmin/Samsung on Health
            Connect) still gets its zone breakdown; the distance-based chart/splits
            above stay GPS-only because they need a distance axis. */}
        {route && zoneTotal > 0 && (
          <div className="bg-surface rounded-2xl p-4">
            <p className="text-fg-muted text-sm font-medium mb-3">{t("progress.detail.zones.title")}</p>
            <div className="flex rounded-lg overflow-hidden h-4 mb-3">
              {zones.map(z => z.sec > 0 && (
                <div key={z.zone} style={{ background: HR_ZONES[z.zone - 1]!.clr, width: (z.sec / zoneTotal * 100) + "%" }} />
              ))}
            </div>
            <div className="space-y-1">
              {zones.filter(z => z.sec > 0).map(z => (
                <div key={z.zone} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-fg-subtle">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ background: HR_ZONES[z.zone - 1]!.clr }} />
                    {t("progress.detail.zones.zone", { n: z.zone })}
                  </span>
                  <span className="text-fg-muted tabular-nums">
                    {fmt.mins(Math.round(z.sec / 60))}
                    <span className="inline-block w-10 text-right text-fg-faint">{zonePct[z.zone - 1]! < 1 ? "<1%" : zonePct[z.zone - 1] + "%"}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Run/walk breakdown: what the RUNNING was, with the walk breaks taken
            out. Only for a trace that actually reads as two modes, and always
            labelled an estimate — nothing on the run records which seconds were
            walked. */}
        {runWalk && (
          <div className="bg-surface rounded-2xl p-4 space-y-3">
            <p className="text-fg-muted text-sm font-medium">{t("progress.detail.runWalk.title")}</p>
            <div className="grid grid-cols-2 gap-3">
              {([["running", runWalk.run, "text-ok-bright"], ["walking", runWalk.walk, "text-fg-subtle"]] as const).map(([key, part, clr]) => (
                <div key={key} className="rounded-xl bg-page/60 p-3">
                  <p className="text-fg-muted text-xs">{t("progress.detail.runWalk." + key)}</p>
                  <p className={"text-xl font-bold mt-1 tabular-nums " + clr}>{fmt.pace(part.paceSecPerKm)}<span className="text-xs font-medium text-fg-faint">/km</span></p>
                  <p className="text-fg-muted text-xs mt-1 tabular-nums">
                    {part.km.toFixed(2)} km · {fmt.dur(part.durationSec)}
                    {part.avgHr != null && " · " + t("progress.detail.tooltip.hr", { bpm: part.avgHr })}
                  </p>
                  <p className="text-fg-faint text-xs">{t("progress.detail.runWalk.segments", { count: part.bouts })}</p>
                </div>
              ))}
            </div>
            <p className="text-fg-faint text-xs leading-snug">{t("progress.detail.runWalk.note")}</p>
          </div>
        )}

        {/* Per-km splits (GPS only — needs a distance axis) */}
        {hasPoints && route && splits.length > 0 && (
          <div className="bg-surface rounded-2xl p-4">
            <p className="text-fg-muted text-sm font-medium mb-3">{t("progress.detail.splits.title")}</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-fg-faint text-xs text-left">
                  <th className="font-medium pb-2">{t("progress.detail.splits.km")}</th>
                  <th className="font-medium pb-2 text-right">{t("progress.detail.splits.pace")}</th>
                  <th className="font-medium pb-2 text-right">{t("progress.detail.splits.elevation")}</th>
                  {hasHr && <th className="font-medium pb-2 text-right">{t("progress.detail.splits.hr")}</th>}
                </tr>
              </thead>
              <tbody>
                {splits.map(s => (
                  <tr key={s.km} className={"tabular-nums " + (s.fastest ? "text-ok-bright" : "text-fg-soft")}>
                    <td className="py-1">{s.distKm >= 0.999 ? s.km : t("progress.detail.splits.partial", { km: s.distKm.toFixed(2) })}</td>
                    <td className="py-1 text-right">{fmt.pace(s.paceSecPerKm)}</td>
                    <td className="py-1 text-right text-fg-muted">{s.elevGainM > 0 ? "+" + s.elevGainM + " m" : "—"}</td>
                    {hasHr && <td className="py-1 text-right text-fg-muted">{s.avgHr != null ? s.avgHr : "—"}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Resolved but no map: an empty GPS route or no trace at all. Suppressed for
            an HR-only import (run.hrRouteId), which never had a route; a failed HR
            fetch there just means no zone card, not an error. */}
        {route !== undefined && !hasPoints && !hasHr && !run.hrRouteId && hasGpsTrace && (
          <p className="text-fg-faint text-sm text-center">{t("progress.history.routeUnavailable")}</p>
        )}

        {/* A dropped sensor leaves a stream that measured part of the run. Say so
            here, so a short HR line reads as a dropout rather than as the run. */}
        {hasHr && coverage < 0.9 && (
          <p className="text-xs text-warn-bright/90 bg-warn-bright/10 rounded-xl px-3 py-2">
            {t("progress.detail.hrPartial", { pct: Math.round(coverage * 100) })}
          </p>
        )}

        {/* Best efforts + where they sit in the log. Not gated on a trace: a
            manually logged 5K still ranks, off its own time. */}
        {efforts.length > 0 && (
          <div className="bg-surface rounded-2xl p-4 space-y-2">
            <p className="text-fg-muted text-sm font-medium">{t("bestEfforts.card.title")}</p>
            {efforts.map(e => <EffortRow key={e.key} effort={e} />)}
            {efforts.some(e => e.estimated) && <p className="text-fg-faint text-xs">{t("bestEfforts.card.estimated")}</p>}
          </div>
        )}

        {run.debrief && (
          <div className="bg-surface rounded-2xl p-4 space-y-1.5">
            <p className="text-fg-muted text-sm font-medium">{t("coach.debrief.title")}</p>
            <p className="text-fg text-sm leading-relaxed">{run.debrief}</p>
          </div>
        )}

        {run.notes && <p className="text-fg-muted text-sm">{run.notes}</p>}
      </div>
      {sharing && (
        <ShareCardGate entry="detail" run={cheers == null ? run : { ...run, cheers }} runs={runs || []} plan={plan} settings={settings} participations={participations}
          points={hasPoints ? derived.points : null} showToast={showToast} onOpenSharedCards={onOpenSharedCards} onClose={() => { setSharing(false); setLinkVersion(v => v + 1); }} />
      )}
    </div>
  );
}
