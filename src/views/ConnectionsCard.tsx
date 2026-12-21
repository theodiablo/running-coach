import { useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Bluetooth, Loader, RefreshCw, Trash2, ChevronDown, Smartphone } from "lucide-react";
import { isNative, isAndroid } from "../native";
import { useBleSensor, useHealthStore, useCloudConnection, useCloudProviders } from "../hooks/useConnections";
import type { ConnectionHostProps } from "../hooks/useConnections";
import { BleScanList } from "../components/BleScanList";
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
import { track } from "../telemetry";

// ── Connections & sync ──────────────────────────────────────────────────────
// The ONE settings card for every external source of runs or HR: BLE sensor row, one health-store row
// (current platform only) with sub-toggles, cloud provider rows. Web collapses native-only rows into an
// "in the mobile app" pointer. Connect logic: hooks/useConnections.ts, shared with the picker.

type ConnectionsProps = ConnectionHostProps;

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

// ── Bluetooth heart-rate sensor (live HR during runs) ───────────────────────
function BleRow(props: ConnectionsProps) {
  const { t } = useTranslation();
  const { paired, on, setupOpen, pairing, toggle, pairAnother, forget } = useBleSensor(props);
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
            <button type="button" onClick={pairAnother}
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
        className="text-xs font-semibold text-warn-fg-pale hover:text-fg underline underline-offset-2 shrink-0">
        {t("settings.connections.hrOptOut.undo")}
      </button>
    </div>
  );
}

// One row, one OS grant, two per-feature toggles. The platform decides which store renders; a synced
// hrMethod naming the other platform's store degrades to "off" here.
function HealthStoreRow(props: ConnectionsProps) {
  const { t } = useTranslation();
  const { storeMethod, storeLabel, busy, scanning, connected, checking, hrOn, watchOn, connectFirstTime, reconnect, toggleHr, toggleWatch, scanOlder } = useHealthStore(props);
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

// ── Cloud providers (Polar, Suunto, Garmin; COROS on the same seam) ──────────
function CloudRow({ provider, ...props }: ConnectionsProps & { provider: ImportProvider }) {
  const { t } = useTranslation();
  const { connected, busy, scanning, syncCount, on, label, help, connect, turnOff, syncNow } = useCloudConnection(provider, props);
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
  const cloudProviders = useCloudProviders();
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
