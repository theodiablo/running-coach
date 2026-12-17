import { useTranslation } from "react-i18next";
import { DAYS } from "../constants";
import { dayName } from "../i18n";
import { fmt } from "../utils/format";
import type { PlanSessionInput } from "../utils/plan";

type SessionConfiguratorProps = {
  sessions: PlanSessionInput[];
  onChange: (sessions: PlanSessionInput[]) => void;
  // Optional coach-pick recommendation (dayOffset → minutes). A recommended day
  // that isn't selected shows as a dashed pill; a recommended duration that isn't
  // the current pick shows as a dashed chip — "tap to accept, or choose your own".
  recommend?: Record<number, number>;
  // Legend shown under the grid when `recommend` is provided (caller supplies the
  // localized string so this component stays namespace-agnostic).
  legend?: string;
};

// Pick training days and per-day durations; the longest becomes the long run.
export function SessionConfigurator({sessions, onChange, recommend, legend}: SessionConfiguratorProps) {
  const { t } = useTranslation();
  const toggle = (dOff: number) => {
    const has = sessions.find(s => s.dayOffset === dOff);
    if (has) {
      if (sessions.length <= 1) return;
      onChange(sessions.filter(s => s.dayOffset !== dOff));
    } else {
      // Seed a newly-added day with its coach-pick minutes when there is one.
      const seed = recommend?.[dOff] ?? 45;
      onChange(sessions.concat({dayOffset: dOff, minutes: seed}).sort((a, b) => a.dayOffset - b.dayOffset));
    }
  };
  const setMins = (dOff: number, m: number) => onChange(sessions.map(s => s.dayOffset === dOff ? {...s, minutes: m} : s));

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-7 gap-1">
        {DAYS.map((_, i) => {
          const sel = sessions.find(s => s.dayOffset === i);
          const rec = recommend?.[i] != null;
          const cls = sel
            ? "bg-accent text-fg"
            : rec
              ? "bg-transparent text-accent-fg-soft border border-dashed border-accent/70 hover:bg-accent/10"
              : "bg-raised text-fg-muted hover:text-fg hover:bg-raised-hover";
          return (
            <button key={i} onClick={() => toggle(i)}
              className={"py-2 rounded-lg text-xs font-semibold transition-colors " + cls}>
              {dayName(i)}
            </button>
          );
        })}
      </div>
      <div className="space-y-2">
        {sessions.slice().sort((a, b) => a.dayOffset - b.dayOffset).map(s => (
          <div key={s.dayOffset} className="flex items-center gap-3 bg-raised/60 rounded-xl px-3 py-2.5">
            <span className="text-sm font-bold text-accent-fg-soft w-8 flex-shrink-0">{dayName(s.dayOffset)}</span>
            <div className="grid grid-cols-6 gap-1 flex-1">
              {[20, 30, 45, 60, 75, 90, 120, 150, 180].map(m => {
                const isRec = recommend?.[s.dayOffset] === m;
                const cls = s.minutes === m
                  ? "bg-accent text-fg"
                  : isRec
                    ? "bg-transparent text-accent-fg-soft border border-dashed border-accent/70"
                    : "bg-raised-hover text-fg-muted hover:text-fg";
                return (
                  <button key={m} onClick={() => setMins(s.dayOffset, m)}
                    className={"py-1 rounded-md text-xs transition-colors " + cls}>
                    {fmt.mins(m)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {legend && <p className="text-xs text-fg-faint leading-snug">{legend}</p>}
      <p className="text-xs text-fg-faint text-center">{t("onboarding.sessions.longestNote")}</p>
    </div>
  );
}
