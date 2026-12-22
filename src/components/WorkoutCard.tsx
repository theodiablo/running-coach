import { forwardRef } from "react";
import { useTranslation } from "react-i18next";
import { TCLR } from "../constants";
import { isOpenSpec, stepWeights, type WorkoutSpec } from "../utils/workoutSpec";
import { workoutSub, workoutTitle } from "../utils/workoutCopy";
import type { Workout, WorkoutStepKind } from "../utils/workout";

// The recorder's "Today's run" card: what the run is, at a glance. Tapping it
// opens WorkoutSheet before Start; once running the guided panel takes over.

const STEP_BG: Record<WorkoutStepKind, string> = {
  warmup: "bg-ok-bright", cooldown: "bg-ok-bright", work: "bg-accent-fg", steady: "bg-accent-fg",
  recover: "bg-info-bright", run: "bg-accent-fg", walk: "bg-type-walk",
};

const SPEC_PLAN_TYPE = { regular: "EASY", tempo: "TEMPO", intervals: "INTERVALS", runwalk: "WALK" } as const;

export function WorkoutTimeline({ workout, pace }: { workout: Workout; pace: number | null }) {
  const weights = stepWeights(workout, pace);
  return (
    <div className="flex h-2 gap-0.5 overflow-hidden rounded bg-page" aria-hidden>
      {workout.steps.map((s, i) => (
        <span key={i} className={STEP_BG[s.kind] + (workout.steps.length === 1 && s.m == null && s.sec == null ? " opacity-40" : "")}
          style={{ flex: weights[i] }} />
      ))}
    </div>
  );
}

type WorkoutCardProps = {
  spec: WorkoutSpec;
  workout: Workout;
  hr: { lo: number; hi: number } | null;
  /** The plan session's type, while the runner hasn't changed the kind of run. */
  planType?: string | null;
  edited: boolean;
  onEdit: () => void;
  className?: string;
};

export const WorkoutCard = forwardRef<HTMLButtonElement, WorkoutCardProps>(
  function WorkoutCard({ spec, workout, hr, planType, edited, onEdit, className = "" }, ref) {
    const { t } = useTranslation();
    const typeKey = planType || SPEC_PLAN_TYPE[spec.type];
    const badge = !planType && spec.type === "regular" ? t("tracker.setup.badge.run")
      : spec.type === "runwalk" ? t("tracker.setup.type.runwalk") : t("common.types." + typeKey);
    return (
      // oxlint-disable-next-line local/no-raw-button -- the whole workout card is the control
      <button ref={ref} onClick={onEdit} aria-label={t("tracker.setup.edit")}
        className={"w-full text-left bg-surface hover:bg-raised/70 border border-line rounded-xl px-3 py-2.5 space-y-2 transition-colors " + className}>
        <span className="flex items-center gap-2">
          <span className={"text-2xs font-bold " + ((TCLR as Record<string, string>)[typeKey] || "text-fg-subtle")}>{badge}</span>
          <span className="flex-1 min-w-0 truncate text-sm font-semibold text-fg">{workoutTitle(spec, t)}</span>
          <span className="text-xs font-semibold text-accent-fg-soft">{t("tracker.setup.editShort")}</span>
        </span>
        {!isOpenSpec(spec) && <WorkoutTimeline workout={workout} pace={spec.pace} />}
        <span className="block text-xs text-fg-muted">
          {workoutSub(spec, hr, t)}
          {edited && <span className="text-accent-fg-soft"> · {t("tracker.setup.changed")}</span>}
        </span>
      </button>
    );
  });
