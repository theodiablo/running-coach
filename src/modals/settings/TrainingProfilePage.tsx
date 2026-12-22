import { useState } from "react";
import type { ReminderContext } from "../../utils/sessionReminders";
import { useTranslation, Trans } from "react-i18next";
import { Card } from "../../components/ui/Card";
import { INPUT_CLS, USER_CONTEXT_MAX_CHARS, USER_CONTEXT_WARN_CHARS, USER_CONTEXT_NOTICE_CHARS } from "../../constants";
import { HRZones } from "../../views/HRZones";
import { SessionRemindersCard } from "../../components/SessionRemindersCard";
import { ToggleSwitch } from "../../components/ToggleSwitch";
import type { Plan, SettingsState, UserContextState } from "../../types";

// Training Profile: what the coach and the plan reason about — your heart-rate
// profile and the standing notes the coach carries between chats. Identity and
// app-level preferences live on Account instead.
type TrainingProfilePageProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
  userContext: UserContextState;
  saveUserContext: (context: UserContextState) => void;
  onOpenCoach?: (() => void) | undefined;
  plan?: Plan | null | undefined;
  reminderCtx?: ReminderContext | undefined;
};

export function TrainingProfilePage({ settings, saveSettings, userContext, saveUserContext, onOpenCoach, plan, reminderCtx }: TrainingProfilePageProps) {
  const { t } = useTranslation();
  const sourceMemory = userContext?.notes || "";
  const [memorySource, setMemorySource] = useState(sourceMemory);
  const [memory, setMemory] = useState(sourceMemory);
  if (sourceMemory !== memorySource) {
    setMemorySource(sourceMemory);
    setMemory(sourceMemory);
  }
  // Auto-save on blur — no Save button (matches the HR fields above).
  const commitMemory = () => {
    const notes = memory.slice(0, USER_CONTEXT_MAX_CHARS);
    if (notes !== (userContext?.notes || "")) saveUserContext({ ...(userContext || {}), notes });
  };

  return (
    <>
      <Card>
        <HRZones settings={settings} saveSettings={saveSettings}/>
      </Card>

      <SessionRemindersCard settings={settings} saveSettings={saveSettings} plan={plan ?? null} reminderCtx={reminderCtx}/>

      <Card className="space-y-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-fg-soft">{t("stretch.settings.title")}</p>
        {([["stretchSuggest", "suggest"], ["stretchVoice", "voice"]] as const).map(([key, copy]) => {
          const on = settings[key] !== false;
          return (
            <div key={key} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm text-fg-soft">{t(`stretch.settings.${copy}`)}</p>
                <p className="text-xs text-fg-muted mt-0.5">{t(`stretch.settings.${copy}Desc`)}</p>
              </div>
              <ToggleSwitch on={on} onToggle={() => saveSettings({ ...settings, [key]: !on })} label={t(`stretch.settings.${copy}`)}/>
            </div>
          );
        })}
      </Card>

      <Card className="space-y-3">
        <div>
          <p className="text-sm font-semibold text-fg-soft">{t("settings.memory.title")}</p>
          <p className="text-xs text-fg-muted mt-1">{t("settings.memory.desc")}</p>
        </div>
        <textarea value={memory} maxLength={USER_CONTEXT_MAX_CHARS} rows={6}
          onChange={e => setMemory(e.target.value)} onBlur={commitMemory}
          placeholder={t("settings.memory.placeholder")}
          className={INPUT_CLS + " resize-none leading-relaxed"}/>
        <div className="flex items-center justify-between gap-3 text-xs">
          <p className="text-fg-faint">
            <Trans i18nKey="settings.memory.footer" components={{
              link: onOpenCoach
                ? <button type="button" onClick={onOpenCoach}
                    className="text-accent-fg hover:text-accent-fg-soft underline underline-offset-2"/>
                : <span/>,
            }}/>
          </p>
          <p className={memory.length >= USER_CONTEXT_NOTICE_CHARS ? "text-danger-fg" : memory.length >= USER_CONTEXT_WARN_CHARS ? "text-warn-bright" : "text-fg-faint"}>
            {memory.length} / {USER_CONTEXT_MAX_CHARS}
          </p>
        </div>
      </Card>
    </>
  );
}
