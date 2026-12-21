import { useTranslation } from "react-i18next";
import { Card } from "../../components/ui/Card";
import { Upload } from "lucide-react";
import { isNative, isAndroid } from "../../native";
import { HowItWorks } from "../../views/ConnectionsCard";
import { garminEnabled } from "../../imports/providers/garmin";
import { ProviderLogo } from "../../components/ProviderLogo";
import { track } from "../../telemetry";

// Vendors we can't connect to, explained rather than integrated: Strava's API bans AI use of its
// data (docs/health-integrations.md), Zepp has no indie cloud API. Garmin's guide only shows in a build
// without its cloud import. All work via a file export/import (past runs) or the vendor app writing
// to the platform health store (new runs).
const guideVendors = (garminConnects: boolean) =>
  (["strava", "zepp", "garmin"] as const).filter(v => v !== "garmin" || !garminConnects);

export function VendorGuides({ onImportFile, garminConnects = garminEnabled }: { onImportFile?: (() => void) | undefined; garminConnects?: boolean | undefined }) {
  const { t } = useTranslation();
  // Which health store the "new runs" half should name. On web there is no
  // store to talk about — the mobile-app pointer above covers that.
  const syncKey = !isNative ? "syncWeb" : isAndroid ? "syncAndroid" : "syncIos";

  return (
    <Card className="space-y-3">
      <p className="text-sm font-semibold text-fg-soft">{t(garminConnects ? "settings.guides.titleNoGarmin" : "settings.guides.title")}</p>
      <p className="text-xs text-fg-muted -mt-1">{t("settings.guides.subtitle")}</p>

      {guideVendors(garminConnects).map(v => (
        <div key={v} className="pt-3 border-t border-line/60">
          <HowItWorks label={t(`settings.guides.${v}.title`)} icon={<ProviderLogo id={v} label={v}/>} onOpen={() => track("vendor_guide_opened", { vendor: v })}>
            <p className="text-fg-muted font-medium">{t("settings.guides.pastRuns")}</p>
            <p>{t(`settings.guides.${v}.history`)}</p>
            {onImportFile && (
              <button type="button" onClick={onImportFile}
                className="w-full mt-1 py-2 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft flex items-center justify-center gap-2 transition-colors">
                <Upload size={15}/>{t("settings.guides.importCta")}
              </button>
            )}
            <p className="text-fg-muted font-medium pt-1">{t("settings.guides.newRuns")}</p>
            <p>{t(`settings.guides.${v}.${syncKey}`)}</p>
          </HowItWorks>
        </div>
      ))}

      <p className="text-xs text-fg-faint pt-1">{t("settings.guides.recordNote")}</p>
    </Card>
  );
}
