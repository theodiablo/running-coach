import { useTranslation } from "react-i18next";
import { CoachAvatar } from "./CoachAvatar";
import { Button } from "./ui/Button";

// Home's offer of the weekly coach review (premium; docs/coach-agent.md, "Weekly review").
export function WeekReviewCard({ onOpen, onDismiss }: { onOpen: () => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="rounded-xl p-3.5 bg-slate-800/70 border border-slate-700/60 space-y-3">
      <div className="flex items-start gap-3">
        <CoachAvatar chip className="w-8 h-8" size={16}/>
        <div className="flex-1 min-w-0 space-y-1">
          <p className="text-sm font-medium text-slate-100">{t("coach.review.title")}</p>
          <p className="text-xs text-fg-subtle leading-relaxed">{t("coach.review.card.body")}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 pl-11">
        <Button size="sm" onClick={onOpen}>{t("coach.review.card.cta")}</Button>
        <Button size="sm" variant="secondary" onClick={onDismiss}>{t("coach.review.card.dismiss")}</Button>
      </div>
    </div>
  );
}
