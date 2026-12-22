import { useTranslation } from "react-i18next";
import { BellRing } from "lucide-react";
import { SessionReminderDisclosure } from "../modals/SessionReminderDisclosure";
import { useStretchReminders } from "../hooks/useSessionReminders";
import { ToggleSwitch } from "./ToggleSwitch";
import type { SettingsState } from "../types";

type StretchReminderRowProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
};

// Offered on the stretch sheet after a long run: "remind me tomorrow morning". Off until turned on.
export function StretchReminderRow({ settings, saveSettings }: StretchReminderRowProps) {
  const { t } = useTranslation();
  const { checked, denied, muted, showDisclosure, onToggle, accept, cancel } = useStretchReminders(settings, saveSettings, "sheet");
  return (
    <div className="bg-surface rounded-xl px-3 py-2.5 space-y-2">
      <div className="flex items-center gap-3">
        <BellRing size={16} className="text-accent-fg shrink-0"/>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-fg-soft">{t("stretch.remind.offer")}</p>
          <p className="text-xs text-fg-muted mt-0.5">{t("stretch.remind.offerDesc")}</p>
        </div>
        <ToggleSwitch on={checked} onToggle={onToggle} label={t("stretch.remind.offer")}/>
      </div>
      {denied && <p className="text-xs text-warn-fg leading-snug">{t("reminders.settings.denied")}</p>}
      {muted && <p className="text-xs text-warn-fg leading-snug">{t("stretch.remind.muted")}</p>}
      {showDisclosure && <SessionReminderDisclosure kind="stretch" onCancel={cancel} onAccept={accept}/>}
    </div>
  );
}
