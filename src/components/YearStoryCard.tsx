import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";
import { Button } from "./ui/Button";

// Home's one-time offer of the year in review (free; docs/share-card.md). Spent once on screen, opened or dismissed.
export function YearStoryCard({ year, onOpen, onDismiss, onSeen }: { year: number; onOpen: () => void; onDismiss: () => void; onSeen: () => void }) {
  const { t } = useTranslation();
  const ref = useSeenOnScreen<HTMLDivElement>(true, onSeen);
  return (
    <div ref={ref} role="status" className="rounded-xl p-3.5 bg-surface/70 border border-line/60 space-y-3">
      <div className="flex items-start gap-3">
        <span className="w-8 h-8 shrink-0 rounded-full bg-accent/15 text-accent-fg-soft flex items-center justify-center">
          <Sparkles size={16} aria-hidden />
        </span>
        <div className="flex-1 min-w-0 space-y-1">
          <p className="text-sm font-medium text-fg-strong">{t("shareCard.year.entry.card", { year })}</p>
          <p className="text-xs text-fg-subtle leading-relaxed">{t("shareCard.year.entry.cardBody")}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 pl-11">
        <Button size="sm" onClick={onOpen}>{t("shareCard.year.entry.open")}</Button>
        <Button size="sm" variant="secondary" onClick={onDismiss}>{t("shareCard.year.entry.dismiss")}</Button>
      </div>
    </div>
  );
}
