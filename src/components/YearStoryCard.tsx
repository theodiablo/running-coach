import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";

// Home's one-time offer of the year in review (free; docs/share-card.md). Spent once on screen, opened or dismissed.
export function YearStoryCard({ year, onOpen, onDismiss, onSeen }: { year: number; onOpen: () => void; onDismiss: () => void; onSeen: () => void }) {
  const { t } = useTranslation();
  const ref = useSeenOnScreen<HTMLDivElement>(true, onSeen);
  return (
    <PromptCard ref={ref} live icon={<Sparkles size={17}/>} title={t("shareCard.year.entry.card", { year })} body={t("shareCard.year.entry.cardBody")}
      actions={<>
        <Button size="sm" onClick={onOpen}>{t("shareCard.year.entry.open")}</Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>{t("shareCard.year.entry.dismiss")}</Button>
      </>}/>
  );
}
