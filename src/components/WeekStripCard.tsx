import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "./ui/Card";
import { dayName } from "../i18n";
import { fmt } from "../utils/format";
import { weekStrip, type WeekDayState } from "../utils/weekStrip";
import type { Plan, Run } from "../types";

const DOT: Record<WeekDayState, string> = {
  done: "bg-ok-bright border-ok-bright",
  planned: "border-line-hover",
  open: "border-warn-bright/70 bg-warn-bright/15",
  rest: "border-line border-dashed",
};

// Home's "This week": a dot per day and one line of totals, in place of stat tiles.
export function WeekStripCard({ plan, runs, today, children }: { plan: Plan | null; runs: Run[]; today: Date; children?: ReactNode }) {
  const { t } = useTranslation();
  const w = weekStrip(plan, runs, today);
  const km = fmt.km(w.km) || "0";
  return (
    <Card padding="none" className="overflow-hidden">
      <div className="px-4 py-3 space-y-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm font-semibold">{t("dashboard.week.title")}</p>
          <p className="text-xs text-fg-muted tabular-nums">
            {w.sessions ? t("dashboard.week.plan", { done: w.done, count: w.sessions, km }) : t("dashboard.week.runs", { count: w.runs, km })}
          </p>
        </div>
        <div className="grid grid-cols-7 gap-1" aria-hidden>
          {w.days.map((d, i) => (
            <span key={d.date} className="flex flex-col items-center gap-1">
              <span className={"w-4 h-4 rounded-full border-[1.5px] " + DOT[d.state] + (d.today ? " ring-2 ring-accent/70 ring-offset-1 ring-offset-surface" : "")}/>
              <span className={"text-2xs " + (d.today ? "text-accent-fg-soft font-semibold" : "text-fg-faint")}>{dayName(i)}</span>
            </span>
          ))}
        </div>
      </div>
      {children}
    </Card>
  );
}
