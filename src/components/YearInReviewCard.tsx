import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "./ui/Card";
import { Segmented } from "./ui/Segmented";
import { yearInReview, yearsWithRuns } from "../utils/yearInReview";
import { currentLocaleTag } from "../i18n";
import { fmt } from "../utils/format";
import type { Run } from "../types";
import { useToday } from "../hooks/useToday";

const monthName = (m: number) => new Date(2000, m - 1, 15).toLocaleDateString(currentLocaleTag(), { month: "long" });

export function YearInReviewCard({ runs }: { runs: Run[] }) {
  const { t } = useTranslation();
  const years = yearsWithRuns(runs);
  const [picked, setPicked] = useState<number | null>(null);
  const today = useToday();
  if (!years.length) return null;
  const thisYear = Number(today.slice(0, 4));
  const year = picked != null && years.includes(picked) ? picked : years.includes(thisYear) ? thisYear : years[0]!;
  const s = yearInReview(runs, year);
  const rows: [string, string | null][] = [
    ["runs", String(s.runs)],
    ["km", s.km > 0 ? `${fmt.km(s.km)} km` : null],
    ["timeSec", s.timeSec > 0 ? fmt.mins(Math.round(s.timeSec / 60)) : null],
    ["elevation", s.elevation > 0 ? `${Math.round(s.elevation)} m` : null],
    ["longestKm", s.longestKm ? `${fmt.km(s.longestKm)} km` : null],
    ["busiestMonth", s.busiestMonth ? monthName(s.busiestMonth) : null],
    ["activeWeeks", String(s.activeWeeks)],
    ["pbs", s.pbs.length ? String(s.pbs.length) : null],
  ];

  return (
    <Card className="space-y-3" data-testid="year-in-review">
      <h3 className="text-base font-semibold">{t("progress.yearReview.title")}</h3>
      {years.length > 1 && (
        <Segmented label={t("progress.yearReview.title")} value={String(year)} onChange={v => setPicked(Number(v))}
          options={years.map(y => ({ value: String(y), label: String(y) }))}/>
      )}
      <dl className="text-sm">
        {rows.filter(([, v]) => v != null).map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 py-1">
            <dt className="text-fg-muted">{t(`progress.yearReview.metrics.${k}`)}</dt>
            <dd className="font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      {s.crossRuns > 0 && <p className="text-xs text-fg-muted">{t("progress.yearReview.cross", { count: s.crossRuns })}</p>}
      {s.pbs.some(p => p.estimated) && <p className="text-xs text-fg-muted">{t("progress.pbProgression.estimateNote")}</p>}
    </Card>
  );
}
