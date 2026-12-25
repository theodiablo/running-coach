import { useTranslation } from "react-i18next";
import { Star } from "lucide-react";
import { isIos } from "../native";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";
import { DEVELOPER_SIGNATURE } from "../constants";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";

export type ReviewAnswer = "review" | "later" | "never";

// The developer's own ask for a store review (docs/release.md, "Store prompts").
// An ask is counted once the card has actually been on screen.
export function ReviewCard({ ask, onSeen, onAnswer }: {
  ask: number;
  onSeen: () => void;
  onAnswer: (a: ReviewAnswer) => void;
}) {
  const { t } = useTranslation();
  const ref = useSeenOnScreen<HTMLDivElement>(true, onSeen);
  return (
    <PromptCard ref={ref} live icon={<Star size={17}/>} title={t("app.review.title")}
      body={<>
        <p>{t(isIos ? "app.review.bodyIos" : "app.review.bodyAndroid")}</p>
        <p className="italic">{DEVELOPER_SIGNATURE}</p>
      </>}
      actions={<>
        <Button size="sm" onClick={() => onAnswer("review")}>{t("app.review.cta")}</Button>
        <Button size="sm" variant="secondary" onClick={() => onAnswer("later")}>{t("app.review.later")}</Button>
        {ask > 1 && <Button size="sm" variant="ghost" onClick={() => onAnswer("never")}>{t("app.review.never")}</Button>}
      </>}/>
  );
}
