import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDismissable } from "../hooks/useDismissable";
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
  useDismissable(true, onClose);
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
    <div className="fixed inset-0 bg-scrim/70 z-50 flex items-end justify-center p-4 animate-overlay-fade" onClick={onClose}
      style={{ paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
      <div className="bg-surface rounded-2xl w-full max-w-lg border border-line overflow-hidden animate-slide-up" onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center px-4 py-3 border-b border-line">
          <p className="font-semibold text-sm">{t("settings.restore.title")}</p>
          <button onClick={onClose} aria-label={t("common.close")} className="text-fg-muted hover:text-fg text-lg leading-none px-1">x</button>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.restore.desc")}</p>
          <textarea value={text} onChange={e => { setText(e.target.value); setErr(""); }} rows={6}
            placeholder={t("settings.restore.placeholder")}
            className="w-full bg-page border border-line rounded-xl p-3 text-xs text-fg-subtle font-mono resize-none focus:outline-none focus:border-accent-fg"/>
          {err && <p className="text-xs text-danger-fg">{err}</p>}
          <button onClick={attempt} disabled={!text.trim()}
            className="w-full bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
            {t("settings.restore.submit")}
          </button>
        </div>
      </div>
    </div>
  );
}
