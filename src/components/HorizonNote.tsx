import { TrendingUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { fmt } from "../utils/format";
import type { HorizonCheck } from "../utils/horizon";

type Props = {
  horizon: HorizonCheck;
  onAddDays?: (planSessions: NonNullable<HorizonCheck["planSessions"]>) => void;
  onGoal?: (goalSec: number) => void;
  // Absent where moving on is the dismissal (onboarding's summary).
  onKeep?: () => void;
};

// A race plan whose build-up breaks the ramp rule (src/utils/horizon.ts): a heads-up, never a block.
export function HorizonNote({ horizon, onAddDays, onGoal, onKeep }: Props) {
  const { t } = useTranslation();
  const days = onAddDays && horizon.planSessions;
  const goal = onGoal && horizon.goalSec;
  return (
    <div role="status" className="rounded-xl p-3.5 border border-amber-500/35 bg-slate-800 space-y-3 text-left">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-xl bg-amber-500/15 flex items-center justify-center flex-shrink-0">
          <TrendingUp className="text-amber-400" size={18}/>
        </span>
        <div className="flex-1 min-w-0 space-y-1">
          <p className="text-sm font-semibold">{t("plan.horizon.title")}</p>
          <p className="text-xs text-slate-400">{t("plan.horizon.body")}</p>
          <p className="text-xs text-slate-400">{t(days || goal ? "plan.horizon.helps" : "plan.horizon.noFix")}</p>
        </div>
      </div>
      {(days || goal || onKeep) && (
        <div className="flex flex-wrap gap-2 pl-12">
          {days && (
            <button onClick={() => onAddDays!(days)}
              className="bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors">
              {t("plan.horizon.addDays", { count: days.length })}
            </button>
          )}
          {goal && (
            <button onClick={() => onGoal!(goal)}
              className="bg-slate-700 hover:bg-slate-600 text-slate-200 text-sm font-semibold px-4 py-2 rounded-lg transition-colors">
              {t("plan.horizon.goal", { time: fmt.dur(goal) })}
            </button>
          )}
          {onKeep && (
            <button onClick={onKeep}
              className="text-slate-400 hover:text-slate-200 text-sm font-semibold px-2 py-2 transition-colors">
              {t("plan.horizon.keep")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
