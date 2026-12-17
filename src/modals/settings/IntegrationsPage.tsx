import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";
import { ConnectionsCard } from "../../views/ConnectionsCard";
import { VendorGuides } from "./VendorGuides";
import { isNative } from "../../native";
import type { SettingsState } from "../../types";

// Integrations: everything that feeds runs or heart rate in from outside.
// ConnectionsCard holds sources we can connect to; VendorGuides covers ones we can only
// explain (Strava, Zepp). Home of file import (account admin, not the FAB's flow); the
// entry point is the card below, since collapsed vendor guides made it feel missing.
type IntegrationsPageProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
  showToast?: (msg: string, type?: string) => void;
  scanImportsNow?: () => Promise<number>;
  onImportFile?: () => void;
};

export function IntegrationsPage({ onImportFile, ...connectionProps }: IntegrationsPageProps) {
  const { t } = useTranslation();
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
      {/* On the web a file import works for every watch, so it leads; the shells lead with what connects on the phone. */}
      {!isNative && fileImport}
      <ConnectionsCard {...connectionProps}/>
      {isNative && fileImport}
      <VendorGuides onImportFile={onImportFile}/>
    </>
  );
}
