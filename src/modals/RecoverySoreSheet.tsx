// "Sore or injured?" during the recovery after a race: lighten what's left, or
// hand it to the coach. Never a block on anything (docs/training-plan.md).

import { useTranslation } from "react-i18next";
import { HeartPulse } from "lucide-react";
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
      <button onClick={onLighter}
        className="w-full text-left rounded-xl bg-accent hover:bg-accent-strong text-fg px-4 py-3 transition-colors">
        <span className="block text-sm font-semibold">{t("dashboard.sore.lighter")}</span>
        <span className="block text-xs text-accent-fg-pale/90 mt-0.5">{t("dashboard.sore.lighterHint")}</span>
      </button>
      <button onClick={onCoach}
        className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-raised hover:bg-raised-hover text-fg-strong py-3 text-sm font-semibold transition-colors">
        <CoachAvatar chip size={15}/>{t("dashboard.sore.coach")}
      </button>
      <p className="flex items-start gap-1.5 text-2xs text-fg-muted leading-snug">
        <HeartPulse size={13} className="flex-shrink-0 mt-px"/>{t("dashboard.sore.caveat")}
      </p>
    </Sheet>
  );
}
