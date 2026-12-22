import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Plus } from "lucide-react";
import { INPUT_CLS } from "../../constants";
import { durToSec } from "../../utils/runForm";
import { DurationInput } from "../DurationInput";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import type { JoinedEdition } from "../../types";

// A participation's catalogue edition, or the snapshot standing in for one the catalogue lost.
export type JoinedRace = Omit<Partial<JoinedEdition>, "edition"> & {
  name: string;
  raceId: string;
  edition: JoinedEdition["edition"];
  orphan?: boolean;
};

// Amber "this is user-submitted" tag for any unverified race/edition.
export function UnverifiedTag() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1 text-2xs font-semibold text-warn-fg bg-warn/10 border border-warn/25 px-1.5 py-0.5 rounded-md">
      <AlertTriangle size={10}/>{t("races.unverifiedTag")}
    </span>
  );
}

type ResultFormProps = {
  joined: JoinedRace;
  onSave: (joined: JoinedRace, timeSec: number, notes: string, alsoLog: boolean) => void;
  onCancel: () => void;
};

// Finish time for a race done. Also adds a RACE run by default, so the result reaches History,
// Stats and predictions.
export function ResultForm({ joined, onSave, onCancel }: ResultFormProps) {
  const { t } = useTranslation();
  const [dur, setDur] = useState("");
  const [notes, setNotes] = useState("");
  const [alsoLog, setAlsoLog] = useState(true);
  const id = "race-result-" + joined.edition.id;

  const submit = () => {
    const sec = durToSec(dur);
    if (!sec) return;
    onSave(joined, sec, notes, alsoLog);
  };

  return (
    <div className="mt-3 pt-3 border-t border-line/50 space-y-3 w-full">
      <Field id={id} label={t("races.result.finishTime")}>
        <DurationInput id={id} value={dur} onChange={setDur} placeholder={t("races.goal.placeholder")}
          className={INPUT_CLS + " text-lg font-semibold tabular-nums text-center"}/>
      </Field>
      <input aria-label={t("races.result.notesPlaceholder")} value={notes} onChange={e => setNotes(e.target.value)} placeholder={t("races.result.notesPlaceholder")} className={INPUT_CLS}/>
      <label className="flex items-center gap-2 text-xs text-fg-subtle">
        <input type="checkbox" checked={alsoLog} onChange={e => setAlsoLog(e.target.checked)} className="accent-accent"/>
        {t("races.result.alsoLog")}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button className="grow-[99] whitespace-nowrap" onClick={submit} disabled={!durToSec(dur)}><Plus size={14}/>{t("races.result.save")}</Button>
        <Button variant="ghost" className="grow" onClick={onCancel}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}

// Inline "report this race" form → race_reports + maintainer notification.
const REPORT_REASONS = [
  { value: "Wrong date", key: "wrongDate" },
  { value: "Wrong distance / details", key: "wrongDistance" },
  { value: "Duplicate", key: "duplicate" },
  { value: "Doesn't exist / spam", key: "spam" },
  { value: "Other", key: "other" },
];
type ReportFormProps = { onSubmit: (reason: string, note: string) => void; onCancel: () => void };

export function ReportForm({ onSubmit, onCancel }: ReportFormProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState(REPORT_REASONS[0]!.value);
  const [note, setNote] = useState("");
  return (
    <div className="space-y-2">
      <Field id="race-report-reason" label={t("races.report.title")}>
      <select id="race-report-reason" value={reason} onChange={e => setReason(e.target.value)} className={INPUT_CLS}>
        {REPORT_REASONS.map(r => <option key={r.value} value={r.value}>{t("races.report.reasons." + r.key)}</option>)}
      </select>
      </Field>
      <input aria-label={t("races.report.notePlaceholder")} value={note} onChange={e => setNote(e.target.value)} placeholder={t("races.report.notePlaceholder")} className={INPUT_CLS}/>
      <div className="flex flex-wrap gap-2">
        <Button className="grow-[99] whitespace-nowrap" onClick={() => onSubmit(reason, note)}>{t("races.report.send")}</Button>
        <Button variant="ghost" className="grow" onClick={onCancel}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}
