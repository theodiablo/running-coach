import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PersonStanding } from "lucide-react";
import { Card } from "./ui/Card";
import { StretchHistory } from "../modals/StretchHistory";
import { stretchSummary } from "../utils/stretchSuggest";
import type { StretchLogEntry } from "../utils/stretchSuggest";
import { dayStart, useToday } from "../hooks/useToday";
import { TextButton } from "./ui/TextButton";

/** Stretching in Progress → Stats: its own card, never folded into the running totals (docs/stretching.md). */
export function StretchStatsCard({ log, days }: { log: StretchLogEntry[]; days: number | null }) {
  const { t } = useTranslation();
  const [history, setHistory] = useState(false);
  const today = useToday();
  const { count, sec, weeks } = stretchSummary(log, dayStart(today), days);
  const perWeek = Math.round((count / weeks) * 10) / 10;
  return (
    <Card className="space-y-2">
      <div className="flex items-center gap-2">
        <PersonStanding size={16} className="text-stretch-bright"/>
        <p className="flex-1 text-fg-muted text-sm font-medium">{t("stretch.stats.title")}</p>
      </div>
      <div className="flex items-baseline gap-3">
        <p className="text-2xl font-bold text-stretch-fg">{t("stretch.history.sessions", { count })}</p>
        {count > 0 && <p className="text-xs text-fg-muted">{t("stretch.sheet.minutes", { count: Math.max(1, Math.round(sec / 60)) })}</p>}
      </div>
      <p className="text-xs text-fg-muted">{t("stretch.stats.perWeek", { n: perWeek.toLocaleString() })} · {t("stretch.sheet.weekAim")}</p>
      <TextButton tone="stretch" size="xs" strong underline={false} onClick={() => setHistory(true)}>
        {t("stretch.stats.seeHistory")}
      </TextButton>
      {history && <StretchHistory log={log} onClose={() => setHistory(false)}/>}
    </Card>
  );
}
