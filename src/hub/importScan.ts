import type { TFunction } from "i18next";
import { dismissAll } from "../utils/backDismiss";
import { fmt } from "../utils/format";
import { WATCH_AUTO_SCAN_COOLDOWN_MS } from "../watch/import";
import { scanAllProviders, providerEnabledInSettings, commitCloudScans, cloudBackfillPending, scanSourceId } from "../imports/registry";
import { persistImportedRoutes } from "../imports/persistRoutes";
import type { Run, SettingsState, ToastAction } from "../types";
import type { RunPrefill } from "../utils/runPrefill";

type Cell<T> = { get: () => T; set: (v: T) => void };
export type ScanOpts = { days?: number; manual?: boolean };

// The import scanner (src/imports/registry.ts) behind the boot / foreground / Settings scans,
// built each render so it closes over fresh state; the hub points `checkWatchRef` at it.
// Not a hook: it sits after the hub's loading early return, and the state cells are the hub's refs.
export function makeScanImports({ t, autoShown, lastScan, getRuns, getSettings, showToast, goLog, offeredSession, addRuns, goToRuns }: {
  t: TFunction;
  autoShown: Cell<boolean>;
  lastScan: Cell<number>;
  getRuns: () => Run[];
  getSettings: () => SettingsState;
  showToast: (msg: string, type?: string, action?: ToastAction) => void;
  goLog: (prefill?: RunPrefill) => void;
  offeredSession: (run: Partial<Run>) => object;
  addRuns: (rs: Partial<Run>[]) => Run[];
  goToRuns: (ids: string[], label: string) => void;
}) {
  const scanImports = async ({ days, manual = false }: { days?: number; manual?: boolean } = {}) => {
    // The once-per-session gate exists to keep health-store round-trips quiet;
    // a cloud backfill mid-flight (more history behind the page cap) is exempt
    // so it can continue on later foreground scans. The cooldown still applies.
    if (!manual && ((autoShown.get() && !cloudBackfillPending()) || Date.now() - lastScan.get() < WATCH_AUTO_SCAN_COOLDOWN_MS)) return 0;
    lastScan.set(Date.now());
    const scanned = await scanAllProviders(getRuns(), {
      ...(days ? { days } : {}),
      trigger: manual ? "manual" : "auto", // diagnostics label for the sync-log
      // The synced preference gates the health-store providers (watchImport is
      // shared by Health Connect and HealthKit); providers only check
      // device-local state (grant markers) themselves.
      enabled: p => providerEnabledInSettings(getSettings(), p.id) || !p.connect,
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
    if (!manual) autoShown.set(true);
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
      const r = found[0]!;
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
          void commitCloudScans();
          // Jump to History and flag the freshly imported runs as "New".
          goVia(() => goToRuns(added.map(a => a.id).filter((id): id is string => !!id), t("progress.history.newBadge")));
        } });
    }
    return found.length;
  };

  return scanImports;
}
