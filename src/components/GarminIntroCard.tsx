import { useTranslation } from "react-i18next";
import { Watch } from "lucide-react";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";

// One-time Home announcement of the Garmin Connect import, for accounts flagged `garmin_intro`.
// Spent once really on screen, like the race field intro. docs/integrations-garmin.md ("Announcing it").
export function GarminIntroCard({ onSeen, onConnect, onDismiss }: {
  onSeen: () => void;
  onConnect: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const ref = useSeenOnScreen<HTMLDivElement>(true, onSeen);
  return (
    <PromptCard ref={ref} tone="info" icon={<Watch size={17}/>} title={t("dashboard.garminIntro.title")} body={t("dashboard.garminIntro.body")}
      actions={<>
        <Button size="sm" onClick={onConnect}>{t("dashboard.garminIntro.connect")}</Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>{t("dashboard.garminIntro.notNow")}</Button>
      </>}/>
  );
}
