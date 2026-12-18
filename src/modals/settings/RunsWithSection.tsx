import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, Loader } from "lucide-react";
import { isAndroid, isIos, isNative } from "../../native";
import { RunsWithPicker } from "../../components/RunsWithPicker";
import { BleScanList } from "../../components/BleScanList";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { useBleSensor, useCloudConnection, useCloudProviders, useHealthStore } from "../../hooks/useConnections";
import type { ConnectionHostProps } from "../../hooks/useConnections";
import { recommendedPath } from "../../utils/runsWith";
import type { RunsWithPath, RunsWithPlatform } from "../../utils/runsWith";
import { APP_STORE_URL, PLAY_STORE_URL, TESTFLIGHT_BETA_URL } from "../../constants";
import type { ImportProvider } from "../../imports/types";
import type { RunsWith, WatchBrand } from "../../types";

const PLATFORM: RunsWithPlatform = isAndroid ? "android" : isIos ? "ios" : "web";

const Done = ({ children }: { children: string }) => (
  <p className="flex items-center gap-1.5 text-xs font-semibold text-ok-fg"><Check size={14}/>{children}</p>
);

// Each action mounts only for the path recommended, and runs the hook the matching ConnectionsCard row runs.
function CloudAction({ provider, ...host }: ConnectionHostProps & { provider: ImportProvider }) {
  const { t } = useTranslation();
  const { connected, busy, on, label, connect } = useCloudConnection(provider, host);
  if (on) return <Done>{t("settings.connections.connected")}</Done>;
  return (
    <Button fullWidth disabled={busy || connected === null} onClick={connect}>
      {(busy || connected === null) && <Loader size={14} className="animate-spin"/>}{t("runsWith.connect", { name: label })}
    </Button>
  );
}

function HealthStoreAction(host: ConnectionHostProps) {
  const { t } = useTranslation();
  const { storeLabel, busy, connected, checking, connectFirstTime } = useHealthStore(host);
  if (connected) return <Done>{t("settings.connections.connected")}</Done>;
  return (
    <Button fullWidth disabled={busy || checking} onClick={() => { void connectFirstTime(); }}>
      {(busy || checking) && <Loader size={14} className="animate-spin"/>}{t("runsWith.connect", { name: storeLabel })}
    </Button>
  );
}

function BleAction(host: ConnectionHostProps) {
  const { t } = useTranslation();
  const { paired, on, setupOpen, pairing, toggle } = useBleSensor(host);
  if (on && paired) return <Done>{t("onboarding.hr.sensorPaired", { name: paired.name })}</Done>;
  return (
    <div className="space-y-2">
      {!setupOpen && <Button fullWidth onClick={toggle}>{t("runsWith.pairStrap")}</Button>}
      {setupOpen && <BleScanList pairing={pairing} pairedId={paired?.id}/>}
    </div>
  );
}

function StoreLinks() {
  const { t } = useTranslation();
  const cls = "py-2.5 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft text-center";
  return (
    <div className="grid grid-cols-2 gap-2">
      <a href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer" className={cls}>{t("settings.connections.mobile.android")}</a>
      <a href={APP_STORE_URL || TESTFLIGHT_BETA_URL} target="_blank" rel="noopener noreferrer" className={cls}>{t("settings.connections.mobile.ios")}</a>
    </div>
  );
}

function sentence(path: RunsWithPath, brand: WatchBrand | undefined, t: TFunction) {
  switch (path.kind) {
    case "nothing": return t("runsWith.paths.nothing");
    case "cloud": return t("runsWith.paths.cloud", { name: t(`runsWith.brands.${path.provider}`) });
    case "healthStore": return t(isAndroid ? "runsWith.paths.storeAndroid" : "runsWith.paths.storeIos");
    case "ble": return t("runsWith.paths.ble");
    case "fileImport": return t(brand === "other" ? "runsWith.paths.fileOther" : "runsWith.paths.file", { name: t(`runsWith.brands.${brand ?? "other"}`) })
      + (path.guide ? " " + t("runsWith.paths.guideBelow") : "");
    case "getTheApp": return t(path.need === "ble" ? "runsWith.paths.appBle" : "runsWith.paths.appIphone");
  }
}

type RunsWithSectionProps = ConnectionHostProps & { onImportFile?: () => void; onChanged?: () => void };

// Top of Settings → Integrations: the answer, and the single path it points to. The rows below stay as "everything else".
export function RunsWithSection({ onImportFile, onChanged, ...props }: RunsWithSectionProps) {
  const { t } = useTranslation();
  const { settings, saveSettings } = props;
  const providers = useCloudProviders();
  const answer = settings.runsWith;
  const brand = answer === "watch" ? settings.watchBrand : undefined;
  const [editing, setEditing] = useState(!answer || (answer === "watch" && !brand));

  const path = answer ? recommendedPath(answer, brand, PLATFORM, new Set(providers.map(p => p.id))) : null;
  // A connect that lands from here must reach the rows below, which hold their own copy of its state.
  const host: ConnectionHostProps = { ...props, saveSettings: s => { saveSettings(s); onChanged?.(); } };

  const answered = (a: RunsWith, b?: WatchBrand) => {
    saveSettings({ ...settings, runsWith: a, watchBrand: b });
    setEditing(false);
  };
  const label = !answer ? "" : answer === "watch" && brand
    ? (brand === "apple" ? t("runsWith.brands.apple") : brand === "other" ? t("runsWith.answers.watch.title") : t("runsWith.watchOf", { brand: t(`runsWith.brands.${brand}`) }))
    : t(`runsWith.answers.${answer}.title`);
  const provider = path?.kind === "cloud" ? providers.find(p => p.id === path.provider) : undefined;

  return (
    <Card className="space-y-3">
      <div>
        <p className="text-sm font-semibold text-fg-soft">{t("runsWith.title")}</p>
        {editing && <p className="text-xs text-fg-muted mt-1">{t("runsWith.subtitle")}</p>}
      </div>
      {editing ? (
        <RunsWithPicker answer={answer} brand={brand} from="integrations" onAnswer={answered}/>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-fg-soft min-w-0">{label}</p>
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>{t("runsWith.change")}</Button>
        </div>
      )}
      {!editing && path && (
        <div className="space-y-2.5 pt-3 border-t border-line/60">
          <p className="text-xs text-fg-muted leading-snug">{sentence(path, brand, t)}</p>
          {path.kind === "cloud" && provider && <CloudAction provider={provider} {...host}/>}
          {path.kind === "healthStore" && isNative && <HealthStoreAction {...host}/>}
          {path.kind === "ble" && isNative && <BleAction {...host}/>}
          {path.kind === "fileImport" && onImportFile && <Button variant="secondary" fullWidth onClick={onImportFile}>{t("settings.importFile.cta")}</Button>}
          {path.kind === "getTheApp" && !isNative && <StoreLinks/>}
        </div>
      )}
    </Card>
  );
}
