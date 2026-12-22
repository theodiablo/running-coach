import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ChevronDown, Plus } from "lucide-react";
import { INPUT_CLS, INPUT_ERR_CLS, LABEL_CLS } from "../constants";
import { RUN_ACTIVITIES, isCrossTraining } from "../types";
import { DurationInput } from "./DurationInput";
import { Field } from "./ui/Field";
import { Notice } from "./ui/Notice";
import { fmt } from "../utils/format";
import { EFFORT_UNSET, durToSec, paceWarning, type RunFormErrors, type RunFormValues } from "../utils/runForm";

const RUN_TYPES = ["EASY", "TEMPO", "LONG", "INTERVALS", "RACE", "WALK", "OTHER"];

// Two tiers: what a run needs (when, what, how far, how long) is always visible;
// HR, elevation, effort and notes sit behind one row, which opens filled when the
// form already carries any of them (import, edit) so nothing arrives hidden.
type RunFieldsProps = {
  form: RunFormValues;
  onChange: (key: keyof RunFormValues, value: string | number) => void;
  // Log teaches with "e.g. 8.5"; Edit shows a bare "8.5" next to a filled field.
  phScope: "log.fields" | "log.edit";
  // Slot under the HR row — Log uses it for the pending-HR note.
  afterHr?: ReactNode;
  // Set once a save has been attempted, so the required fields explain
  // themselves in place rather than through a banner off the top of the screen.
  errors?: RunFormErrors | null;
  detailsOpen?: boolean;
};

export function RunFields({ form: f, onChange: set, phScope, afterHr, errors, detailsOpen = false }: RunFieldsProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(detailsOpen);
  // Literal keys, not t(phScope + ".kmPh"): i18n.test.ts's dangling-key scanner
  // only sees literals, and these would silently rot in a locale-file cleanup.
  const ph = phScope === "log.edit"
    ? { km: t("log.edit.kmPh"), avgHr: t("log.edit.avgHrPh"), maxHr: t("log.edit.maxHrPh"), elev: t("log.edit.elevPh") }
    : { km: t("log.fields.kmPh"), avgHr: t("log.fields.avgHrPh"), maxHr: t("log.fields.maxHrPh"), elev: t("log.fields.elevPh") };
  const isCross = isCrossTraining(f);
  const optional = <span className="text-fg-faint">{t("log.fields.optional")}</span>;
  // The one number that confirms the entry at a glance — and exposes 80 km or
  // 4 minutes as the typo it is. Meaningless without a running distance.
  const sec = durToSec(f.dur);
  const km = parseFloat(f.km);
  const pace = !isCross && km > 0 && sec > 0 ? sec / km : 0;
  const warning = paceWarning(f);

  const effort = Number(f.effort);

  // Ids are scoped per form instance so the Log view and an open Edit modal
  // can't collide on them, which would point a label at the wrong input.
  const fid = (name: string) => (phScope === "log.edit" ? "edit-" : "log-") + name;
  const durId = fid("dur");
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field id={fid("date")} label={t("log.fields.date")}>
          <input id={fid("date")} type="date" value={f.date} onChange={e => set("date", e.target.value)} className={INPUT_CLS}/></Field>
        <Field id={fid("type")} label={t("log.fields.type")}>
          <select id={fid("type")} value={f.type} onChange={e => set("type", e.target.value)} className={INPUT_CLS}>
            {RUN_TYPES.map(ty =>
              <option key={ty} value={ty}>{t("common.types." + ty, { defaultValue: ty })}</option>)}
          </select>
        </Field>
      </div>
      {/* Cross-training only: which machine. It gets no distance field — a
          bike's kilometres are not running kilometres, and letting them in
          distorts volume, pace, PBs and the plan's fitness signal. */}
      {isCross && (
        <Field id={fid("activity")} label={t("log.fields.activity")}>
          <select id={fid("activity")} value={f.activity} onChange={e => set("activity", e.target.value)} className={INPUT_CLS}>
            <option value="">{t("log.fields.activityNone")}</option>
            {RUN_ACTIVITIES.map(a =>
              <option key={a} value={a}>{t("common.activities." + a)}</option>)}
          </select>
        </Field>
      )}
      {!isCross && (
        <Field id={fid("km")} label={t("log.fields.distanceKm")} error={errors?.km && t("log.validation.km")}>
          <input id={fid("km")} type="number" step="0.01" min="0" placeholder={ph.km} value={f.km}
            aria-invalid={errors?.km || undefined} aria-describedby={errors?.km ? fid("km") + "-err" : undefined}
            onChange={e => set("km", e.target.value)} className={errors?.km ? INPUT_ERR_CLS : INPUT_CLS}/>
        </Field>
      )}
      <Field id={durId} label={t("log.fields.duration")} hint={!f.dur && t("log.fields.durationHint")}
        error={errors?.duration && t("log.validation.duration")}>
        <DurationInput id={durId} value={f.dur} onChange={v => set("dur", v)}
          placeholder={t("log.fields.durationPh")}
          {...(errors?.duration && { "aria-invalid": true as const })}
          aria-describedby={errors?.duration ? durId + "-err" : f.dur ? undefined : durId + "-hint"}
          className={(errors?.duration ? INPUT_ERR_CLS : INPUT_CLS) + " text-lg font-semibold tabular-nums text-center"}/>
      </Field>

      {warning && (
        <Notice tone="warn" live icon={<AlertTriangle size={14}/>}>
          {t(warning.kind === "fast" ? "log.fields.paceFast" : "log.fields.paceSlow", { pace: fmt.pace(warning.pace) })}
        </Notice>
      )}
      {pace > 0 && !warning && (
        <div className="flex items-baseline justify-between rounded-xl bg-accent/10 border border-accent/25 px-4 py-2.5">
          <span className="text-xs text-fg-muted">{t("log.fields.paceLabel")}</span>
          <span className="text-base font-bold text-accent-fg-soft tabular-nums">{fmt.pace(pace)}/km</span>
        </div>
      )}
      {isCross && <p className="text-xs text-fg-faint">{t("log.fields.crossNoDistance")}</p>}

      {!open && (
        // oxlint-disable-next-line local/no-raw-button -- dashed add row, no row primitive has a dashed outline
        <button type="button" onClick={() => setOpen(true)} aria-expanded={false} aria-controls={fid("details")}
          className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-dashed border-line-strong text-fg-muted hover:text-fg-soft hover:border-line-hover text-sm font-medium transition-colors">
          <Plus size={14}/>{isCross ? t("log.fields.addDetailsCross") : t("log.fields.addDetails")}
          <ChevronDown size={14}/>
        </button>
      )}

      {open && (
        <div id={fid("details")} className="space-y-4 animate-expand">
          <div className="grid grid-cols-2 gap-2">
            <Field id={fid("hr")} label={<>{t("log.fields.avgHr")} {optional}</>}>
              <input id={fid("hr")} type="number" min="0" max="250" placeholder={ph.avgHr} value={f.hr} onChange={e => set("hr", e.target.value)} className={INPUT_CLS}/></Field>
            <Field id={fid("hrMax")} label={<>{t("log.fields.maxHr")} {optional}</>}>
              <input id={fid("hrMax")} type="number" min="0" max="250" placeholder={ph.maxHr} value={f.hrMax} onChange={e => set("hrMax", e.target.value)} className={INPUT_CLS}/></Field>
          </div>
          {afterHr}
          {!isCross && (
            <Field id={fid("elev")} label={<>{t("log.fields.elevM")} {optional}</>}>
              <input id={fid("elev")} type="number" placeholder={ph.elev} value={f.elev} onChange={e => set("elev", e.target.value)} className={INPUT_CLS}/></Field>
          )}
          <div>
            <label className={LABEL_CLS}>
              {t("log.fields.effort")} <span className={effort > EFFORT_UNSET ? "text-fg font-semibold" : "text-fg-faint"}>
                {effort > EFFORT_UNSET ? t("log.fields.effortValue", { value: effort }) : t("log.fields.effortUnset")}
              </span>
            </label>
            {/* 0 is "didn't say", not an intensity — see EFFORT_UNSET. */}
            <input type="range" min="0" max="10" value={effort} onChange={e => set("effort", e.target.value)}
              aria-label={t("log.fields.effort")}
              aria-valuetext={effort > EFFORT_UNSET ? t("log.fields.effortValue", { value: effort }) : t("log.fields.effortUnset")}
              className="w-full accent-accent"/>
            <div className="flex justify-between text-2xs text-fg-faint -mt-0.5">
              <span>{t("log.fields.effortEasy")}</span>
              <span>{t("log.fields.effortSteady")}</span>
              <span>{t("log.fields.effortMax")}</span>
            </div>
          </div>
          <Field id={fid("notes")} label={<>{t("log.fields.notes")} {optional}</>}>
            <textarea id={fid("notes")} rows={2} placeholder={t("log.fields.notesPh")} value={f.notes}
              onChange={e => set("notes", e.target.value)} className={INPUT_CLS + " resize-none"}/></Field>
        </div>
      )}
    </>
  );
}
