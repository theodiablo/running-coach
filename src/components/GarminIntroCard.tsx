import { useTranslation } from "react-i18next";
import { Watch } from "lucide-react";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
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
    <div ref={ref}>
      <Card variant="bordered" className="space-y-2.5">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 shrink-0 rounded-full bg-info/15 text-info-fg grid place-items-center"><Watch size={17}/></span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-fg-strong">{t("dashboard.garminIntro.title")}</p>
            <p className="text-xs text-fg-muted leading-snug mt-0.5">{t("dashboard.garminIntro.body")}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onConnect}>{t("dashboard.garminIntro.connect")}</Button>
          <Button size="sm" variant="ghost" onClick={onDismiss}>{t("dashboard.garminIntro.notNow")}</Button>
        </div>
      </Card>
    </div>
  );
}
