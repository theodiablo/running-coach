import { useTranslation } from "react-i18next";
import { Bluetooth, Loader, Check } from "lucide-react";
import { HrSensorDisclosure } from "../modals/HrSensorDisclosure";
import type { useBlePairing } from "../hooks/useBlePairing";

// The scan button + result list, shared with the onboarding heart-rate step so
// both places pair a strap through the same disclosure-gated flow.
export function BleScanList({ pairing, pairedId }: { pairing: ReturnType<typeof useBlePairing>; pairedId?: string | undefined }) {
  const { t } = useTranslation();
  const { scanning, found, startScan, choose, showDisclosure, acceptDisclosure, cancelDisclosure } = pairing;
  return (
    <div className="space-y-2">
      <button type="button" onClick={startScan} disabled={scanning}
        className="w-full py-2.5 rounded-xl text-sm font-semibold bg-raised hover:bg-raised-hover text-fg-soft flex items-center justify-center gap-2 disabled:opacity-50">
        {scanning ? <Loader size={15} className="animate-spin" /> : <Bluetooth size={15} />}
        {scanning ? t("settings.hrSensor.scanning") : t("settings.hrSensor.pair")}
      </button>
      {found.map(d => (
        <button key={d.id} type="button" onClick={() => choose(d)}
          className="w-full flex items-center justify-between gap-2 bg-raised/60 hover:bg-raised rounded-xl px-3 py-2 text-sm text-fg-soft">
          <span className="truncate">{d.name}</span>
          {pairedId === d.id && <Check size={15} className="text-ok-bright shrink-0" />}
        </button>
      ))}
      {!scanning && !found.length && (
        <p className="text-xs text-fg-faint">{t("settings.hrSensor.pairHelp")}</p>
      )}
      {showDisclosure && <HrSensorDisclosure onAccept={acceptDisclosure} onCancel={cancelDisclosure} />}
    </div>
  );
}
