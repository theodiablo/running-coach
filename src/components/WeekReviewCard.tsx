import { useTranslation } from "react-i18next";
import { CoachAvatar } from "./CoachAvatar";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";

// Home's offer of the weekly coach review (premium; docs/coach-agent.md, "Weekly review").
export function WeekReviewCard({ onOpen, onDismiss }: { onOpen: () => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <PromptCard live icon={<CoachAvatar size={17}/>} title={t("coach.review.title")} body={t("coach.review.card.body")}
      actions={<>
        <Button size="sm" onClick={onOpen}>{t("coach.review.card.cta")}</Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>{t("coach.review.card.dismiss")}</Button>
      </>}/>
  );
}
