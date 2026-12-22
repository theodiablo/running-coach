// "Sore or injured?" during the recovery after a race: lighten what's left, or
// hand it to the coach. Never a block on anything (docs/training-plan.md).

import { useTranslation } from "react-i18next";
import { RowButton } from "../components/ui/RowButton";
import { Feather, HeartPulse } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { CoachAvatar } from "../components/CoachAvatar";

type RecoverySoreSheetProps = {
  onLighter: () => void;
  onCoach: () => void;
  onClose: () => void;
};

export function RecoverySoreSheet({ onLighter, onCoach, onClose }: RecoverySoreSheetProps) {
  const { t } = useTranslation();

  return (
    <Sheet onClose={onClose} label={t("dashboard.sore.title")} width="lg" spacing="loose">
      <div>
        <h3 className="text-base font-bold text-fg">{t("dashboard.sore.title")}</h3>
        <p className="text-xs text-fg-muted mt-0.5 leading-snug">{t("dashboard.sore.body")}</p>
      </div>
      <RowButton variant="boxed" icon={<Feather size={18} className="text-accent-fg"/>} onClick={onLighter}
        title={t("dashboard.sore.lighter")} description={t("dashboard.sore.lighterHint")}/>
      <RowButton variant="boxed" icon={<CoachAvatar size={18} className="text-accent-fg"/>} onClick={onCoach} title={t("dashboard.sore.coach")}/>
      <p className="flex items-start gap-1.5 text-2xs text-fg-muted leading-snug">
        <HeartPulse size={13} className="flex-shrink-0 mt-px"/>{t("dashboard.sore.caveat")}
      </p>
    </Sheet>
  );
}
