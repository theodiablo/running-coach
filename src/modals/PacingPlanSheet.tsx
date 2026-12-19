import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Mountain } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { Segmented } from "../components/ui/Segmented";
import { Notice } from "../components/ui/Notice";
import { Card } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { fmt } from "../utils/format";
import { pacingPlan, type PacingStrategy } from "../utils/pacingPlan";

const STRATEGIES: PacingStrategy[] = ["even", "negative"];
// Past this many kilometres the table starts collapsed; the checkpoints carry the plan.
const COLLAPSE_OVER_KM = 10;

type Props = {
  distanceKm: number;
  targetSec: number;
  // The time is the app's projection, not a goal the runner set.
  projected: boolean;
  elevation?: number | null | undefined;
  raceName?: string | undefined;
  onClose: () => void;
};

export function PacingPlanSheet({ distanceKm, targetSec, projected, elevation, raceName, onClose }: Props) {
  const { t } = useTranslation();
  const [strategy, setStrategy] = useState<PacingStrategy>("even");
  const [showAll, setShowAll] = useState(distanceKm <= COLLAPSE_OVER_KM);
  const plan = pacingPlan(distanceKm, targetSec, strategy, elevation);
  if (!plan) return null;
  const title = t("races.pacing.title");
  const unit = t("races.goal.perKm");

  return (
    <Sheet onClose={onClose} label={title} title={title} spacing="loose" width="lg" maxHeight="90vh"
      subtitle={[raceName, t("races.pacing.distance", { d: fmt.km(distanceKm) })].filter(Boolean).join(" · ")}>
      <Card variant="inset" className="flex items-end justify-between gap-3" data-testid="pacing-target">
        <div>
          <p className="text-xs text-fg-muted">{t(projected ? "races.pacing.projectedTime" : "races.pacing.targetTime")}</p>
          <p className="text-2xl font-extrabold tabular-nums text-fg">{fmt.dur(plan.targetSec)}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-fg-muted">{t("races.pacing.avgPace")}</p>
          <p className="text-base font-bold tabular-nums text-fg-soft">{fmt.pace(plan.avgPaceSecPerKm)} {unit}</p>
        </div>
      </Card>
      {projected && <p className="text-xs text-fg-muted">{t("races.pacing.projectedNote")}</p>}

      <Segmented label={t("races.pacing.strategy")} value={strategy} onChange={setStrategy}
        options={STRATEGIES.map(s => ({ value: s, label: t(`races.pacing.${s}`) }))}/>
      <p className="text-xs text-fg-muted">{t(`races.pacing.${strategy}Hint`)}</p>

      <div>
        <h4 className="text-sm font-semibold text-fg mb-1">{t("races.pacing.checkpoints")}</h4>
        <table className="w-full text-sm tabular-nums" data-testid="pacing-checkpoints">
          <tbody>
            {plan.checkpoints.map(c => (
              <tr key={c.key} data-testid={`checkpoint-${c.key}`} className={c.key === "finish" ? "font-bold text-fg" : "text-fg-soft"}>
                <th scope="row" className="font-normal text-left py-1.5">
                  {t(`races.pacing.mark.${c.key}`)}
                  {c.key === "half" || c.key === "finish" ? <span className="text-xs text-fg-muted"> · {fmt.km(c.km)} km</span> : null}
                </th>
                <td className="py-1.5 text-right text-xs text-fg-muted">{fmt.pace(c.cumSec / c.km)} {unit}</td>
                <td className="py-1.5 text-right pl-3 font-semibold">{fmt.dur(c.cumSec)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {plan.hilly && (
        <Notice tone="info" icon={<Mountain size={14}/>}>
          {t("races.pacing.hills", { m: Math.round(Number(elevation)) })}
        </Notice>
      )}

      {distanceKm > COLLAPSE_OVER_KM && (
        <Button variant="outline" size="sm" fullWidth aria-expanded={showAll} onClick={() => setShowAll(v => !v)}>
          {t(showAll ? "races.pacing.hideKm" : "races.pacing.showKm")}
        </Button>
      )}
      {showAll && (
        <table className="w-full text-sm tabular-nums" data-testid="pacing-splits">
          <thead>
            <tr className="text-xs text-fg-muted text-left">
              <th className="font-normal pb-1">{t("races.pacing.colKm")}</th>
              <th className="font-normal pb-1 text-right">{t("races.pacing.colPace")}</th>
              <th className="font-normal pb-1 text-right">{t("races.pacing.colTime")}</th>
            </tr>
          </thead>
          <tbody>
            {plan.splits.map(s => (
              <tr key={s.index} className="text-fg-soft">
                <th scope="row" className="font-normal text-left py-1">{s.km < 1 ? fmt.km(s.fromKm + s.km) : s.index}</th>
                <td className="py-1 text-right">{fmt.pace(s.paceSecPerKm)} {unit}</td>
                <td className="py-1 text-right text-fg-muted">{fmt.dur(s.cumSec)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Sheet>
  );
}
