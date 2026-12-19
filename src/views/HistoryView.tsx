import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { History, Pencil, Trash2, Map as MapIcon } from "lucide-react";
import { currentLocaleTag } from "../i18n";
import { addDays, fmt, weekKey, ymd } from "../utils/format";
import { RunRow } from "../components/RunRow";
import { RouteMap } from "../components/RouteMap";
import { useRouteTrace } from "../hooks/useRouteTrace";
import { EditRunModal } from "../modals/EditRunModal";
import type { ReactNode } from "react";
import { isCrossTraining } from "../types";
import type { Run, RunPatch, RunHighlight, SettingsPage } from "../types";
import { useToday } from "../hooks/useToday";

type RouteMapLoaderProps = { run: Run };
type HistoryViewProps = {
  runs: Run[];
  deleteRun: (id: string) => void;
  openSettings?: ((page?: SettingsPage) => void) | undefined;
  updateRun: (id: string, patch: RunPatch) => void;
  goTab?: ((tab: string) => void) | undefined;
  // Open the full-screen per-run analytics view (map + charts + splits).
  openRunDetail?: ((run: Run) => void) | undefined;
  // Runs to scroll to and flag (async HR relink / watch import); cleared by the
  // hub on a timeout, so it's transient.
  highlight?: RunHighlight | null | undefined;
  // Bumped on each navigation here; re-fires the highlight scroll the hub's scroll-to-top undid.
  navKey?: number | undefined;
};
type RunGroup = { key: string; items: Run[]; km: number };

// Lazy-loads and renders a run's saved GPS trace (kept out of the runs blob). A
// synced run fetches from Supabase; one still pending upload reads the trace
// straight from the offline queue so it's viewable before it syncs.
function RouteMapLoader({run}: RouteMapLoaderProps) {
  const { t } = useTranslation();
  const { route } = useRouteTrace(run);
  if (route === undefined)
    return <div className="h-20 rounded-xl bg-surface flex items-center justify-center text-fg-faint text-sm">{t("progress.history.loadingRoute")}</div>;
  if (!route)
    return <div className="h-20 rounded-xl bg-surface flex items-center justify-center text-fg-faint text-sm">{t("progress.history.routeUnavailable")}</div>;
  return (
    <>
      {!run.routeId && (
        <p className="text-2xs text-warn-bright text-center">{t("progress.history.pendingSync")}</p>
      )}
      <RouteMap points={route.points} interactive expandable className="h-56 rounded-xl overflow-hidden" style={{}}/>
    </>
  );
}

// The full run log, newest first, grouped by Mon-Sun week.
export function HistoryView({runs, deleteRun, updateRun, goTab, openRunDetail, highlight, navKey, openSettings}: HistoryViewProps) {
  const { t } = useTranslation();
  const today = useToday();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [editRun,   setEditRun]   = useState<Run | null>(null);
  const [mapId,     setMapId]     = useState<string | null>(null);

  // Scroll the first flagged run into view when we're navigated here from an HR /
  // import toast. navKey re-fires it when the same runs are navigated to again.
  const highlightKey = (highlight?.ids || []).join(",");
  useEffect(() => {
    if (!highlightKey) return;
    const el = document.getElementById("run-" + highlightKey.split(",")[0]);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightKey, navKey]);

  if (!runs.length) return (
    <div className="max-w-lg mx-auto flex flex-col items-center justify-center pt-24 text-center gap-3 p-4">
      <History size={48} className="text-slate-700"/>
      <p className="text-fg-muted">{t("progress.history.empty")}</p>
      <button onClick={() => goTab && goTab("log")}
        className="bg-accent hover:bg-accent-strong text-fg px-5 py-2.5 rounded-xl text-sm font-semibold transition-colors">
        {t("progress.history.recordFirst")}
      </button>
      {openSettings && (
        <button onClick={() => openSettings("integrations")}
          className="text-sm text-fg-muted hover:text-fg-soft underline underline-offset-2">
          {t("progress.history.bringRuns")}
        </button>
      )}
    </div>
  );

  // Runs arrive newest-first; bucket them into week sections in that order.
  // Running kilometres only — a cross-training session's distance is not one.
  const runKm = (r: Run) => isCrossTraining(r) ? 0 : r.km || 0;
  const totKm  = runs.reduce((s, r) => s + runKm(r), 0);
  const groups: RunGroup[] = [];
  runs.forEach(r => {
    const key = weekKey(r.date);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) { g = {key, items:[], km:0}; groups.push(g); }
    g.items.push(r);
    g.km += runKm(r);
  });
  const thisWeek = weekKey(today);
  const lastWeek = weekKey(addDays(today, -7));
  const weekLabel = (mon: string) => {
    if (mon === thisWeek) return t("progress.history.thisWeek");
    if (mon === lastWeek) return t("progress.history.lastWeek");
    const sun = new Date(mon + "T12:00:00"); sun.setDate(sun.getDate() + 6);
    const to = mon.slice(0, 4) === today.slice(0, 4) ? fmt.sht(ymd(sun))
      : sun.toLocaleDateString(currentLocaleTag(), {day:"numeric", month:"short", year:"numeric"});
    return t("progress.history.weekRange", {from: fmt.sht(mon), to});
  };

  return (
    <div className="max-w-lg mx-auto p-4">
      <div className="mt-4 mb-4">
        <h2 className="text-xl font-bold">{t("progress.history.title")}</h2>
        <p className="text-fg-muted text-xs mt-0.5">
          {t("progress.history.subtitle", {count: runs.length, km: totKm.toFixed(0)})}
        </p>
      </div>

      <div className="space-y-5">
        {groups.map(g => (
          <div key={g.key}>
            <div className="flex items-baseline justify-between mb-2">
              <p className="text-fg-muted text-xs uppercase tracking-widest">{weekLabel(g.key)}</p>
              {g.km > 0 && <p className="text-fg-faint text-xs">{t("progress.history.weekKm", {km: g.km.toFixed(1)})}</p>}
            </div>
            <div className="space-y-2">
              {g.items.map(r => (
                <div key={r.id} id={"run-" + r.id} className="space-y-2 scroll-mt-20">
                  <RunRow run={r} dateFmt={fmt.date} showNotes
                    onClick={openRunDetail ? () => openRunDetail(r) : undefined}
                    highlight={!!(r.id && highlight?.ids.includes(r.id))}
                    badgeLabel={highlight?.label}
                    actions={
                    confirmId === r.id ? (
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button onClick={() => { if (r.id) deleteRun(r.id); setConfirmId(null); setMapId(m => m === r.id ? null : m); }}
                          className="text-xs font-semibold text-danger-fg hover:text-danger-fg-soft px-2 py-2">{t("common.delete")}</button>
                        <button onClick={() => setConfirmId(null)}
                          className="text-xs text-fg-muted hover:text-fg-soft px-2 py-2">{t("common.cancel")}</button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-0.5 flex-shrink-0">
                        {(r.routeId || r.routeTmp) && (
                          <button onClick={() => setMapId(mapId === r.id ? null : r.id || null)} aria-label={t("progress.history.viewRoute")}
                            className={"flex items-center justify-center transition-colors " + (mapId === r.id ? "text-accent-fg" : "text-fg-muted hover:text-accent-fg")} style={{minWidth:40, minHeight:40}}>
                            <MapIcon size={16}/>
                          </button>
                        )}
                        <button onClick={() => setEditRun(r)} aria-label={t("progress.history.editRun")}
                          className="flex items-center justify-center text-fg-muted hover:text-accent-fg transition-colors" style={{minWidth:40, minHeight:40}}>
                          <Pencil size={16}/>
                        </button>
                        <button onClick={() => setConfirmId(r.id || null)} aria-label={t("progress.history.deleteRun")}
                          className="flex items-center justify-center text-fg-muted hover:text-danger-fg transition-colors" style={{minWidth:40, minHeight:40}}>
                          <Trash2 size={16}/>
                        </button>
                      </div>
                    ) as ReactNode
                  }/>
                  {mapId === r.id && (r.routeId || r.routeTmp) && <RouteMapLoader run={r}/>}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {editRun?.id && <EditRunModal run={editRun}
        onSave={(patch: RunPatch) => editRun.id && updateRun(editRun.id, patch)}
        onClose={() => setEditRun(null)}/>}
    </div>
  );
}
