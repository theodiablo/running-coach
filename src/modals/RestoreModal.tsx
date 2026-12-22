import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelSheet } from "../components/ui/PanelSheet";
import { Button } from "../components/ui/Button";
import type { Plan, RouteBackup, Run, SettingsState, UserContextState } from "../types";
import type { StretchLogEntry } from "../utils/stretchSuggest";

type BackupPayload = {
  runs?: Run[] | undefined;
  plan?: Plan | null | undefined;
  settings?: Partial<SettingsState> | undefined;
  routes?: RouteBackup[] | undefined;
  userContext?: UserContextState | undefined;
  stretchLog?: StretchLogEntry[] | undefined;
};

type RestoreModalProps = { onRestore: (payload: BackupPayload) => void; onClose: () => void };

export function RestoreModal({onRestore, onClose}: RestoreModalProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [err,  setErr]  = useState("");
  const attempt = () => {
    try {
      const d = JSON.parse(text.trim()) as BackupPayload;
      if (!d.runs && !d.plan && !d.userContext) { setErr(t("settings.restore.invalidBackup")); return; }
      onRestore(d); onClose();
    } catch { setErr(t("settings.restore.invalidJson")); }
  };
  return (
    <PanelSheet title={t("settings.restore.title")} spacing="loose" onClose={onClose}>
      <p className="text-xs text-fg-muted">{t("settings.restore.desc")}</p>
      <textarea value={text} onChange={e => { setText(e.target.value); setErr(""); }} rows={6}
        placeholder={t("settings.restore.placeholder")}
        className="w-full bg-page border border-line rounded-xl p-3 text-xs text-fg-subtle font-mono resize-none focus:outline-none focus:border-accent-fg"/>
      {err && <p className="text-xs text-danger-fg">{err}</p>}
      <Button fullWidth onClick={attempt} disabled={!text.trim()}>{t("settings.restore.submit")}</Button>
    </PanelSheet>
  );
}
