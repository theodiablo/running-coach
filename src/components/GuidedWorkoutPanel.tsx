import { Flag } from "lucide-react";
import { useTranslation } from "react-i18next";
import { fmt } from "../utils/format";
import type { GuidedDisplay } from "../hooks/useGuidedWorkout";

// The in-run guided card (docs/guided-workouts.md): current step + big
// remaining figure + live pace / heart-rate verdicts + next-step preview.
// Pure presentation — all state comes from useGuidedWorkout in LiveRunTracker.

type GuidedWorkoutPanelProps = {
  display: GuidedDisplay;
  /** Verdict/remaining only mean something mid-run. */
  live: boolean;
  hr?: { lo: number; hi: number } | null;
};

const KIND_CLR: Record<string, string> = {
  warmup: "text-ok-bright",
  work: "text-accent-fg",
  steady: "text-accent-fg",
  recover: "text-info-bright",
  cooldown: "text-ok-bright",
  run: "text-accent-fg",
  walk: "text-type-walk",
};

const VERDICT = {
  on:   { cls: "bg-ok/15 border-ok/40 text-ok-fg", key: "tracker.guided.pace.on" },
  slow: { cls: "bg-info/15 border-info/40 text-info-fg",             key: "tracker.guided.pace.slow" },
  fast: { cls: "bg-warn/15 border-warn/40 text-warn-fg",       key: "tracker.guided.pace.fast" },
};

export function GuidedWorkoutPanel({ display, live, hr }: GuidedWorkoutPanelProps) {
  const { t } = useTranslation();

  if (display.finished) {
    return (
      <div className="bg-surface rounded-xl px-3 py-2.5 border border-ok/40 flex items-center gap-2.5">
        <Flag size={16} className="text-ok-bright shrink-0" />
        <p className="flex-1 text-sm text-emerald-200">{t("tracker.guided.done")}</p>
      </div>
    );
  }

  const remaining = display.remaining.m != null
    ? (display.remaining.m >= 1000 ? (display.remaining.m / 1000).toFixed(2) + " km" : display.remaining.m + " m")
    : display.remaining.sec != null ? fmt.dur(display.remaining.sec)
    : null;
  const verdict = live && display.verdict ? VERDICT[display.verdict] : null;
  const step = display.step;
  const targets = [step.pace ? fmt.pace(step.pace) + "/km" : "", step.hrHi != null && hr ? `${hr.lo}-${hr.hi} bpm` : ""].filter(Boolean).join(" · ");

  return (
    <div className="bg-surface rounded-xl px-3 py-2.5 border border-line space-y-1.5">
      <div className="flex items-center gap-2">
        <span className={"text-xs font-bold uppercase tracking-wide " + (KIND_CLR[step.kind] || "text-fg-subtle")}>
          {display.label}
        </span>
        {display.detail && <span className="text-xs text-fg-muted truncate">{display.detail}</span>}
        <span className="flex-1" />
        {verdict && (
          <span className={"text-2xs font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 border " + verdict.cls}>
            {t(verdict.key)}
          </span>
        )}
        {live && display.hrHigh && (
          <span className="text-2xs font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 border bg-danger/15 border-danger/40 text-danger-fg-soft">
            {t("tracker.guided.hrHigh")}
          </span>
        )}
      </div>
      {remaining != null && (
        <div className="flex items-end gap-2.5">
          <p className="text-3xl font-bold text-fg leading-none tabular-nums">{remaining}</p>
          {live && <p className="text-2xs text-fg-muted uppercase tracking-wide pb-0.5">{t("tracker.guided.left")}</p>}
          {targets && <p className="ml-auto text-2xs text-fg-muted pb-0.5">{targets}</p>}
        </div>
      )}
      {remaining == null && targets && <p className="text-2xs text-fg-muted">{t("tracker.guided.target", { targets })}</p>}
      {display.nextLabel && (
        <p className="text-2xs text-fg-faint">{t("tracker.guided.next", { step: display.nextLabel })}</p>
      )}
    </div>
  );
}
