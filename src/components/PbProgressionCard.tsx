import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "./ui/Card";
import { Segmented } from "./ui/Segmented";
import { pbProgression } from "../utils/pbProgression";
import type { BestEffortKey } from "../utils/bestEfforts";
import { fmt } from "../utils/format";
import type { Run } from "../types";

export function PbProgressionCard({ runs }: { runs: Run[] }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<BestEffortKey | null>(null);
  const all = pbProgression(runs);
  if (!all.length) return null;
  const cur = all.find(d => d.key === picked) ?? all[0]!;
  const newestFirst = [...cur.steps].reverse();
  const est = (e: boolean) => e ? ` (${t("progress.pbProgression.estimate")})` : "";

  return (
    <Card className="space-y-3" data-testid="pb-progression">
      <h3 className="text-base font-semibold">{t("progress.pbProgression.title")}</h3>
      <Segmented label={t("progress.pbProgression.title")} value={cur.key} onChange={setPicked}
        options={all.map(d => ({ value: d.key, label: t("bestEfforts.dist." + d.key) }))}/>
      {cur.steps.length === 1 ? (
        <p className="text-sm text-fg-soft">
          {t("progress.pbProgression.firstOnly", { time: fmt.dur(cur.bestSec), date: fmt.date(cur.steps[0]!.date) })}{est(cur.steps[0]!.estimated)}
        </p>
      ) : (
        <>
          <p className="text-sm text-fg-soft">
            {t("progress.pbProgression.total", { gain: fmt.dur(cur.totalGainSec), from: fmt.dur(cur.firstSec), to: fmt.dur(cur.bestSec) })}
          </p>
          <ul className="text-sm divide-y divide-border">
            {newestFirst.map((s, i) => (
              <li key={s.date + s.sec} className="flex items-baseline justify-between gap-2 py-1.5">
                <span className="text-fg-muted">{fmt.date(s.date)}</span>
                <span className={i === 0 ? "font-semibold" : "text-fg-soft"}>
                  {fmt.dur(s.sec)}{est(s.estimated)}
                  {s.gainSec != null && <span className="ml-2 text-xs text-fg-muted">-{fmt.dur(s.gainSec)}</span>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {cur.steps.some(s => s.estimated) && <p className="text-xs text-fg-muted">{t("progress.pbProgression.estimateNote")}</p>}
    </Card>
  );
}
