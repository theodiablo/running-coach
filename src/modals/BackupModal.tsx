import { useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useDismissable } from "../hooks/useDismissable";
import { Download } from "lucide-react";
import { ymd } from "../utils/format";
import { Button } from "../components/ui/Button";

type BackupData = {
  runs?: unknown[] | undefined;
  plan?: unknown | undefined;
  userContext?: { notes?: string } | undefined;
  routes?: unknown[] | undefined;
  [key: string]: unknown;
};

type BackupModalProps = { data: BackupData; onClose: () => void };

export function BackupModal({data, onClose}: BackupModalProps) {
  const { t } = useTranslation();
  useDismissable(true, onClose);
  const [copied, setCopied] = useState(false);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const json  = JSON.stringify(data, null, 2);

  const tryDownload = () => {
    const url   = URL.createObjectURL(new Blob([json], {type:"application/json"}));
    const fname = "running-coach-" + ymd(new Date()) + ".json";
    const a     = Object.assign(document.createElement("a"), {href: url, download: fname});
    document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 500);
  };

  const copyJSON = () => {
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(json).then(done).catch(() => {
        if (taRef.current) { taRef.current.select(); document.execCommand("copy"); done(); }
      });
    } else {
      if (taRef.current) { taRef.current.select(); document.execCommand("copy"); done(); }
    }
  };

  return (
    <div className="fixed inset-0 bg-scrim/70 z-50 flex items-end justify-center p-4 animate-overlay-fade" onClick={onClose}
      style={{ paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
      <div className="bg-surface rounded-2xl w-full max-w-lg border border-line overflow-hidden animate-slide-up" onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center px-4 py-3 border-b border-line">
          <div>
            <p className="font-semibold text-sm">{t("settings.backup.modalTitle")}</p>
            <p className="text-xs text-fg-muted">{t("settings.backup.runsCount", { n: data.runs ? data.runs.length : 0 }) + " · " + (data.plan ? t("settings.backup.planSaved") : t("settings.backup.noPlan")) + (data.userContext?.notes ? " · " + t("settings.backup.coachMemory") : "") + (data.routes?.length ? " · " + t("settings.backup.routesCount", { n: data.routes.length }) : "")}</p>
          </div>
          <button onClick={onClose} aria-label={t("common.close")} className="text-fg-muted hover:text-fg text-lg leading-none px-1">x</button>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.backup.hint")}</p>
          <textarea ref={taRef} readOnly value={json} rows={6}
            className="w-full bg-page border border-line rounded-xl p-3 text-xs text-fg-subtle font-mono resize-none focus:outline-none"
            onFocus={e => e.target.select()}/>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={tryDownload}>
              <Download size={15}/>{t("settings.backup.download")}
            </Button>
            <Button variant={copied ? "success" : "primary"} onClick={copyJSON}>
              {copied ? t("settings.backup.copied") : t("settings.backup.copyJson")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
