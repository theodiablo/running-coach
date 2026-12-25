import { useTranslation } from "react-i18next";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { Eyebrow } from "./ui/Eyebrow";
import { RowButton } from "./ui/RowButton";
import { Check, Play, Radio } from "lucide-react";
import { liveShareArmed } from "../live/shareSwitch";
import { fmt } from "../utils/format";
import { daysUntil } from "../utils/raceDay";
import { useShareLink } from "../hooks/useShareLink";
import { ShareLinkPanel } from "./ShareLinkPanel";
import type { Participation } from "../types";

type RaceDayCardProps = {
  race: Participation | null;
  today: string;
  linkSent: boolean;
  testDone: boolean;
  onLinkSent: () => void;
  onStart: () => void;
  showToast: (msg: string, type?: string) => void;
};

// Home for a runner who came to be followed live (docs/live-sharing.md):
// the race countdown, the link, a test run, and one button to start.
export function RaceDayCard({ race, today, linkSent, testDone, onLinkSent, onStart, showToast }: RaceDayCardProps) {
  const { t } = useTranslation();
  const link = useShareLink(showToast, "race_day");
  const shareOn = liveShareArmed();
  const days = race?.raceDate ? daysUntil(race.raceDate, today) : null;
  const raceToday = days === 0;

  return (
    <Card variant="hero-live" className="space-y-4">
      {race ? (
        <div className="flex justify-between items-start gap-3">
          <div className="min-w-0">
            <Eyebrow className="mb-1">{t("raceDay.card.eyebrow")}</Eyebrow>
            <p className="font-semibold truncate">{race.label}</p>
            <p className="text-fg-muted text-sm mt-0.5">{fmt.date(race.raceDate as string) + (race.distanceKm ? " · " + race.distanceKm + " km" : "")}</p>
          </div>
          <div className="text-right shrink-0">
            {raceToday ? (
              <p className="text-2xl font-black text-accent-fg leading-none">{t("raceDay.card.today")}</p>
            ) : (
              <>
                <p className="text-5xl font-black text-accent-fg leading-none">{days}</p>
                <p className="text-fg-muted text-xs mt-1">{t("dashboard.race.daysToGo")}</p>
              </>
            )}
          </div>
        </div>
      ) : (
        <div>
          <Eyebrow tone="ok" className="mb-1">{t("raceDay.card.liveEyebrow")}</Eyebrow>
          <p className="font-semibold">{t("raceDay.card.liveTitle")}</p>
          <p className="text-fg-muted text-sm mt-0.5">{t("raceDay.card.liveSub")}</p>
        </div>
      )}

      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-fg-subtle">
          {linkSent && <Check size={13} className="text-ok-bright"/>}
          {t(linkSent ? "raceDay.card.linkSent" : "raceDay.card.linkTodo")}
        </p>
        <ShareLinkPanel link={link} active={shareOn} onSent={onLinkSent}/>
      </div>

      {!testDone && (
        <Card variant="inset" className="flex items-center gap-3">
          <span className="w-5 h-5 rounded-full border-2 border-dashed border-warn-bright/70 shrink-0" aria-hidden/>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-fg-soft">{t("raceDay.card.testTitle")}</p>
            <p className="text-xs text-fg-muted">{t("raceDay.card.testSub")}</p>
          </div>
          <Button variant="tint" size="sm" className="shrink-0" onClick={onStart}>{t("raceDay.card.testCta")}</Button>
        </Card>
      )}

      {!shareOn && <p className="text-xs text-warn-fg/90">{t("raceDay.card.shareOff")}</p>}

      <Button variant={shareOn ? "success" : "primary"} size="lg" fullWidth onClick={onStart}>
        {shareOn ? <Radio size={16}/> : <Play size={16}/>}
        {t(raceToday ? "raceDay.card.startRace" : "raceDay.card.startRun") + (shareOn ? " · " + t("raceDay.card.sharedLive") : "")}
      </Button>
    </Card>
  );
}

// The plan offer in race-day mode: a quiet row, never the headline.
export function RaceDayPlanRow({ upcoming, onClick }: { upcoming: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <Card padding="none" className="overflow-hidden">
      <RowButton onClick={onClick} title={t(upcoming ? "raceDay.plan.beforeTitle" : "raceDay.plan.afterTitle")}
        description={t(upcoming ? "raceDay.plan.beforeSub" : "raceDay.plan.afterSub")}/>
    </Card>
  );
}
