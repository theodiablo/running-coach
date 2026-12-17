import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Gauge } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { Card } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { PacingPlanSheet } from "./PacingPlanSheet";
import { fmt } from "../utils/format";
import type { RaceBriefing } from "../utils/raceBriefing";

type Props = { briefing: RaceBriefing; onClose: () => void };

const Block = ({ title, children, testId }: { title: string; children: ReactNode; testId: string }) => (
  <div data-testid={testId}>
    <h4 className="text-sm font-semibold text-fg mb-1">{title}</h4>
    <div className="text-sm text-fg-soft space-y-1">{children}</div>
  </div>
);

export function RaceBriefingSheet({ briefing, onClose }: Props) {
  const { t } = useTranslation();
  const [pacingOpen, setPacingOpen] = useState(false);
  const { race, goal, prediction, pacing, remaining, taper, built, reminders } = briefing;
  const title = t("races.briefing.title");
  const unit = t("races.goal.perKm");
  const subtitle = [race.name, fmt.date(race.date)].filter(Boolean).join(" · ");

  return (
    <Sheet onClose={onClose} label={title} title={title} subtitle={subtitle} spacing="loose" width="lg" maxHeight="90vh">
      <Card variant="inset" data-testid="briefing-race">
        <p className="text-2xl font-extrabold tabular-nums text-fg">{t("races.briefing.daysToGo", { count: race.daysToGo })}</p>
        <p className="text-sm text-fg-soft">
          {t("races.pacing.distance", { d: fmt.km(race.distanceKm) })}
          {" · "}
          {race.elevation.known
            ? t("races.briefing.elevationKnown", { m: Math.round(race.elevation.m) })
            : t("races.briefing.elevationUnknown")}
        </p>
      </Card>

      {goal && (
        <Block title={t("races.briefing.goalTitle")} testId="briefing-goal">
          <p>{t("races.briefing.goal", { time: fmt.dur(goal.goalSec), pace: fmt.pace(goal.goalSec / race.distanceKm), unit })}</p>
          {goal.predictedSec != null && goal.relation && (
            <p>{t(`races.briefing.relation.${goal.relation}`, { time: fmt.dur(goal.predictedSec) })}</p>
          )}
        </Block>
      )}
      {prediction && (
        <Block title={t("races.briefing.predictionTitle")} testId="briefing-prediction">
          <p>{t("races.briefing.prediction", { time: fmt.dur(prediction.predictedSec) })}</p>
        </Block>
      )}

      {pacing && (
        <Block title={t("races.briefing.pacingTitle")} testId="briefing-pacing">
          <p>{t(pacing.projected ? "races.briefing.pacingProjected" : "races.briefing.pacingGoal",
            { pace: fmt.pace(pacing.avgPaceSecPerKm), unit, time: fmt.dur(pacing.targetSec) })}</p>
          <p>{t("races.briefing.strategyEven")}</p>
          {pacing.firstCheckpoint && (
            <p>{t("races.briefing.firstCheckpoint", {
              mark: t(`races.pacing.mark.${pacing.firstCheckpoint.key}`), time: fmt.dur(pacing.firstCheckpoint.cumSec) })}</p>
          )}
          {pacing.hilly && <p>{t("races.briefing.hilly")}</p>}
          <Button variant="outline" size="sm" onClick={() => setPacingOpen(true)}>
            <Gauge size={14}/>{t("races.briefing.openPacing")}
          </Button>
        </Block>
      )}

      {remaining && (
        <Block title={t("races.briefing.weekTitle")} testId="briefing-remaining">
          {remaining.sessions.length === 0 ? <p>{t("races.briefing.weekNone")}</p> : (
            <ul>
              {remaining.sessions.map(s => (
                <li key={s.id} className="flex justify-between tabular-nums">
                  <span>{fmt.sht(s.date)} · {t(`common.types.${s.type}`, { defaultValue: s.type })}</span>
                  {s.km > 0 && <span className="text-fg-muted">{fmt.km(s.km)} km</span>}
                </li>
              ))}
            </ul>
          )}
        </Block>
      )}
      {taper && (
        <Block title={t("races.briefing.taperTitle")} testId="briefing-taper">
          <p>{t("races.briefing.taper", { week: fmt.km(taper.weekKm), peak: fmt.km(taper.peakKm), pct: taper.pctOfPeak })}</p>
        </Block>
      )}
      {built && (
        <Block title={t("races.briefing.builtTitle")} testId="briefing-built">
          <p>{t("races.briefing.built", { count: built.runs, total: fmt.km(built.totalKm), longest: fmt.km(built.longestKm) })}</p>
        </Block>
      )}

      <Block title={t("races.briefing.remindersTitle")} testId="briefing-reminders">
        <ul className="list-disc pl-4">
          {reminders.map(r => <li key={r}>{t(`races.briefing.reminder.${r}`)}</li>)}
        </ul>
      </Block>
      <Notice tone="info">{t("races.briefing.footnote")}</Notice>

      {pacingOpen && pacing && (
        <PacingPlanSheet distanceKm={race.distanceKm} targetSec={pacing.targetSec} projected={pacing.projected}
          elevation={race.elevation.m} raceName={race.name} onClose={() => setPacingOpen(false)}/>
      )}
    </Sheet>
  );
}
