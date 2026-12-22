import { useTranslation } from "react-i18next";
import { Page } from "../components/ui/Page";
import { currentLocaleTag } from "../i18n";
import { addDays, fmt, weekKey, ymd } from "../utils/format";
import { stretchWeeks } from "../utils/stretchSuggest";
import type { StretchLogEntry } from "../utils/stretchSuggest";
import { useToday } from "../hooks/useToday";

type StretchHistoryProps = {
  log: StretchLogEntry[];
  now?: Date | undefined;
  onClose: () => void;
};

const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));

/** The stretch log week by week: a tally per week, never a streak (docs/stretching.md). */
export function StretchHistory({ log, now, onClose }: StretchHistoryProps) {
  const { t } = useTranslation();
  const today = useToday();
  const day0 = now ? ymd(now) : today;
  const thisWeek = weekKey(day0);
  const lastWeek = weekKey(addDays(day0, -7));
  const weekLabel = (start: string) => start === thisWeek ? t("stretch.history.thisWeek")
    : start === lastWeek ? t("stretch.history.lastWeek") : t("stretch.history.weekOf", { date: fmt.sht(start) });
  const day = (e: StretchLogEntry) => new Date(e.date + "T12:00:00").toLocaleDateString(currentLocaleTag(), { weekday: "short", day: "numeric", month: "short" });
  const time = (e: StretchLogEntry) => new Date(e.at).toLocaleTimeString(currentLocaleTag(), { hour: "numeric", minute: "2-digit" });

  return (
    <Page title={t("stretch.history.title")} onBack={onClose} layer="over">
      {stretchWeeks(log).map(w => (
        <section key={w.start}>
          <div className="flex items-baseline justify-between gap-3 mb-1">
            <h3 className="text-sm font-semibold">{weekLabel(w.start)}</h3>
            <span className="text-xs text-fg-muted tabular-nums">
              {t("stretch.history.sessions", { count: w.entries.length })} · {t("stretch.sheet.minutes", { count: minutes(w.sec) })}
            </span>
          </div>
          <ul className="divide-y divide-line-subtle">
            {w.entries.map(e => (
              <li key={e.at} className="flex items-center gap-3 py-2">
                <span className="w-2 h-2 rounded-full bg-stretch-bright shrink-0" aria-hidden/>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm leading-snug">{t(`stretch.routines.${e.routine}.name`)}</span>
                  <span className="block text-xs text-fg-muted">{day(e)} · {time(e)}</span>
                </span>
                <span className="text-xs text-fg-subtle tabular-nums shrink-0">{t("stretch.sheet.minutes", { count: minutes(e.sec) })}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="text-xs text-fg-faint">{t("stretch.history.kept")}</p>
    </Page>
  );
}
