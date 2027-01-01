import { useTranslation } from "react-i18next";
import { Card } from "./ui/Card";
import { BellRing } from "lucide-react";
import { isAndroid, isIos, isNative } from "../native";
import { widgetSupported } from "../widget/homeWidget";
import { INPUT_CLS, LABEL_CLS } from "../constants";
import { fmt, ymd } from "../utils/format";
import { DEFAULT_REMINDER_PREFS, nextReminderPreview, type ReminderContext } from "../utils/sessionReminders";
import { ladderSince } from "../notify/sessionReminders";
import { useSessionReminders, useStretchReminders } from "../hooks/useSessionReminders";
import { SessionReminderDisclosure } from "../modals/SessionReminderDisclosure";
import type { Plan, SettingsState } from "../types";
import { useNow } from "../hooks/useNow";

type SessionRemindersCardProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
  plan: Plan | null;
  // What the scheduler is given, so the preview matches what will fire.
  reminderCtx?: ReminderContext | undefined;
};

// The Notifications card: a switch per kind the runner can turn off here (docs/motivation.md). Shells only: absent on
// web, where there is nothing to turn on. The preference is synced; the OS grant is
// per-device, so enabling on a second phone re-runs the disclosure and the prompt there.
export function SessionRemindersCard({ settings, saveSettings, plan, reminderCtx }: SessionRemindersCardProps) {
  const { t } = useTranslation();
  const { prefs, on, checked, denied, muted, showDisclosure, onToggle, accept, cancel } = useSessionReminders(settings, saveSettings, "settings");
  const stretch = useStretchReminders(settings, saveSettings, "settings");
  const now = useNow();
  if (!isNative) return null;

  const preview = on ? nextReminderPreview(plan, prefs, new Date(now), { ...reminderCtx, since: ladderSince() }) : null;

  // Sessions ahead but nothing queued: the reminders went quiet (docs/reminders.md, "The ladder").
  // From the day after tomorrow: a nearer session's reminder may simply have fired already.
  const soon = ymd(new Date(now + 2 * 86400000));
  const paused = on && !preview && !!plan?.weeks?.some(w => w.sessions.some(s => s.date >= soon && !s.done && !s.skipped));

  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-2">
        <BellRing size={16} className="text-accent-fg flex-shrink-0 mt-0.5"/>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-fg-soft">{t("reminders.settings.title")}</p>
          <p className="text-xs text-fg-muted mt-1">{t("reminders.settings.subtitle")}</p>
        </div>
      </div>

      <label className="flex items-center justify-between gap-3 cursor-pointer">
        <span className="min-w-0">
          <span className="block text-sm text-fg-subtle">{t("reminders.settings.toggle")}</span>
          <span className="block text-xs text-fg-muted mt-0.5">{t("reminders.settings.toggleDesc")}</span>
        </span>
        <input type="checkbox" checked={checked} onChange={onToggle}
          className="w-4 h-4 accent-accent flex-shrink-0"/>
      </label>

      {muted && (
        <p className="text-xs text-warn-fg leading-snug">{t("reminders.settings.muted")}</p>
      )}

      {denied && (
        <p className="text-xs text-warn-fg leading-snug">{t("reminders.settings.denied")}</p>
      )}

      {on && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLS} htmlFor="reminder-time">{t("reminders.settings.time")}</label>
              <input id="reminder-time" type="time" value={prefs.time} className={INPUT_CLS}
                onChange={e => saveSettings({ ...settings, reminderTime: e.target.value || DEFAULT_REMINDER_PREFS.time })}/>
            </div>
            <div>
              <label className={LABEL_CLS} htmlFor="reminder-lead">{t("reminders.settings.lead")}</label>
              <select id="reminder-lead" value={String(prefs.leadDays)} className={INPUT_CLS}
                onChange={e => saveSettings({ ...settings, reminderLeadDays: e.target.value === "0" ? 0 : 1 })}>
                <option value="1">{t("reminders.settings.leadEveningBefore")}</option>
                <option value="0">{t("reminders.settings.leadMorningOf")}</option>
              </select>
            </div>
          </div>
          <p className="text-xs text-fg-faint">
            {preview
              ? t("reminders.settings.nextUp", {when: fmt.sht(ymd(preview)) + " · " + prefs.time})
              : t(paused ? "reminders.settings.paused" : "reminders.settings.nonePlanned")}
          </p>
          <p className="text-xs text-fg-faint">
            {t("reminders.settings.checkins")}{isAndroid ? " " + t("reminders.settings.checkinsAndroid") : ""}
          </p>
        </>
      )}

      <label className="flex items-center justify-between gap-3 cursor-pointer border-t border-line-subtle pt-3">
        <span className="min-w-0">
          <span className="block text-sm text-fg-subtle">{t("stretch.remind.toggle")}</span>
          <span className="block text-xs text-fg-muted mt-0.5">{t("stretch.remind.toggleDesc")}</span>
        </span>
        <input type="checkbox" checked={stretch.checked} onChange={stretch.onToggle}
          className="w-4 h-4 accent-accent flex-shrink-0"/>
      </label>
      {stretch.denied && <p className="text-xs text-warn-fg leading-snug">{t("reminders.settings.denied")}</p>}
      {stretch.muted && <p className="text-xs text-warn-fg leading-snug">{t("stretch.remind.muted")}</p>}

      {widgetSupported && <p className="text-xs text-fg-faint">{t(isIos ? "settings.widget.reminderNoteIos" : "settings.widget.reminderNote")}</p>}

      {showDisclosure && (
        <SessionReminderDisclosure onCancel={cancel} onAccept={accept}/>
      )}
      {stretch.showDisclosure && (
        <SessionReminderDisclosure kind="stretch" onCancel={stretch.cancel} onAccept={stretch.accept}/>
      )}
    </Card>
  );
}
