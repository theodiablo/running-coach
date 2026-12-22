import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelSheet } from "../components/ui/PanelSheet";
import { Button } from "../components/ui/Button";
import { Check } from "lucide-react";
import { RunFields } from "../components/RunFields";
import { runFormComplete, runFormErrors, runFormHasDetail, runFormToPatch, runToForm, setRunField, type RunFormValues } from "../utils/runForm";
import type { Run, RunPatch } from "../types";

type EditRunModalProps = {
  run: Run;
  onSave: (patch: RunPatch) => void;
  onClose: () => void;
};

// Edit an existing run — mirrors the fields on the Log a Run form.
export function EditRunModal({run, onSave, onClose}: EditRunModalProps) {
  const { t } = useTranslation();
  const [f, setF] = useState<RunFormValues>(() => runToForm(run));
  const [attempted, setAttempted] = useState(false);
  const set = (k: keyof RunFormValues, v: string | number) => setF(prev => setRunField(prev, k, v));

  const save = () => {
    if (!runFormComplete(f)) { setAttempted(true); return; }
    onSave(runFormToPatch(f));
    onClose();
  };

  return (
    <PanelSheet title={t("log.edit.title")} onClose={onClose}>
      {/* An edit usually targets one field, which may be a detail one —
          so open the section whenever this run has any detail to edit. */}
      <RunFields form={f} onChange={set} phScope="log.edit"
        errors={attempted ? runFormErrors(f) : null}
        detailsOpen={runFormHasDetail(runToForm(run))}/>
      <Button size="xl" fullWidth onClick={save}><Check size={18}/>{t("log.edit.saveChanges")}</Button>
    </PanelSheet>
  );
}
