import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, X, Loader, RefreshCw, MapPin, Sparkles, Star, Trash2, Check, Play } from "lucide-react";
import { RouteMap, type RouteGuide } from "../components/RouteMap";
import { useDismissable } from "../hooks/useDismissable";
import { routeSuggest, overlapWithHistory, historyNearCandidates, type ElevationPref, type RouteTaste } from "../utils/routeSuggest";
import { getRecentRoutePoints } from "../routes";
import { listSavedRoutes, saveRoute as persistSavedRoute, deleteSavedRoute, renameSavedRoute, type SavedRoute } from "../savedRoutes";
import { track } from "../telemetry";
import { Notice } from "../components/ui/Notice";
import { fmt } from "../utils/format";
import type { SuggestedRoute } from "../types";

type LatLng = { lat: number; lng: number };
type RouteFinderSheetProps = {
  location: LatLng | null;                 // current GPS fix from the tracker's idle preview
  onClose: () => void;
  onSelect: (route: SuggestedRoute) => void; // "Run this route" — hands the line to the tracker
  showToast?: ((msg: string, type?: string) => void) | undefined;
  initialKm?: number | undefined;                      // pre-set distance (e.g. opened from a plan session)
  isPremium?: boolean | undefined;                     // free runners may get a monthly taste (docs/monetization.md)
  onPremiumRequired?: (() => void) | undefined;          // the server refused a free runner: hand over to the teaser
  onOpenPremium?: (() => void) | undefined;              // the used-up message's one link to the Premium page
};

const DISTANCE_CHIPS = [5, 10, 21, 42]; // 5k, 10k, half, full — race-distance quick-picks
const DISTANCE_MIN = 2;   // km — slider bounds
const DISTANCE_MAX = 42;  // up to a marathon loop for long-run prep
const TERRAINS: ElevationPref[] = ["flat", "rolling", "hilly"];
// How hard "somewhere new" penalises retreading recorded routes, on the same
// scale as rankCandidates' cost (fractional length error + half the overlap).
// 0.5 means a fully-retraced loop is set back about as much as being 50% off
// the requested distance — enough to reorder, not enough to promote a bad fit.
const NOVELTY_WEIGHT = 0.5;
// Clamp/round any km into the slider's whole-km range.
const clampKm = (km: number) => Math.min(DISTANCE_MAX, Math.max(DISTANCE_MIN, Math.round(km)));
// Selected candidate: solid sky, thick. Others: muted slate, thinner, semi-transparent.
const SELECTED_STYLE = { color: "#38bdf8", opacity: 1, weight: 6, dashed: false };
const OTHER_STYLE = { color: "#64748b", opacity: 0.6, weight: 4, dashed: false };

export function RouteFinderSheet({ location, onClose, onSelect, showToast, initialKm, isPremium = true, onPremiumRequired, onOpenPremium }: RouteFinderSheetProps) {
  const { t } = useTranslation();
  const [distance, setDistance] = useState(initialKm && initialKm > 0 ? String(clampKm(initialKm)) : "5");
  const [terrain, setTerrain] = useState<ElevationPref>("rolling");
  const [somewhereNew, setSomewhereNew] = useState(false);
  const [pickStart, setPickStart] = useState(false);
  const [customStart, setCustomStart] = useState<LatLng | null>(null);
  const [candidates, setCandidates] = useState<SuggestedRoute[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [taste, setTaste] = useState<RouteTaste | null>(null); // only ever set from a server report, never for premium
  const [tasteUsedUp, setTasteUsedUp] = useState(false);
  const [saved, setSaved] = useState<SavedRoute[]>([]);
  const seedBaseRef = useRef(0);
  const mountedRef = useRef(true);
  // Re-arm on mount, don't just disarm on unmount: StrictMode's dev-only
  // mount/unmount/remount would otherwise leave this false for the real mount,
  // so every post-await guard below bails and the spinner hangs forever — after
  // a quota unit has already been charged.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useDismissable(true, onClose);

  // Load the user's starred favourites once (best-effort; empty on failure).
  useEffect(() => { void listSavedRoutes().then(rows => { if (mountedRef.current) setSaved(rows); }); }, []);

  // Any input that changes what a generation would RETURN invalidates the results
  // on screen, or the sticky "Run this route" bar hands the tracker a stale loop.
  // Also rewinds the seed so the next ask is a genuine first generation.
  const resetResults = () => {
    setCandidates(null);
    setSelectedId(null);
    seedBaseRef.current = 0;
  };
  const changeDistance = (v: string) => { setDistance(v); resetResults(); };
  const changeTerrain = (v: ElevationPref) => { setTerrain(v); resetResults(); };
  const changeStart = (v: LatLng | null) => { setCustomStart(v); resetResults(); };

  const origin = customStart ?? location;
  const km = parseFloat(distance) || 0;
  // The slider works in whole km, clamped to its bounds (default 5).
  const sliderKm = Math.min(DISTANCE_MAX, Math.max(DISTANCE_MIN, Math.round(km) || 5));

  const generate = async (seedBase: number) => {
    if (!origin) { showToast?.(t("routeFinder.needLocation"), "err"); return; }
    if (!(km > 0)) return;
    setLoading(true);
    setCandidates(null);
    setSelectedId(null);
    track("route_suggested", {});
    const result = await routeSuggest({ lat: origin.lat, lng: origin.lng, km, elevation: terrain }, { seedBase });
    if (!mountedRef.current) return;
    if (result.status === "tasteUsedUp") {
      setLoading(false);
      setCandidates([]);
      setTaste(result.taste);
      setTasteUsedUp(true);
      return;
    }
    if (result.status === "premiumRequired" && !isPremium && onPremiumRequired) {
      setLoading(false);
      onPremiumRequired();
      return;
    }
    if (result.status !== "ok") {
      setLoading(false);
      setCandidates([]);
      // Distinct message per outcome instead of one catch-all: capped vs no loop
      // here vs a real fetch failure each tell the user something different.
      const key = result.status === "rateLimited" ? "routeFinder.rateLimit"
        : result.status === "premiumRequired" ? "premium.required"
        : result.status === "empty" ? "routeFinder.empty"
        : "routeFinder.none";
      showToast?.(t(key), "err");
      return;
    }
    if (!isPremium && result.taste) setTaste(result.taste);
    let routes = result.routes;
    if (somewhereNew) {
      // "Somewhere new": penalise loops that retrace recorded routes. Coordinates
      // never leave the device — the recorded traces are fetched and compared here.
      const recent = await getRecentRoutePoints(20);
      if (!mountedRef.current) return;
      const allHistory = recent.flat().filter(Boolean) as [number, number, number | null][];
      // Bound the O(points × history) scan to recorded points near the candidates
      // (most of a heavy user's history is elsewhere in town), so the main thread
      // isn't blocked after the network wait.
      const history = historyNearCandidates(allHistory, routes);
      if (history.length) {
        // Novelty is a PENALTY added to the server-side ranking cost, not a replacement:
        // sorting on novelty alone would promote a loop 30% off the requested distance.
        // Same shape as rankCandidates' cost (length error + overlap).
        routes = [...routes]
          .map(r => ({
            r,
            cost: (r.lengthErrorPct ?? 0) + (r.overlapPct ?? 0) * 0.5
              + overlapWithHistory(r.points, history) * NOVELTY_WEIGHT,
          }))
          .sort((a, b) => a.cost - b.cost)
          .map(x => x.r);
      }
    }
    setLoading(false);
    setCandidates(routes);
    setSelectedId(routes[0]!.id);
  };

  const onRegenerate = () => { seedBaseRef.current += 10; void generate(seedBaseRef.current); };
  // With results already on screen for these inputs, re-requesting seed 0 would
  // spend another daily generation on identical ORS geometry, so a repeat tap asks
  // for DIFFERENT loops. Any input change clears results and rewinds the seed (resetResults).
  const onGenerate = () => {
    if (candidates?.length) { onRegenerate(); return; }
    seedBaseRef.current = 0;
    void generate(0);
  };

  const selected = candidates?.find(c => c.id === selectedId) ?? null;

  const confirm = () => { if (selected) { onSelect(selected); onClose(); } };

  const onSave = async (route: SuggestedRoute) => {
    const row = await persistSavedRoute(route);
    if (!mountedRef.current) return;
    if (row) { setSaved(s => [row, ...s]); showToast?.(t("routeFinder.saved")); }
    else showToast?.(t("routeFinder.saveFailed"), "err");
  };

  const onDeleteSaved = async (id: string) => {
    const ok = await deleteSavedRoute(id);
    if (ok && mountedRef.current) setSaved(s => s.filter(r => r.id !== id));
  };

  // Editable saved-route title: responsive locally on each keystroke, persisted
  // on blur/Enter (the app's settings-field convention).
  const onEditSavedLabel = (id: string, label: string) =>
    setSaved(list => list.map(r => (r.id === id ? { ...r, label } : r)));
  const onCommitSavedLabel = (id: string, label: string) => {
    const trimmed = label.trim();
    setSaved(list => list.map(r => (r.id === id ? { ...r, label: trimmed } : r)));
    void renameSavedRoute(id, trimmed);
  };

  // Map guides: the candidate lines (selected highlighted), or a chosen favourite.
  // `id` makes each line tappable to select it; the selected one carries a
  // permanent tooltip with its distance + elevation.
  const guides: RouteGuide[] = (candidates ?? []).map(c => ({
    points: c.points,
    id: c.id,
    ...(c.id === selectedId ? SELECTED_STYLE : OTHER_STYLE),
    ...(c.id === selectedId
      ? { label: `${t("routeFinder.card.distance", { km: c.km.toFixed(1) })} · ${t("routeFinder.card.elevation", { m: c.elevation })}` }
      : {}),
  }));

  const onPick = (loc: LatLng) => {
    if (!pickStart) return;
    setCustomStart(loc);
    setPickStart(false);
  };

  return (
    <div className="fixed inset-0 bg-page z-[60] flex flex-col animate-slide-up">
      <header className="flex items-center justify-between px-4 border-b border-line-subtle"
        style={{ height: "calc(44px + var(--safe-top))", paddingTop: "var(--safe-top)" }}>
        <div className="flex items-center gap-1.5">
          <Search size={15} className="text-accent-fg" />
          <span className="text-sm font-semibold">{t("routeFinder.title")}</span>
        </div>
        <button onClick={onClose} aria-label={t("common.close")}
          className="text-fg-muted hover:text-fg p-1.5"><X size={18} /></button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="relative h-[38vh] min-h-[220px]">
          <RouteMap points={[]} interactive location={origin} guides={guides} fitGuides={!!candidates?.length}
            onGuidePick={pickStart ? undefined : setSelectedId}
            onPick={pickStart ? onPick : undefined} className="h-full w-full" style={{}} />
          {pickStart && (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 z-[1000] bg-page/85 text-fg-soft text-xs rounded-full px-3 py-1.5 border border-line">
              {t("routeFinder.pickStartHint")}
            </div>
          )}
        </div>

        <div className="p-4 space-y-4">
          <p className="text-xs text-fg-muted -mb-1">{t("routeFinder.subtitle")}</p>
          {!isPremium && tasteUsedUp && taste && (
            <Notice tone="info" live>
              <p>{t("routeFinder.taste.usedUp", { date: fmt.sht(taste.resetsOn) })}</p>
              {onOpenPremium && (
                <button onClick={onOpenPremium} className="mt-1.5 font-semibold underline underline-offset-2">
                  {t("routeFinder.taste.premiumLink")}
                </button>
              )}
            </Notice>
          )}
          {!isPremium && !tasteUsedUp && taste && (
            <p className="text-2xs text-fg-faint -mb-1" role="status">{t("routeFinder.taste.left", { count: taste.remaining })}</p>
          )}
          {/* Distance: a slider (touch-friendly, no keyboard) with preset quick-picks */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-xs text-fg-muted">{t("routeFinder.distance.label")}</p>
              <span className="text-base font-bold text-fg tabular-nums">{t("routeFinder.distance.chip", { km: sliderKm })}</span>
            </div>
            <input type="range" min={DISTANCE_MIN} max={DISTANCE_MAX} step={1} value={sliderKm}
              onChange={e => changeDistance(e.target.value)}
              className="w-full accent-accent" aria-label={t("routeFinder.distance.label")} />
            <div className="mt-2 flex flex-wrap gap-2">
              {DISTANCE_CHIPS.map(d => {
                const on = sliderKm === d;
                return (
                  <button key={d} onClick={() => changeDistance(String(d))}
                    className={"px-3 py-1 rounded-full text-xs font-semibold border " + (on
                      ? "bg-accent border-accent text-fg"
                      : "bg-surface border-line text-fg-subtle hover:border-line-hover")}>
                    {t("routeFinder.distance.chip", { km: d })}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Terrain */}
          <div>
            <p className="text-xs text-fg-muted mb-1.5">{t("routeFinder.terrain.label")}</p>
            <div className="flex gap-2">
              {TERRAINS.map(tr => {
                const on = terrain === tr;
                return (
                  <button key={tr} onClick={() => changeTerrain(tr)}
                    className={"flex-1 px-3 py-1.5 rounded-lg text-sm font-semibold border " + (on
                      ? "bg-raised border-accent-fg text-fg"
                      : "bg-surface border-line text-fg-subtle hover:border-line-hover")}>
                    {t("routeFinder.terrain." + tr)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Options: somewhere new + pick start */}
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setSomewhereNew(v => !v)} aria-pressed={somewhereNew}
              className={"flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border " + (somewhereNew
                ? "bg-info/20 border-info-bright text-info-fg-pale"
                : "bg-surface border-line text-fg-subtle hover:border-line-hover")}>
              <Sparkles size={13} />{t("routeFinder.somewhereNew")}
            </button>
            <button onClick={() => setPickStart(v => !v)} aria-pressed={pickStart}
              className={"flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border " + (pickStart || customStart
                ? "bg-info/20 border-info-bright text-info-fg-pale"
                : "bg-surface border-line text-fg-subtle hover:border-line-hover")}>
              <MapPin size={13} />{t("routeFinder.pickStart")}
            </button>
            {customStart && (
              <button onClick={() => changeStart(null)}
                className="px-3 py-1.5 rounded-full text-xs font-semibold border bg-surface border-line text-fg-muted hover:border-line-hover">
                {t("routeFinder.useMyLocation")}
              </button>
            )}
          </div>

          {/* Generate / regenerate */}
          <div className="flex gap-2">
            {/* One primary action, labelled for what it does: with results up it
                asks for different loops (onGenerate), which costs a generation, so
                it must not keep saying "find routes". */}
            <button onClick={onGenerate} disabled={loading || !(km > 0) || (!isPremium && tasteUsedUp)}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold bg-accent hover:bg-accent-strong text-fg disabled:opacity-50">
              {loading ? <Loader size={16} className="animate-spin" />
                : candidates?.length ? <RefreshCw size={16} /> : <Search size={16} />}
              {loading ? t("routeFinder.searching")
                : candidates?.length ? t("routeFinder.regenerate") : t("routeFinder.generate")}
            </button>
          </div>

          {/* Candidate cards */}
          {candidates && candidates.length > 0 && (
            <div className="space-y-2">
              {candidates.map((c, i) => {
                const on = c.id === selectedId;
                return (
                  <button key={c.id} onClick={() => setSelectedId(c.id)}
                    className={"w-full text-left rounded-xl border p-3 transition-colors " + (on
                      ? "bg-info/10 border-info-bright"
                      : "bg-surface border-line hover:border-line-hover")}>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-fg">
                        {t("routeFinder.card.candidate", { n: i + 1 })}
                      </span>
                      {on && <span className="flex items-center gap-1 text-2xs text-info-fg"><Check size={13} />{t("routeFinder.selected")}</span>}
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-sm text-fg-subtle">
                      <span className="font-semibold text-fg">{t("routeFinder.card.distance", { km: c.km.toFixed(1) })}</span>
                      <span className="text-fg-muted">{t("routeFinder.card.elevation", { m: c.elevation })}</span>
                      {c.character && <span className="text-fg-muted">{t("routeFinder.character." + c.character)}</span>}
                      <span className="ml-auto text-fg-faint hover:text-info-fg"
                        role="button" tabIndex={0} aria-label={t("routeFinder.save")}
                        onClick={e => { e.stopPropagation(); void onSave(c); }}
                        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); void onSave(c); } }}>
                        <Star size={16} />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Saved favourites */}
          {saved.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-fg-muted">{t("routeFinder.favorites")}</p>
              {saved.map(s => (
                <div key={s.id} className="flex items-center gap-2 rounded-xl border border-line bg-surface py-2 pl-3 pr-2">
                  <div className="flex-1 min-w-0">
                    <input value={s.label ?? ""}
                      onChange={e => onEditSavedLabel(s.id, e.target.value)}
                      onBlur={e => onCommitSavedLabel(s.id, e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                      placeholder={t("routeFinder.namePlaceholder")} aria-label={t("routeFinder.namePlaceholder")}
                      className="w-full bg-transparent text-sm font-semibold text-fg outline-none placeholder-fg-faint" />
                    <span className="text-xs text-fg-muted">
                      {t("routeFinder.card.distance", { km: s.km.toFixed(1) })} · {t("routeFinder.card.elevation", { m: s.elevation })}
                    </span>
                  </div>
                  <button onClick={() => { onSelect(s); onClose(); }} aria-label={t("routeFinder.confirm")}
                    className="p-1.5 text-info-bright hover:text-info-fg"><Play size={16} /></button>
                  <button onClick={() => onDeleteSaved(s.id)} aria-label={t("routeFinder.removeSaved")}
                    className="p-1.5 text-fg-faint hover:text-danger-fg"><Trash2 size={16} /></button>
                </div>
              ))}
            </div>
          )}

          {/* Safety framing — always visible, factual, not dismissable */}
          <p className="text-2xs leading-snug text-warn-fg-pale/90 bg-warn-bright/10 border border-warn-bright/20 rounded-xl px-3 py-2">
            {t("routeFinder.safety")}
          </p>
          <p className="text-2xs text-fg-faint leading-snug">{t("routeFinder.attribution")}</p>
        </div>
      </div>

      {/* Confirm bar */}
      {selected && (
        <div className="p-4 border-t border-line-subtle" style={{ paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
          <button onClick={confirm}
            className="w-full py-3.5 rounded-2xl text-base font-semibold bg-accent hover:bg-accent-strong text-fg">
            {t("routeFinder.confirm")}
          </button>
        </div>
      )}
    </div>
  );
}
