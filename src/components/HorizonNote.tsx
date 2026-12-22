import { TrendingUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";
import { fmt } from "../utils/format";
import type { HorizonCheck } from "../utils/horizon";

type Props = {
  horizon: HorizonCheck;
  onAddDays?: ((planSessions: NonNullable<HorizonCheck["planSessions"]>) => void) | undefined;
  onGoal?: ((goalSec: number) => void) | undefined;
  // Absent where moving on is the dismissal (onboarding's summary).
  onKeep?: (() => void) | undefined;
};

// A race plan whose build-up breaks the ramp rule (src/utils/horizon.ts): a heads-up, never a block.
export function HorizonNote({ horizon, onAddDays, onGoal, onKeep }: Props) {
  const { t } = useTranslation();
  const days = onAddDays && horizon.planSessions;
  const goal = onGoal && horizon.goalSec;
  return (
    <PromptCard live tone="warn" icon={<TrendingUp size={17}/>} title={t("plan.horizon.title")}
      body={<>
        <p>{t(horizon.start ? "plan.horizon.bodyStart" : "plan.horizon.body")}</p>
        <p>{t(days || goal ? "plan.horizon.helps" : "plan.horizon.noFix")}</p>
      </>}
      actions={(days || goal || onKeep) && <>
        {days && <Button size="sm" onClick={() => onAddDays!(days)}>{t("plan.horizon.addDays", { count: days.length })}</Button>}
        {goal && <Button size="sm" variant={days ? "secondary" : "primary"} onClick={() => onGoal!(goal)}>{t("plan.horizon.goal", { time: fmt.dur(goal) })}</Button>}
        {onKeep && <Button size="sm" variant={days || goal ? "ghost" : "secondary"} onClick={onKeep}>{t("plan.horizon.keep")}</Button>}
      </>}/>
  );
}
