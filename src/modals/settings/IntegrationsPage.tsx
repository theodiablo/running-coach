import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";
import { ConnectionsCard } from "../../views/ConnectionsCard";
import { VendorGuides } from "./VendorGuides";
import { RunsWithSection } from "./RunsWithSection";
import { isNative } from "../../native";
import type { SettingsState } from "../../types";

// Integrations: everything that feeds runs or heart rate in from outside. Leads with one question
// (RunsWithSection); ConnectionsCard holds every source we can connect to, VendorGuides the ones we
// can only explain (Strava, Zepp). Home of file import (account admin, not the FAB's flow).
type IntegrationsPageProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
  showToast?: ((msg: string, type?: string) => void) | undefined;
  scanImportsNow?: (() => Promise<number>) | undefined;
  onImportFile?: (() => void) | undefined;
};

export function IntegrationsPage({ onImportFile, ...connectionProps }: IntegrationsPageProps) {
  const { t } = useTranslation();
  // The picker and the rows each hold their own copy of a source's state: a save in one remounts the other.
  const [rows, setRows] = useState(0);
  const [picker, setPicker] = useState(0);
  const { saveSettings } = connectionProps;
  const fileImport = onImportFile && (
        <div className="bg-surface rounded-2xl p-4 space-y-2">
          <p className="text-sm font-semibold text-fg-soft">{t("settings.importFile.title")}</p>
          <p className="text-xs text-fg-muted">{t("settings.importFile.subtitle")}</p>
          <button type="button" onClick={onImportFile}
            className="w-full py-2.5 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft flex items-center justify-center gap-2 transition-colors">
            <Upload size={15}/>{t("settings.importFile.cta")}
          </button>
        </div>
  );
  return (
    <>
      <RunsWithSection key={`p${picker}`} {...connectionProps} onImportFile={onImportFile} onChanged={() => setRows(n => n + 1)}/>
      {/* On the web a file import works for every watch, so it leads; the shells lead with what connects on the phone. */}
      {!isNative && fileImport}
      <ConnectionsCard key={rows} {...connectionProps} saveSettings={s => { saveSettings(s); setPicker(n => n + 1); }}/>
      {isNative && fileImport}
      <VendorGuides onImportFile={onImportFile}/>
    </>
  );
}
