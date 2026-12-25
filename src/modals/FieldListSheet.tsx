import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Flag, Loader } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { fmt } from "../utils/format";
import { aboutYourTime } from "../raceField";
import type { FieldName } from "../raceField";
import { reportRace } from "../races";
import { ConfirmButtons } from "../components/ModalPrimitives";
import { TextButton } from "../components/ui/TextButton";
import { Button } from "../components/ui/Button";

// Who's running (docs/race-field.md): the runners who chose to show their name, to a
// runner who joined. No ids reach the client, so a report carries only the name text.
type FieldListSheetProps = {
  editionId: string;
  count: number;
  named: FieldName[];
  goalSec: number | null;
  // Only a runner whose race is on their list can change how they appear.
  canChange: boolean;
  onChange: () => void;
  onClose: () => void;
  showToast?: ((msg: string, type?: string) => void) | undefined;
};

const initials = (name: string) => name.split(/\s+/).map(w => [...w][0] || "").join("").slice(0, 2).toUpperCase();

export function FieldListSheet({ editionId, count, named, goalSec, canChange, onChange, onClose, showToast }: FieldListSheetProps) {
  const { t } = useTranslation();
  const [reporting, setReporting] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const confirmRef = useRef<HTMLDivElement>(null);
  // A long list puts the confirm below the fold: bring it into view, focus included.
  useEffect(() => {
    if (!reporting) return;
    confirmRef.current?.scrollIntoView?.({ block: "nearest" });
    confirmRef.current?.focus();
  }, [reporting]);
  const me = named.find(n => n.me);
  const unnamed = Math.max(0, count - named.length);
  const near = aboutYourTime(named, goalSec);

  const report = async (name: string) => {
    setSending(true);
    try {
      await reportRace({ editionId, reason: "field_name", note: name });
      showToast?.(t("races.field.list.reported"));
      setReporting(null);
    } catch {
      showToast?.(t("races.field.toast.error"), "error");
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet onClose={onClose} label={t("races.field.list.title")} spacing="loose">
      <div>
        <h3 className="text-base font-bold text-fg">{t("races.field.list.title")}</h3>
        <p className="text-sm text-fg-subtle mt-1">{t("races.field.card.count", { count })}</p>
        {near > 0 && <p className="text-sm text-info-fg mt-1">{t("races.field.list.near", { count: near })}</p>}
      </div>

      {named.length > 0 && (
        <ul className="space-y-1.5">
          {named.map((n, i) => (
            <li key={i} className="flex items-center gap-3 rounded-xl bg-page/60 px-3 py-2">
              <span className="w-9 h-9 shrink-0 rounded-full bg-accent-stronger text-fg grid place-items-center text-xs font-extrabold">{initials(n.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-fg-strong truncate">
                  {n.name}{n.me && <span className="text-fg-muted font-normal"> {t("races.field.list.you")}</span>}
                </span>
                {n.goalSec != null && <span className="block text-xs text-fg-muted">{t("races.field.list.goal", { time: fmt.dur(n.goalSec) })}</span>}
              </span>
              {!n.me && (
                <Button variant="ghost" size="lg" iconOnly className="shrink-0" onClick={() => setReporting(n.name)} aria-label={t("races.field.list.report", { name: n.name })}>
                  <Flag size={15}/>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {unnamed > 0 && <p className="text-xs text-fg-muted">{t("races.field.list.unnamed", { count: unnamed })}</p>}

      {reporting && (
        <div ref={confirmRef} tabIndex={-1} role="group" aria-label={t("races.field.list.reportSend")}
          className="rounded-xl border border-line-strong p-3 space-y-2 outline-none">
          <p className="text-sm text-fg-soft">{t("races.field.list.reportConfirm", { name: reporting })}</p>
          {sending
            ? <Loader size={16} className="animate-spin text-fg-muted"/>
            : <ConfirmButtons onCancel={() => setReporting(null)} onAccept={() => void report(reporting)}
                cancelLabel={t("races.field.list.reportCancel")} acceptLabel={t("races.field.list.reportSend")}/>}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 pt-1">
        <p className="text-xs text-fg-muted">
          {me ? t("races.field.list.appearAs", { name: me.name }) : t("races.field.list.appearCount")}
        </p>
        {canChange && (
          <TextButton tone="accent-soft" size="xs" strong underline={false} className="shrink-0" onClick={onChange}>
            {t("races.field.card.change")}
          </TextButton>
        )}
      </div>
      <p className="text-xs text-fg-faint">{t("races.field.list.footer")}</p>
    </Sheet>
  );
}
