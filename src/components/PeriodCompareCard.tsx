import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "./ui/Card";
import { Segmented } from "./ui/Segmented";
import { compareForPreset, type Change, type MetricKey, type PeriodStats, type PresetId } from "../utils/periodCompare";
import { fmt } from "../utils/format";
import type { Run } from "../types";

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
function changeText(key: MetricKey, c: Change | null): string {
  if (!c) return "";
  const sign = c.abs > 0 ? "+" : c.abs < 0 ? "-" : "";
  const mag = Math.abs(c.abs);
  const abs = key === "km" || key === "longestKm" ? `${fmt.km(mag)} km`
    : key === "timeSec" ? fmt.mins(Math.round(mag / 60))
    : key === "paceSecPerKm" ? `${fmt.pace(mag)}/km`
    : key === "avgHr" ? `${Math.round(mag)} bpm` : String(Math.round(mag));
  if (!mag) return "=";
  const pct = c.pct == null ? "" : ` (${sign}${Math.round(Math.abs(c.pct))}%)`;
  return `${sign}${abs}${pct}`;
}

export function PeriodCompareCard({ runs }: { runs: Run[] }) {
  const { t } = useTranslation();
  const [preset, setPreset] = useState<PresetId>("4w");
  const cmp = compareForPreset(runs, preset, new Date());
  const label = (r: { from: string; to: string }) => `${fmt.sht(r.from)} - ${fmt.sht(r.to)}`;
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
              <th className="font-normal pb-1"><span className="sr-only">{t("progress.compare.metric")}</span></th>
              <th className="font-normal pb-1">{label(cmp.ranges.current)}</th>
              <th className="font-normal pb-1">{label(cmp.ranges.previous)}</th>
              <th className="font-normal pb-1">{t("progress.compare.change")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(k => (
              <tr key={k}>
                <th scope="row" className="font-normal text-fg-muted text-left py-1 pr-2">{t(`progress.compare.metrics.${k}`)}</th>
                <td className="py-1 font-semibold">{show[k](cmp.current) ?? "--"}</td>
                <td className="py-1 text-fg-soft">{show[k](cmp.previous) ?? "--"}</td>
                <td className="py-1 text-fg-soft">{changeText(k, cmp.changes[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
