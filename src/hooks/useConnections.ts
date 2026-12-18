import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { isAndroid } from "../native";
import { healthConnectSource } from "../hr/healthconnect";
import { healthKitSource } from "../hr/healthkit";
import { connectHealthConnect } from "../health/connect";
import { getPairedDevice, forgetPairedDevice } from "../hr/device";
import { useBlePairing } from "./useBlePairing";
import { importProviders, healthStoreProviderIds, providerEnabledInSettings } from "../imports/registry";
import { cachedCloudStatus, refreshCloudStatus, setCloudStatus } from "../imports/cloudStatus";
import type { ImportProvider } from "../imports/types";
import type { HrMethod, SettingsState } from "../types";
import { track } from "../telemetry";

// The connect/disconnect logic behind each Settings → Integrations row, so the row and the
// "What do you run with?" picker's primary button perform the SAME action (docs/health-integrations.md).

export type ConnectionHostProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
  showToast?: (msg: string, type?: string) => void;
  // Manual wider-window scan across all providers — returns how many runs it found.
  scanImportsNow?: () => Promise<number>;
};

// Health-store providers share settings.watchImport (one platform-neutral preference); newer ones use settings.imports.
type ImportsFlags = Record<string, boolean>;
export function withProviderEnabled(settings: SettingsState, id: string, on: boolean): SettingsState {
  if (healthStoreProviderIds.has(id)) return { ...settings, watchImport: on };
  return { ...settings, imports: { ...(settings.imports as ImportsFlags | undefined), [id]: on } };
}

// A heart-rate source is also an answer to the tracker's "track your heart rate?" prompt, so choosing one
// clears the opt-out that prompt can set. Off never sets it: only the prompt itself opts out.
export function withHrMethod(settings: SettingsState, m: HrMethod): SettingsState {
  return { ...settings, hrMethod: m, ...(m === "off" ? {} : { hrOptOut: false }) };
}

// isAvailable is a config check, synchronous for every cloud provider today: paint on the first render,
// and only fall back to awaiting a provider that answers with a promise.
export function useCloudProviders(): ImportProvider[] {
  const [cloudProviders, setCloudProviders] = useState<ImportProvider[]>(() =>
    importProviders.filter(p => p.kind === "cloud" && p.connect && p.isAvailable() === true));
  useEffect(() => {
    let cancelled = false;
    const cloud = importProviders.filter(p => p.kind === "cloud" && p.connect);
    if (cloud.every(p => typeof p.isAvailable() === "boolean")) return;
    Promise.all(cloud.map(p => Promise.resolve(p.isAvailable()).catch(() => false)))
      .then(ok => { if (!cancelled) setCloudProviders(cloud.filter((_, i) => ok[i])); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return cloudProviders;
}

// ── Bluetooth heart-rate sensor (live HR during runs) ───────────────────────
export function useBleSensor({ settings, saveSettings, showToast }: ConnectionHostProps) {
  const { t } = useTranslation();
  const [paired, setPaired] = useState(() => getPairedDevice());
  const [setupOpen, setSetupOpen] = useState(false);
  const on = settings.hrMethod === "bluetooth" && !!paired;

  const setMethod = (m: HrMethod) => saveSettings(withHrMethod(settings, m));

  const pairing = useBlePairing({
    showToast,
    onPaired: d => {
      setPaired(d);
      setSetupOpen(false);
      // Pairing IS choosing this as the HR source (hrMethod is single-select by design: one HR source per run).
      setMethod("bluetooth");
      showToast?.(t("settings.hrSensor.paired", { name: d.name }));
    },
  });
  const { startScan } = pairing;

  const toggle = () => {
    if (on) { setMethod("off"); setSetupOpen(false); return; }
    if (paired) { setMethod("bluetooth"); return; }
    setSetupOpen(true);
    startScan();
  };

  const pairAnother = () => { setSetupOpen(true); startScan(); };

  const forget = () => {
    forgetPairedDevice();
    track("integration_disconnected", { provider: "ble" });
    setPaired(null);
    if (settings.hrMethod === "bluetooth") setMethod("off");
  };

  return { paired, on, setupOpen, pairing, toggle, pairAnother, forget };
}

// ── Phone health store (Health Connect / Apple Health) ──────────────────────
export function useHealthStore({ settings, saveSettings, showToast, scanImportsNow }: ConnectionHostProps) {
  const { t } = useTranslation();
  const storeMethod: HrMethod = isAndroid ? "healthconnect" : "healthkit";
  const storeLabel = t(isAndroid ? "settings.connections.store.labelHc" : "settings.connections.store.labelHk");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  // Per-feature grant state (null = still checking). Health Connect can grant partially; HealthKit's single
  // sheet covers both (and never reveals reads: the markers are the completed-flow signal, src/hr/healthkit.ts).
  const [hrGranted, setHrGranted] = useState<boolean | null>(null);
  const [watchGranted, setWatchGranted] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    const src = isAndroid ? healthConnectSource : healthKitSource;
    src.checkPermissions().then(ok => { if (!cancelled) setHrGranted(ok); }).catch(() => { if (!cancelled) setHrGranted(false); });
    const provider = importProviders.find(p => healthStoreProviderIds.has(p.id) && p.id === (isAndroid ? "healthconnect" : "healthkit"));
    Promise.resolve(provider?.isConnected ? provider.isConnected() : false)
      .then(ok => { if (!cancelled) setWatchGranted(!!ok); })
      .catch(() => { if (!cancelled) setWatchGranted(false); });
    return () => { cancelled = true; };
  }, []);

  const connected = !!hrGranted || !!watchGranted;
  const checking = !connected && (hrGranted === null || watchGranted === null);
  const hrOn = settings.hrMethod === storeMethod;
  const watchOn = !!settings.watchImport;

  // One consent screen for everything read from the store. On a fresh grant, switch the features on
  // (that is what "connect my watch" means) EXCEPT the HR method when another source is already configured
  // (BLE strap or synced method): replacing an explicit choice needs an explicit tap.
  const doConnect = async (first = false): Promise<{ hr: boolean; watch: boolean }> => {
    setBusy(true);
    try {
      if (isAndroid) {
        const grant = await connectHealthConnect();
        if (grant.availability === "NotSupported") {
          showToast?.(t("settings.hrSensor.hcNotSupported"), "err");
          if (first) track("integration_connect", { provider: storeMethod, outcome: "failed" });
          return { hr: false, watch: false };
        }
        setHrGranted(grant.heartRate);
        setWatchGranted(grant.activity);
        if (first) track("integration_connect", { provider: storeMethod, outcome: grant.heartRate || grant.activity ? "connected" : grant.availability === "NotInstalled" ? "failed" : "cancelled" });
        if (!grant.heartRate && !grant.activity) {
          showToast?.(
            grant.availability === "NotInstalled" ? t("settings.hrSensor.hcInstall") : t("settings.integrations.accessDenied"),
            "err");
        }
        return { hr: grant.heartRate, watch: grant.activity };
      }
      if (!(await healthKitSource.isAvailable())) {
        showToast?.(t("settings.hrSensor.hkNotSupported"), "err");
        if (first) track("integration_connect", { provider: storeMethod, outcome: "failed" });
        return { hr: false, watch: false };
      }
      const ok = await healthKitSource.requestPermissions();
      if (first) track("integration_connect", { provider: storeMethod, outcome: ok ? "connected" : "cancelled" });
      setHrGranted(ok);
      setWatchGranted(ok);
      if (!ok) showToast?.(t("settings.hrSensor.hkDenied"), "err");
      return { hr: ok, watch: ok };
    } catch {
      showToast?.(t(isAndroid ? "settings.hrSensor.hcOpenFailed" : "settings.hrSensor.hkOpenFailed"), "err");
      if (first) track("integration_connect", { provider: storeMethod, outcome: "failed" });
      return { hr: false, watch: false };
    } finally {
      setBusy(false);
    }
  };

  const scanNow = () => {
    scanImportsNow?.().then(n => { if (!n) showToast?.(t("settings.integrations.noNewRuns")); }).catch(() => {});
  };

  // Enable a feature only when THIS grant newly authorized it (`prev` is the state before the grant), so
  // re-authorizing never flips a toggle the user switched off. HR also needs no configured HR source
  // (never silently replaces a BLE strap or a synced method).
  const applyGrant = (prev: { hr: boolean; watch: boolean }, grant: { hr: boolean; watch: boolean }): boolean => {
    let next = settings;
    if (grant.watch && !prev.watch) next = withProviderEnabled(next, isAndroid ? "healthconnect" : "healthkit", true);
    if (grant.hr && !prev.hr && (settings.hrMethod || "off") === "off") next = withHrMethod(next, storeMethod);
    if (next !== settings) { saveSettings(next); return true; }
    return false;
  };

  const connectFirstTime = async () => {
    const grant = await doConnect(true);
    if (!grant.hr && !grant.watch) return;
    applyGrant({ hr: false, watch: false }, grant);
    showToast?.(t("settings.integrations.connectSuccess"));
    if (grant.watch) scanNow();
  };

  // Reconnect an already-connected store: re-run the grant and auto-enable any feature it newly authorizes,
  // then scan if watch import just came on.
  const reconnect = async () => {
    const prev = { hr: !!hrGranted, watch: !!watchGranted };
    const grant = await doConnect();
    if (applyGrant(prev, grant) && grant.watch && !prev.watch) scanNow();
  };

  const toggleHr = async () => {
    if (hrOn) { saveSettings({ ...settings, hrMethod: "off" }); return; }
    if (!hrGranted) {
      const grant = await doConnect();
      if (!grant.hr) return;
    }
    saveSettings(withHrMethod(settings, storeMethod));
  };

  const toggleWatch = async () => {
    if (watchOn) { saveSettings({ ...settings, watchImport: false }); track("watch_import_toggled", { on: false }); return; }
    if (!watchGranted) {
      const grant = await doConnect();
      if (!grant.watch) return;
    }
    saveSettings({ ...settings, watchImport: true });
    track("watch_import_toggled", { on: true });
    scanNow();
  };

  const scanOlder = async () => {
    if (!scanImportsNow) return;
    setScanning(true);
    try {
      const n = await scanImportsNow();
      if (!n) showToast?.(t("settings.integrations.noRuns30"));
    } catch {
      showToast?.(t("settings.integrations.scanFailed"), "err");
    } finally {
      setScanning(false);
    }
  };

  return { storeMethod, storeLabel, busy, scanning, connected, checking, hrOn, watchOn, connectFirstTime, reconnect, toggleHr, toggleWatch, scanOlder };
}

// ── Cloud providers (Polar, Suunto, Garmin; COROS on the same seam) ──────────
export function useCloudConnection(provider: ImportProvider, { settings, saveSettings, showToast, scanImportsNow }: ConnectionHostProps) {
  const { t } = useTranslation();
  // Seeded from the last answer so the row paints settled; the server check below still wins.
  const [connected, setConnected] = useState<boolean | null>(() => cachedCloudStatus(provider.id));
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  // Live progress of this provider's sync (the first-connect backfill can run for a while), null when idle.
  const [syncCount, setSyncCount] = useState<number | null>(null);

  useEffect(() => {
    const onProgress = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string; fetched?: number; done?: boolean }>).detail;
      if (d?.id !== provider.id) return;
      setSyncCount(d.done ? null : (d.fetched ?? 0));
    };
    window.addEventListener("rc-cloud-sync-progress", onProgress);
    return () => window.removeEventListener("rc-cloud-sync-progress", onProgress);
  }, [provider]);

  useEffect(() => {
    let cancelled = false;
    refreshCloudStatus(provider)
      .then(ok => { if (!cancelled) setConnected(ok); })
      .catch(() => { if (!cancelled) setConnected(c => c ?? false); });
    // A native OAuth return completes out-of-band (deep link, RunningCoach exchange): refresh when it lands.
    // The detail carries the provider id so only the matching row reacts.
    const onDone = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (!cancelled && id === provider.id) { setCloudStatus(provider.id, true); setConnected(true); track("integration_connect", { provider: provider.id, outcome: "connected" }); }
    };
    window.addEventListener("rc-cloud-connected", onDone);
    return () => { cancelled = true; window.removeEventListener("rc-cloud-connected", onDone); };
  }, [provider]);

  const on = providerEnabledInSettings(settings, provider.id) && !!connected;
  const label = t(`settings.integrations.providers.${provider.id}.label`, { defaultValue: provider.label });
  const help = t(`settings.integrations.providers.${provider.id}.help`, { defaultValue: provider.help || "" });

  const connect = async () => {
    setBusy(true);
    try {
      // connect() resolving false means authorization was refused in place. "pending" means the flow left for
      // the system browser; the outcome arrives via rc-cloud-connected (no toast now). A WEB redirect provider
      // returns a never-settling promise, so the spinner rides into the redirect.
      const res = provider.connect ? await provider.connect() : false;
      if (res === "pending") return;
      setConnected(res);
      setCloudStatus(provider.id, res);
      track("integration_connect", { provider: provider.id, outcome: res ? "connected" : "cancelled" });
      if (res) {
        saveSettings(withProviderEnabled(settings, provider.id, true));
        showToast?.(t("settings.integrations.connectSuccess"));
        // Instant payoff: scan straight away for anything already waiting.
        scanImportsNow?.().then(n => { if (!n) showToast?.(t("settings.integrations.noNewRuns")); }).catch(() => {});
      } else {
        showToast?.(t("settings.integrations.accessDenied"), "err");
      }
    } catch {
      showToast?.(t("settings.integrations.connectFailed"), "err");
      track("integration_connect", { provider: provider.id, outcome: "failed" });
    } finally {
      setBusy(false);
    }
  };

  const turnOff = () => {
    saveSettings(withProviderEnabled(settings, provider.id, false));
    setConnected(false);
    setCloudStatus(provider.id, false);
    provider.disconnect?.();
    track("integration_disconnected", { provider: provider.id });
  };

  // A cloud provider is cursor-based, not windowed: the server decides what's new from its own watermark, so
  // this must not promise "last 30 days" (a first-connect backfill reaches years back).
  const syncNow = async () => {
    if (!scanImportsNow) return;
    setScanning(true);
    try {
      const n = await scanImportsNow();
      if (!n) showToast?.(t("settings.integrations.noNewRuns"));
    } catch {
      showToast?.(t("settings.integrations.scanFailed"), "err");
    } finally {
      setScanning(false);
    }
  };

  return { connected, busy, scanning, syncCount, on, label, help, connect, turnOff, syncNow };
}
