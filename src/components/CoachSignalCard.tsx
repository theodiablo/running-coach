import { useTranslation } from "react-i18next";
import { CoachAvatar } from "./CoachAvatar";
import { Button } from "./ui/Button";
import type { CoachSignal } from "../utils/coachSignals";

// Home's quiet "your coach noticed something" card (premium; docs/monetization.md). Load and heart-rate
// signals only: the sessions-piling-up signal rides inside the overdue card instead.
export function CoachSignalCard({ signal, onOpen, onDismiss }: {
  signal: Exclude<CoachSignal, { kind: "overdue" }>; onOpen: () => void; onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="status" className="rounded-xl p-3.5 bg-surface/70 border border-line/60 space-y-3">
      <div className="flex items-start gap-3">
        <CoachAvatar chip className="w-8 h-8" size={16}/>
        <div className="flex-1 min-w-0 space-y-1">
          <p className="text-sm font-medium text-fg-strong">{t("coach.signal.title")}</p>
          <p className="text-xs text-fg-subtle leading-relaxed">{t(`coach.signal.body.${signal.kind}`, signal)}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 pl-11">
        <Button size="sm" onClick={onOpen}>{t("coach.signal.cta")}</Button>
        <Button size="sm" variant="secondary" onClick={onDismiss}>{t("coach.signal.dismiss")}</Button>
      </div>
    </div>
  );
}
