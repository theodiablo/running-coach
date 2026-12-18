import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Bluetooth, Loader, RefreshCw, Trash2, ChevronDown, Smartphone } from "lucide-react";
import { isNative, isAndroid } from "../native";
import { healthConnectSource } from "../hr/healthconnect";
import { healthKitSource } from "../hr/healthkit";
import { connectHealthConnect } from "../health/connect";
import { getPairedDevice, forgetPairedDevice } from "../hr/device";
import { useBlePairing } from "../hooks/useBlePairing";
import { BleScanList } from "../components/BleScanList";
import { importProviders, healthStoreProviderIds, providerEnabledInSettings } from "../imports/registry";
import { cachedCloudStatus, refreshCloudStatus, setCloudStatus } from "../imports/cloudStatus";
import { ProviderLogo } from "../components/ProviderLogo";
import { isWatchDebugEnabled, setWatchDebug } from "../watch/scanLog";
import { fileShellReport } from "../diag/shellLog";
import { setGeoDebug } from "../geo/trackLog";
import { WatchSyncLog } from "./WatchSyncLog";
import { TrackDiagLog } from "./TrackDiagLog";
import { BetaBadge } from "../components/BetaBadge";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { PLAY_STORE_URL, APP_STORE_URL, TESTFLIGHT_BETA_URL } from "../constants";
import type { ImportProvider } from "../imports/types";
import type { HrMethod, SettingsState } from "../types";
import { track } from "../telemetry";

// ── Connections & sync ──────────────────────────────────────────────────────
// The ONE settings card for every external source of runs or HR: BLE sensor row, one health-store row
// (current platform only) with sub-toggles, cloud provider rows. Web collapses native-only rows into an
// "in the mobile app" pointer. Presentation merge only; settings keys unchanged.

type ConnectionsProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
  showToast?: (msg: string, type?: string) => void;
  // Manual wider-window scan across all providers — returns how many runs it found.
  scanImportsNow?: () => Promise<number>;
};

// Where is a provider's synced enable-flag? Health-store providers share settings.watchImport (one
// platform-neutral preference); newer ones use the settings.imports map. Reads go through
// providerEnabledInSettings (registry.ts), shared with the scan gate in RunningCoach so they can't drift.
type ImportsFlags = Record<string, boolean>;
function withProviderEnabled(settings: SettingsState, id: string, on: boolean): SettingsState {
  if (healthStoreProviderIds.has(id)) return { ...settings, watchImport: on };
  return { ...settings, imports: { ...(settings.imports as ImportsFlags | undefined), [id]: on } };
}

// Collapsible help (settings configure, they don't lecture). Exported for the vendor guides.
// `label` is REQUIRED and must name what it explains ("How Polar works", not "How it works"): several
// of these stack a few pixels apart and identical labels can't be told apart.
export function HowItWorks({ label, icon, onOpen, children }: { label: string; icon?: React.ReactNode; onOpen?: () => void; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => { if (!open) onOpen?.(); setOpen(o => !o); }} aria-expanded={open}
        className={icon ? "w-full flex items-center gap-2.5 text-sm text-fg-soft hover:text-fg text-left" : "flex items-center gap-1 text-xs text-fg-muted hover:text-fg-subtle"}>
        {icon}
        {icon ? <span className="flex-1">{label}</span> : <ChevronDown size={13} className={"transition-transform " + (open ? "rotate-180" : "")} />}
        {icon ? <ChevronDown size={15} className={"text-fg-muted transition-transform " + (open ? "rotate-180" : "")} /> : label}
      </button>
      {open && <div className="mt-2 space-y-2 text-xs text-fg-faint">{children}</div>}
    </div>
  );
}

function RowShell({ icon, label, status, control }: { icon: React.ReactNode; label: string; status?: string; control?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="text-accent-fg shrink-0 flex">{icon}</span>
        <div className="min-w-0">
          <p className="text-sm text-fg-soft">{label}</p>
          {status && <p className="text-xs text-fg-faint truncate">{status}</p>}
        </div>
      </div>
      {control}
    </div>
  );
}

function CheckingSpinner() {
  return <Loader size={15} className="animate-spin text-fg-faint shrink-0" aria-hidden="true" />;
}

// A heart-rate source is also an answer to the tracker's "track your heart
// rate?" prompt, so choosing one clears the opt-out that prompt can set —
// otherwise a runner who once tapped "don't record" is never asked again even
// after pairing a strap. Off never sets it: only the prompt itself opts out.
function withHrMethod(settings: SettingsState, m: HrMethod): SettingsState {
  return { ...settings, hrMethod: m, ...(m === "off" ? {} : { hrOptOut: false }) };
}

// ── Bluetooth heart-rate sensor (live HR during runs) ───────────────────────
function BleRow({ settings, saveSettings, showToast }: ConnectionsProps) {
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
      // Pairing IS choosing this as the HR source (it replaces a health-store
      // method — hrMethod is single-select by design: one HR source per run).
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

  const forget = () => {
    forgetPairedDevice();
    track("integration_disconnected", { provider: "ble" });
    setPaired(null);
    if (settings.hrMethod === "bluetooth") setMethod("off");
  };

  return (
    <div className="space-y-2">
      <RowShell
        icon={<ProviderLogo id="bluetooth" label={t("settings.connections.ble.label")} />}
        label={t("settings.connections.ble.label")}
        status={paired ? paired.name : t("settings.connections.notSetUp")}
        control={<ToggleSwitch on={on} onToggle={toggle} label={t("settings.connections.ble.label")} />}
      />
      {paired && (
        <div className="flex items-center justify-between gap-2 bg-raised/60 rounded-xl px-3 py-2">
          <span className="flex items-center gap-2 text-sm text-fg-soft min-w-0">
            <Bluetooth size={14} className="text-info-bright shrink-0" />
            <span className="truncate">{paired.name}</span>
          </span>
          <span className="flex items-center gap-3 shrink-0">
            <button type="button" onClick={() => { setSetupOpen(true); startScan(); }}
              className="text-xs text-fg-muted hover:text-fg-soft">{t("settings.hrSensor.pairAnother")}</button>
            <button type="button" onClick={forget} aria-label={t("settings.hrSensor.forgetAria")}
              className="text-fg-muted hover:text-danger-fg"><Trash2 size={15} /></button>
          </span>
        </div>
      )}
      {setupOpen && <BleScanList pairing={pairing} pairedId={paired?.id} />}
    </div>
  );
}

// The tracker's "don't record heart rate" is otherwise a one-way door: it sets
// settings.hrOptOut, which silences every future prompt on every device, and
// nothing else ever writes it back. This row is where it comes undone, question included.
function HrOptOutRow({ settings, saveSettings }: ConnectionsProps) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between gap-3 bg-warn/10 border border-warn/25 rounded-xl px-3 py-2">
      <p className="text-xs text-warn-fg-pale min-w-0">{t("settings.connections.hrOptOut.note")}</p>
      <button type="button" onClick={() => saveSettings({ ...settings, hrOptOut: false, hrSetupAsked: false })}
        className="text-xs font-semibold text-amber-100 hover:text-fg underline underline-offset-2 shrink-0">
        {t("settings.connections.hrOptOut.undo")}
      </button>
    </div>
  );
}

// ── Phone health store (Health Connect / Apple Health) ──────────────────────
// One row, one OS grant, two per-feature toggles. The platform decides which store renders; a synced
// hrMethod naming the other platform's store degrades to "off" here.
function HealthStoreRow({ settings, saveSettings, showToast, scanImportsNow }: ConnectionsProps) {
  const { t } = useTranslation();
  const storeMethod: HrMethod = isAndroid ? "healthconnect" : "healthkit";
  const storeLabel = t(isAndroid ? "settings.connections.store.labelHc" : "settings.connections.store.labelHk");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  // Per-feature grant state (null = still checking). Health Connect can grant
  // partially; HealthKit's single sheet covers both (and never reveals reads —
  // the markers are the completed-flow signal, see src/hr/healthkit.ts).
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

  // Reconnect an already-connected store: re-run the grant and auto-enable any
  // feature it newly authorizes (the fix for a broader grant silently leaving
  // watch-import off), then scan if watch import just came on.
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

  return (
    <div className="space-y-2 pt-3 border-t border-line/60">
      <RowShell
        icon={<ProviderLogo id={storeMethod} label={storeLabel} />}
        label={storeLabel}
        status={t(connected ? "settings.connections.connected" : checking ? "settings.connections.checking" : "settings.connections.notSetUp")}
        control={checking ? <CheckingSpinner /> : connected ? (
          <button type="button" onClick={() => { void reconnect(); }} disabled={busy}
            aria-label={t("settings.connections.reconnect")}
            className="text-xs text-fg-muted hover:text-fg-soft disabled:opacity-50 shrink-0">
            {busy ? <Loader size={14} className="animate-spin" /> : t("settings.connections.reconnect")}
          </button>
        ) : (
          <button type="button" onClick={connectFirstTime} disabled={busy}
            className="px-3 py-2 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft flex items-center justify-center gap-2 disabled:opacity-50 shrink-0">
            {busy && <Loader size={14} className="animate-spin" />}
            {t("settings.connections.connectBtn")}
          </button>
        )}
      />
      {connected && (
        <div className="space-y-3 bg-raised/40 rounded-xl px-3 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-fg-soft">{t("settings.connections.store.hrToggle")}</p>
              <p className="text-xs text-fg-faint">{t("settings.connections.store.hrToggleDesc")}</p>
            </div>
            <ToggleSwitch on={hrOn} onToggle={() => { void toggleHr(); }} label={t("settings.connections.store.hrToggle")} disabled={busy} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-fg-soft">{t("settings.connections.store.watchToggle")}</p>
              <p className="text-xs text-fg-faint">{t("settings.connections.store.watchToggleDesc")}</p>
            </div>
            <ToggleSwitch on={watchOn} onToggle={() => { void toggleWatch(); }} label={t("settings.connections.store.watchToggle")} disabled={busy} />
          </div>
          {watchOn && (
            <button type="button" onClick={scanOlder} disabled={scanning}
              className="w-full py-2 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft flex items-center justify-center gap-2 disabled:opacity-50">
              {scanning ? <Loader size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              {t("settings.integrations.scan30")}
            </button>
          )}
        </div>
      )}
      {/* Which watches this store actually covers — row help, same shape as the
          cloud rows below. It used to live in the card-level footnote, where it
          read as an answer to whatever row happened to sit above it. */}
      <div className="pl-[42px]">
        <HowItWorks label={t("settings.connections.howItWorksNamed", { name: storeLabel })} onOpen={() => track("integration_help_opened", { provider: storeMethod })}>
          <p>{t(isAndroid ? "settings.integrations.providers.healthconnect.help" : "settings.integrations.providers.healthkit.help")}</p>
        </HowItWorks>
      </div>
    </div>
  );
}

// ── Cloud providers (Polar and Suunto today; COROS on the same seam) ─────────
function CloudRow({ provider, settings, saveSettings, showToast, scanImportsNow }: ConnectionsProps & { provider: ImportProvider }) {
  const { t } = useTranslation();
  // Seeded from the last answer so the row paints settled; the server check below still wins.
  const [connected, setConnected] = useState<boolean | null>(() => cachedCloudStatus(provider.id));
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  // Live progress of this provider's sync (the first-connect backfill can run
  // for a while) — null when idle. Fed by the id-scoped rc-cloud-sync-progress
  // events the provider's scan dispatches.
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
    // A native OAuth return completes out-of-band (deep link, RunningCoach exchange): refresh this row when
    // it lands. The event detail carries the provider id so only the matching row reacts (Polar, Suunto and
    // COROS share this seam).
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

  // A cloud provider is cursor-based, not windowed: the server decides what's
  // new from its own watermark and the `days` option is ignored entirely. So
  // this row must not promise "last 30 days" — during a first-connect backfill
  // it's reaching years back, and a workout older than the window imports fine.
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

  return (
    <div className="space-y-2 pt-3 border-t border-line/60">
      <RowShell
        icon={<ProviderLogo id={provider.id} label={label} />}
        label={label}
        status={syncCount != null
          ? t("settings.integrations.syncProgress", { count: syncCount })
          : t(on ? "settings.connections.connected" : connected === null ? "settings.connections.checking" : "settings.connections.notSetUp")}
        control={connected === null ? <CheckingSpinner /> : on ? (
          <button type="button" onClick={turnOff}
            className="text-xs text-fg-muted hover:text-fg-soft shrink-0">{t("settings.integrations.turnOff")}</button>
        ) : (
          <button type="button" onClick={connect} disabled={busy}
            className="px-3 py-2 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft flex items-center justify-center gap-2 disabled:opacity-50 shrink-0">
            {busy && <Loader size={14} className="animate-spin" />}
            {t("settings.connections.connectBtn")}
          </button>
        )}
      />
      {on && (
        <button type="button" onClick={syncNow} disabled={scanning}
          className="w-full py-2 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft flex items-center justify-center gap-2 disabled:opacity-50">
          {scanning ? <Loader size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          {t("settings.integrations.syncNow")}
        </button>
      )}
      {/* Named after the provider and indented under its row, so it can't be
          mistaken for the card's own "How it works" disclosure just below. */}
      {help && !on && connected !== null && (
        <div className="pl-[42px]">
          <HowItWorks label={t("settings.connections.howItWorksNamed", { name: label })} onOpen={() => track("integration_help_opened", { provider: provider.id })}><p>{help}</p></HowItWorks>
        </div>
      )}
    </div>
  );
}

// ── Web pointer to the mobile apps ───────────────────────────────────────────
// The sensor + health-store rows are native-only; on web they collapse into
// this single pointer instead of rendering as disabled controls. Plain <a>
// links — this is the web build, no Capacitor browser concerns.
function MobileAppPointer() {
  const { t } = useTranslation();
  const iosUrl = APP_STORE_URL || TESTFLIGHT_BETA_URL;
  return (
    <div className="space-y-2 pt-3 border-t border-line/60">
      <RowShell
        icon={<span className="w-8 h-8 rounded-lg bg-raised flex items-center justify-center"><Smartphone size={16} /></span>}
        label={t("settings.connections.mobile.title")}
      />
      {/* Full paragraph, NOT RowShell's one-line truncating status slot: this
          copy names the supported watches (Garmin/Zepp via Health Connect,
          Apple Watch via Apple Health) — it's the install pitch, don't cut it. */}
      <p className="text-xs text-fg-faint">{t("settings.connections.mobile.desc")}</p>
      <div className="grid grid-cols-2 gap-2">
        <a href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer"
          className="py-2.5 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft text-center">
          {t("settings.connections.mobile.android")}
        </a>
        <a href={iosUrl} target="_blank" rel="noopener noreferrer"
          className="py-2.5 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft text-center">
          {t("settings.connections.mobile.ios")}
        </a>
      </div>
    </div>
  );
}

export function ConnectionsCard(props: ConnectionsProps) {
  const { t } = useTranslation();
  const { settings, showToast } = props;
  // isAvailable is a config check, synchronous for every cloud provider today: render the rows on
  // the first paint, and only fall back to awaiting a provider that answers with a promise.
  const [cloudProviders, setCloudProviders] = useState<ImportProvider[]>(() =>
    importProviders.filter(p => p.kind === "cloud" && p.connect && p.isAvailable() === true));
  // Hidden developer sync-log: tap the section title 5× to toggle it (moved
  // here from the old Integrations section — same key, same behaviour).
  const [debug, setDebug] = useState(isWatchDebugEnabled());
  const tapsRef = useRef(0);
  // Both flags move together, here and nowhere else. The panels used to clear
  // one each on their own Hide button, which left the card seeded from the watch
  // flag while `fileShellReport`'s gate (the geo flag) was off — an open panel
  // whose Send button could only ever fail.
  const armDeveloperLogs = (on: boolean) => {
    setWatchDebug(on);
    setGeoDebug(on); // arms GPS tracking logging too (off = no cost on normal runs)
    setDebug(on);
  };
  const revealTap = () => {
    tapsRef.current += 1;
    if (tapsRef.current < 5) return;
    tapsRef.current = 0;
    const next = !isWatchDebugEnabled();
    armDeveloperLogs(next);
    // File immediately on enabling: the native shell log is always recording, so there is usually a report
    // worth having, and nothing else files one except the Send button, which needs a press.
    if (next) void fileShellReport("manual: developer logs enabled").catch(() => {});
    showToast?.(next ? "Developer logs enabled" : "Developer logs hidden");
  };

  useEffect(() => {
    let cancelled = false;
    const cloud = importProviders.filter(p => p.kind === "cloud" && p.connect);
    if (cloud.every(p => typeof p.isAvailable() === "boolean")) return;
    Promise.all(cloud.map(p => Promise.resolve(p.isAvailable()).catch(() => false)))
      .then(ok => { if (!cancelled) setCloudProviders(cloud.filter((_, i) => ok[i])); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="bg-surface rounded-2xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <p onClick={revealTap} className="text-sm font-semibold text-fg-soft select-none">{t("settings.connections.title")}</p>
        <BetaBadge label={t("settings.newBeta")} />
      </div>
      <p className="text-xs text-fg-muted -mt-1">{t("settings.connections.subtitle")}</p>

      {isNative && settings.hrOptOut && (settings.hrMethod || "off") === "off" && <HrOptOutRow {...props} />}
      {isNative && <BleRow {...props} />}
      {isNative && <HealthStoreRow {...props} />}
      {cloudProviders.map(p => <CloudRow key={p.id} provider={p} {...props} />)}
      {!isNative && <MobileAppPointer />}

      {/* Card-level footnote: caveats that apply to EVERY row above, so it is
          labelled for the card, not "How it works" (which a reader lands on
          right after a row's own help and reasonably takes for more of it). */}
      <HowItWorks label={t("settings.connections.aboutLabel")}>
        <p>{t("settings.connections.betaNote")}</p>
        {isNative && <p>{t("settings.connections.help.oneHrSource")}</p>}
        <p>{t("settings.connections.help.hrEditable")}</p>
      </HowItWorks>

      {debug && <WatchSyncLog onHide={() => armDeveloperLogs(false)} />}
      {debug && isNative && <TrackDiagLog onHide={() => armDeveloperLogs(false)} />}
    </div>
  );
}
