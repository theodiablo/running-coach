import { useTranslation } from "react-i18next";
import { Card } from "./ui/Card";
import { BellRing } from "lucide-react";
import { isNative } from "../native";
import { SessionReminderDisclosure } from "../modals/SessionReminderDisclosure";
import { useSessionReminders } from "../hooks/useSessionReminders";
import { ToggleSwitch } from "./ToggleSwitch";
import type { SettingsState } from "../types";

type OnboardingReminderRowProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
};

// Offered once, where the plan has just been built; off until the runner turns it on. Shells only: a browser has no reminders.
export function OnboardingReminderRow({ settings, saveSettings }: OnboardingReminderRowProps) {
  const { t } = useTranslation();
  const { checked, denied, muted, showDisclosure, onToggle, accept, cancel } = useSessionReminders(settings, saveSettings, "onboarding");
  if (!isNative) return null;
  return (
    <Card className="space-y-2 text-left">
      <div className="flex items-center gap-3">
        <BellRing size={16} className="text-accent-fg shrink-0"/>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{t("reminders.onboarding.title")}</p>
          <p className="text-xs text-fg-muted mt-0.5">{t("reminders.onboarding.body")}</p>
        </div>
        <ToggleSwitch on={checked} onToggle={onToggle} label={t("reminders.onboarding.title")}/>
      </div>
      {denied && <p className="text-xs text-warn-fg leading-snug">{t("reminders.settings.denied")}</p>}
      {muted && <p className="text-xs text-warn-fg leading-snug">{t("reminders.settings.muted")}</p>}
      {showDisclosure && <SessionReminderDisclosure onCancel={cancel} onAccept={accept}/>}
    </Card>
  );
}
