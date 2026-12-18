import { Volume2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";

// One-time line on the idle recorder, spent once it has been on screen (docs/guided-workouts.md).
export function AudioHint({ active, onSeen }: { active: boolean; onSeen: () => void }) {
  const { t } = useTranslation();
  const ref = useSeenOnScreen<HTMLParagraphElement>(active, onSeen);
  return (
    <p ref={ref} className="flex items-start gap-2 text-xs text-fg-muted leading-snug px-1">
      <Volume2 size={14} className="mt-0.5 shrink-0 text-accent-fg" aria-hidden />
      {t("tracker.audioHint")}
    </p>
  );
}
