import { useTranslation } from "react-i18next";
import { CoachAvatar } from "./CoachAvatar";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";
import type { CoachSignal } from "../utils/coachSignals";

// Home's quiet "your coach noticed something" card (premium; docs/monetization.md). Load and heart-rate
// signals only: the sessions-piling-up signal rides inside the overdue card instead.
export function CoachSignalCard({ signal, onOpen, onDismiss }: {
  signal: Exclude<CoachSignal, { kind: "overdue" }>; onOpen: () => void; onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <PromptCard live icon={<CoachAvatar size={17}/>} title={t("coach.signal.title")} body={t(`coach.signal.body.${signal.kind}`, signal)}
      actions={<>
        <Button size="sm" onClick={onOpen}>{t("coach.signal.cta")}</Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>{t("coach.signal.dismiss")}</Button>
      </>}/>
  );
}
