import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "./ui/Card";
import { Segmented } from "./ui/Segmented";
import { compareForPreset, type Change, type MetricKey, type PeriodStats, type PresetId } from "../utils/periodCompare";
import { fmt } from "../utils/format";
import type { Run } from "../types";
import { dayStart, useToday } from "../hooks/useToday";

const PRESETS: PresetId[] = ["4w", "12w", "yoy"];

const show: Record<MetricKey, (s: PeriodStats) => string | null> = {
  km: s => s.km > 0 ? `${fmt.km(s.km)} km` : null,
  runs: s => String(s.runs),
  timeSec: s => s.timeSec > 0 ? fmt.mins(Math.round(s.timeSec / 60)) : null,
  longestKm: s => s.longestKm ? `${fmt.km(s.longestKm)} km` : null,
  paceSecPerKm: s => s.paceSecPerKm ? `${fmt.pace(s.paceSecPerKm)}/km` : null,
  avgHr: s => s.avgHr ? `${Math.round(s.avgHr)} bpm` : null,
};

const ROWS: MetricKey[] = ["km", "runs", "timeSec", "longestKm", "paceSecPerKm", "avgHr"];

// Signed, neutral: a quieter period is a number, never a verdict.
function changeText(key: MetricKey, c: Change | null): [string, string] {
  if (!c) return ["", ""];
  const sign = c.abs > 0 ? "+" : c.abs < 0 ? "-" : "";
  const mag = Math.abs(c.abs);
  const abs = key === "km" || key === "longestKm" ? `${fmt.km(mag)} km`
    : key === "timeSec" ? fmt.mins(Math.round(mag / 60))
    : key === "paceSecPerKm" ? `${fmt.pace(mag)}/km`
    : key === "avgHr" ? `${Math.round(mag)} bpm` : String(Math.round(mag));
  if (!/[1-9]/.test(abs)) return ["=", ""];
  return [`${sign}${abs}`, c.pct == null ? "" : `${sign}${Math.round(Math.abs(c.pct))}%`];
}

function ChangeCell({ parts: [abs, pct] }: { parts: [string, string] }) {
  return (
    <td className="py-1 text-fg-soft whitespace-nowrap">
      {abs}{pct && <span className="block text-xs text-fg-muted">{pct}</span>}
    </td>
  );
}

export function PeriodCompareCard({ runs }: { runs: Run[] }) {
  const { t } = useTranslation();
  const [preset, setPreset] = useState<PresetId>("4w");
  const today = useToday();
  const cmp = compareForPreset(runs, preset, dayStart(today));
  // Year over year covers the same dates on both sides, so only the year tells the columns apart.
  const label = (r: { from: string; to: string }) => preset === "yoy" ? r.from.slice(0, 4) : `${fmt.sht(r.from)} - ${fmt.sht(r.to)}`;
  const rows = ROWS.filter(k => show[k](cmp.current) || show[k](cmp.previous));

  return (
    <Card className="space-y-3" data-testid="period-compare">
      <h3 className="text-base font-semibold">{t("progress.compare.title")}</h3>
      <Segmented label={t("progress.compare.title")} value={preset} onChange={setPreset}
        options={PRESETS.map(p => ({ value: p, label: t(`progress.compare.preset.${p}`) }))}/>
      <p className="text-sm text-fg-muted">{t(`progress.compare.presetLong.${preset}`)}</p>
      {cmp.previousEmpty ? (
        <p className="text-sm text-fg-soft">{t("progress.compare.noEarlier")}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-fg-muted text-left">
              <th scope="col" className="font-normal pb-1"><span className="sr-only">{t("progress.compare.metric")}</span></th>
              <th scope="col" className="font-normal pb-1 pr-2 text-xs align-bottom">{label(cmp.ranges.current)}</th>
              <th scope="col" className="font-normal pb-1 pr-2 text-xs align-bottom">{label(cmp.ranges.previous)}</th>
              <th scope="col" className="font-normal pb-1 text-xs align-bottom">{t("progress.compare.change")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(k => (
              <tr key={k}>
                <th scope="row" className="font-normal text-fg-muted text-left py-1 pr-2">{t(`progress.compare.metrics.${k}`)}</th>
                <td className="py-1 pr-2 font-semibold whitespace-nowrap">{show[k](cmp.current) ?? "--"}</td>
                <td className="py-1 pr-2 text-fg-soft whitespace-nowrap">{show[k](cmp.previous) ?? "--"}</td>
                <ChangeCell parts={changeText(k, cmp.changes[k])}/>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
