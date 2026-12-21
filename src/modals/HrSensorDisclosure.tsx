import { useTranslation, Trans } from "react-i18next";
import { HeartPulse } from "lucide-react";
import { PRIVACY_URL } from "../constants";
import { PermissionPrimerButtons } from "../components/ModalPrimitives";
import { Modal } from "../components/ui/Modal";
import { BetaBadge } from "../components/BetaBadge";

type HrSensorDisclosureProps = { onAccept: () => void; onCancel: () => void };

// Prominent disclosure shown before the first Bluetooth permission prompt when
// pairing a heart-rate sensor (native shell). Mirrors BgLocationDisclosure: the
// user accepts in-app, then the OS dialog gates the actual BLUETOOTH_SCAN/CONNECT
// grant. Gated once per install in SettingsModal via HR_BLE_DISCLOSED_KEY.
export function HrSensorDisclosure({ onAccept, onCancel }: HrSensorDisclosureProps) {
  const { t } = useTranslation();
  return (
    <Modal onClose={onCancel} label={t("settings.hrDisclosure.title")} width="lg" padding="none" spacing="none">
      <div className="px-4 py-3 border-b border-line flex items-center gap-2">
        <HeartPulse size={16} className="text-accent-fg" />
        <p className="font-semibold text-sm">{t("settings.hrDisclosure.title")}</p>
        <BetaBadge label={t("settings.newBeta")} />
      </div>
      <div className="p-4 space-y-3 text-sm text-fg-subtle">
        <div className="rounded-xl border border-warn-bright/30 bg-warn-bright/10 px-3 py-2 text-xs leading-snug text-warn-fg-pale">
          {t("settings.hrDisclosure.warning")}
        </div>
        <p>
          <Trans i18nKey="settings.hrDisclosure.intro" components={{ bold: <strong /> }} />
        </p>
        <ul className="list-disc pl-5 space-y-1 text-sm text-fg-muted">
          <li><Trans i18nKey="settings.hrDisclosure.bullet1" components={{ bold: <strong /> }} /></li>
          <li>{t("settings.hrDisclosure.bullet2")}</li>
          <li>{t("settings.hrDisclosure.bullet3")}</li>
        </ul>
        <p className="text-sm text-fg-muted">
          <Trans
            i18nKey="settings.hrDisclosure.policy"
            components={{
              link: (
                <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer"
                  className="text-accent-fg underline" />
              ),
            }}
          />
        </p>
        <PermissionPrimerButtons cancelLabel={t("common.notNow")} acceptLabel={t("settings.hrDisclosure.accept")}
          onCancel={onCancel} onAccept={onAccept} />
      </div>
    </Modal>
  );
}
