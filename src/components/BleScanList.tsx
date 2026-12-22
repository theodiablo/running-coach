import { useTranslation } from "react-i18next";
import { Bluetooth, Loader, Check } from "lucide-react";
import { HrSensorDisclosure } from "../modals/HrSensorDisclosure";
import type { useBlePairing } from "../hooks/useBlePairing";
import { Button } from "./ui/Button";
import { RowButton } from "./ui/RowButton";

// The scan button + result list, shared with the onboarding heart-rate step so
// both places pair a strap through the same disclosure-gated flow.
export function BleScanList({ pairing, pairedId }: { pairing: ReturnType<typeof useBlePairing>; pairedId?: string | undefined }) {
  const { t } = useTranslation();
  const { scanning, found, startScan, choose, showDisclosure, acceptDisclosure, cancelDisclosure } = pairing;
  return (
    <div className="space-y-2">
      <Button variant="secondary" fullWidth onClick={startScan} disabled={scanning}>
        {scanning ? <Loader size={15} className="animate-spin" /> : <Bluetooth size={15} />}
        {scanning ? t("settings.hrSensor.scanning") : t("settings.hrSensor.pair")}
      </Button>
      {found.map(d => (
        <RowButton key={d.id} variant="boxed" onClick={() => choose(d)}
          title={<span className="block truncate">{d.name}</span>}
          trailing={pairedId === d.id ? <Check size={15} className="text-ok-bright shrink-0" /> : null} />
      ))}
      {!scanning && !found.length && (
        <p className="text-xs text-fg-faint">{t("settings.hrSensor.pairHelp")}</p>
      )}
      {showDisclosure && <HrSensorDisclosure onAccept={acceptDisclosure} onCancel={cancelDisclosure} />}
    </div>
  );
}
