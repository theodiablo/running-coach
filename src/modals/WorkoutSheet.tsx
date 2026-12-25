import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { RecorderSheet, SheetLabel, Stepper } from "../components/RecorderSheet";
import { Notice } from "../components/ui/Notice";
import { Segmented } from "../components/ui/Segmented";
import { WorkoutTimeline } from "../components/WorkoutCard";
import { fmt, mmss } from "../utils/format";
import { SPEC_LIMITS, WORKOUT_TYPES, compileSpec, isOpenSpec, type WorkoutSpec } from "../utils/workoutSpec";
import { TextButton } from "../components/ui/TextButton";

// "Today's run": what this recording is — kind of run, distance or duration,
// structure, pace and heart-rate targets. Seeded from the plan session when
// there is one; edits apply to this run only (docs/guided-workouts.md).

type NumKey = keyof typeof SPEC_LIMITS;

const HR_ZONE_OPTIONS: ([number, number] | null)[] = [
  null, [1, 1], [2, 2], [2, 3], [3, 3], [3, 4], [4, 4], [4, 5], [5, 5],
];

const sameZone = (a: [number, number] | null, b: [number, number] | null) =>
  a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);

const DEFAULT_PACE = 330;

// "Course/marche" is wider than its cell on a small phone: let it wrap after the slash.
const breakable = (label: string) => label.split("/").map((part, i) => <Fragment key={part}>{i > 0 && <>/<wbr/></>}{part}</Fragment>);

function UnitSwitch<T extends string>({ value, options, onChange, label }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string;
}) {
  return (
    <span role="radiogroup" aria-label={label} className="mt-1 inline-flex gap-0.5 rounded-md bg-surface p-0.5">
      {options.map(([v, l]) => (
        // oxlint-disable-next-line local/no-raw-button -- small unit switch under a stepper label
        <button key={v} role="radio" aria-checked={v === value} onClick={() => onChange(v)}
          className={"rounded px-2 py-0.5 text-2xs " + (v === value ? "bg-raised-hover text-fg" : "text-fg-muted")}>{l}</button>
      ))}
    </span>
  );
}

export function WorkoutSheet({ spec, fromPlan, edited, band, zoneBpm, onChange, onRestore, onClose }: {
  spec: WorkoutSpec;
  /** Short description of the plan session this came from, or null on a free run. */
  fromPlan: string | null;
  edited: boolean;
  band: number;
  zoneBpm: (zone: [number, number] | null) => { lo: number; hi: number } | null;
  onChange: (spec: WorkoutSpec) => void;
  onRestore: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<WorkoutSpec>) => onChange({ ...spec, ...patch });
  const bump = (key: NumKey) => (dir: 1 | -1) => {
    const [step, min, max] = SPEC_LIMITS[key];
    const cur = key === "pace" ? spec.pace ?? DEFAULT_PACE : spec[key];
    set({ [key]: Math.min(max, Math.max(min, Math.round((cur + dir * step) * 10) / 10)) });
  };
  const zoneIdx = Math.max(0, HR_ZONE_OPTIONS.findIndex(z => sameZone(z, spec.hrZone)));
  const zone = spec.hrZone;
  const bpm = zoneBpm(zone);
  const mins = (m: number) => m > 0 ? t("tracker.guided.mins", { mins: m }) : t("tracker.setup.none");
  const preview = compileSpec(spec, { band, hr: bpm });

  return (
    <RecorderSheet title={t("tracker.setup.title.sheet")} onClose={onClose}>
      {fromPlan && (
        <Notice tone="accent">
          <div className="flex items-center gap-2">
            <span className="flex-1">{edited ? t("tracker.setup.thisRunOnly") : t("tracker.setup.fromPlan", { session: fromPlan })}</span>
            {edited && <TextButton tone="inherit" strong onClick={onRestore}>{t("tracker.setup.usePlan")}</TextButton>}
          </div>
        </Notice>
      )}

      <SheetLabel>{t("tracker.setup.typeLabel")}</SheetLabel>
      <Segmented variant="track-inset" size="sm" label={t("tracker.setup.typeLabel")} value={spec.type}
        options={WORKOUT_TYPES.map(v => ({ value: v, label: breakable(t("tracker.setup.type." + v)) }))}
        onChange={type => set({ type, ...(type === "tempo" || type === "intervals") && spec.pace == null ? { pace: DEFAULT_PACE } : {} })} />
      <p className="text-xs text-fg-muted">{t("tracker.setup.typeDesc." + spec.type)}</p>

      {spec.type === "regular" && (
        <>
          <SheetLabel>{t("tracker.setup.goal")}</SheetLabel>
          <Segmented variant="track-inset" size="sm" label={t("tracker.setup.goal")} value={spec.goal}
            options={(["open", "km", "time"] as const).map(v => ({ value: v, label: t("tracker.setup.goalOpt." + v) }))}
            onChange={goal => set({ goal })} />
          {spec.goal === "km" && <Stepper name={t("tracker.setup.distance")} value={`${spec.goalKm} km`} onStep={bump("goalKm")} />}
          {spec.goal === "time" && <Stepper name={t("tracker.setup.duration")} value={fmt.mins(spec.goalMin)} onStep={bump("goalMin")} />}
        </>
      )}

      {spec.type !== "regular" && (
        <>
          <SheetLabel>{t("tracker.setup.structure")}</SheetLabel>
          <Stepper name={t("tracker.guided.label.warmup")} value={mins(spec.warmMin)} muted={!spec.warmMin} onStep={bump("warmMin")} />
          {spec.type === "tempo" && (
            <Stepper name={t("tracker.setup.block")} onStep={bump(spec.blockUnit === "km" ? "blockKm" : "blockMin")}
              value={spec.blockUnit === "km" ? `${spec.blockKm} km` : mins(spec.blockMin)}>
              <UnitSwitch label={t("tracker.setup.block")} value={spec.blockUnit} onChange={blockUnit => set({ blockUnit })}
                options={[["km", "km"], ["min", "min"]]} />
            </Stepper>
          )}
          {spec.type === "intervals" && (
            <>
              <Stepper name={t("tracker.setup.reps")} value={String(spec.reps)} onStep={bump("reps")} />
              <Stepper name={t("tracker.setup.rep")} onStep={bump(spec.repUnit === "m" ? "repM" : "repSec")}
                value={spec.repUnit === "m" ? `${spec.repM} m` : mmss(spec.repSec)}>
                <UnitSwitch label={t("tracker.setup.rep")} value={spec.repUnit} onChange={repUnit => set({ repUnit })}
                  options={[["m", t("tracker.setup.unitDist")], ["sec", t("tracker.setup.unitTime")]]} />
              </Stepper>
              <Stepper name={t("tracker.guided.label.recover")} onStep={bump(spec.recUnit === "m" ? "recM" : "recSec")}
                value={spec.recUnit === "m" ? `${spec.recM} m` : mmss(spec.recSec)}>
                <UnitSwitch label={t("tracker.guided.label.recover")} value={spec.recUnit} onChange={recUnit => set({ recUnit })}
                  options={[["sec", t("tracker.setup.unitTime")], ["m", t("tracker.setup.unitDist")]]} />
              </Stepper>
            </>
          )}
          {spec.type === "runwalk" && (
            <>
              <Stepper name={t("tracker.guided.label.run")} value={mmss(spec.runSec)} onStep={bump("runSec")} />
              <Stepper name={t("tracker.guided.label.walk")} value={mmss(spec.walkSec)} onStep={bump("walkSec")} />
            </>
          )}
          {spec.type !== "runwalk" && (
            <Stepper name={t("tracker.guided.label.cooldown")} value={mins(spec.coolMin)} muted={!spec.coolMin} onStep={bump("coolMin")} />
          )}
        </>
      )}

      <SheetLabel>{t("tracker.setup.targets")}</SheetLabel>
      {spec.type !== "runwalk" && (
        <Stepper name={t(spec.type === "regular" ? "tracker.setup.pace" : "tracker.setup.workPace")}
          value={spec.pace ? `${fmt.pace(spec.pace)} /km` : t("tracker.setup.noTarget")} muted={!spec.pace}
          onStep={dir => spec.pace ? bump("pace")(dir) : set({ pace: DEFAULT_PACE })}>
          <UnitSwitch label={t("tracker.setup.pace")} value={spec.pace ? "set" : "none"}
            onChange={v => set({ pace: v === "set" ? spec.pace ?? DEFAULT_PACE : null })}
            options={[["set", t("tracker.setup.set")], ["none", t("tracker.setup.none")]]} />
        </Stepper>
      )}
      <Stepper name={t("tracker.setup.heartRate")} muted={!zone}
        value={zone ? `Z${zone[0]}${zone[1] !== zone[0] ? "-" + zone[1] : ""}${bpm ? ` · ${bpm.lo}-${bpm.hi}` : ""}` : t("tracker.setup.noTarget")}
        onStep={dir => set({ hrZone: HR_ZONE_OPTIONS[Math.min(HR_ZONE_OPTIONS.length - 1, Math.max(0, zoneIdx + dir))] ?? null })} />
      {zone && !bpm && <p className="text-xs text-warn-fg/90">{t("tracker.setup.noProfile")}</p>}

      {!isOpenSpec(spec) && <div className="pt-1"><WorkoutTimeline workout={preview} pace={spec.pace} /></div>}
    </RecorderSheet>
  );
}
