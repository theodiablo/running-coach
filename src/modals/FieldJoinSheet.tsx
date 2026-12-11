import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { ToggleSwitch } from "../components/ToggleSwitch";
import type { FieldChoice, MyMembership } from "../raceField";

// How the runner appears in one race's field: by name, as a number, or not at all
// (docs/race-field.md). Dismissing it is "not this time".
type FieldJoinSheetProps = {
  publicName: string | null;
  current: MyMembership | null;
  // The others already in the field, when it's open; null shows the "be one of the first" line.
  others: number | null;
  hasGoal: boolean;
  onSetName: () => void;
  onDone: (choice: FieldChoice, showGoal: boolean) => Promise<boolean>;
  onClose: () => void;
};

export function FieldJoinSheet({ publicName, current, others, hasGoal, onSetName, onDone, onClose }: FieldJoinSheetProps) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<FieldChoice>(current?.visibility ?? (publicName ? "named" : "count"));
  const [showGoal, setShowGoal] = useState(current ? current.goalSec != null : false);
  const [saving, setSaving] = useState(false);

  const done = async () => {
    setSaving(true);
    const picked: FieldChoice = choice === "named" && !publicName ? "count" : choice;
    const ok = await onDone(picked, picked === "named" && showGoal && hasGoal);
    setSaving(false);
    if (ok) onClose();
  };

  const option = (id: FieldChoice, title: string, hint: string, disabled = false) => {
    const on = choice === id;
    return (
      <button key={id} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => setChoice(id)}
        className={"w-full flex items-center gap-3 min-h-[56px] px-3.5 py-2.5 rounded-xl border text-left transition-colors disabled:opacity-50 "
          + (on ? "border-orange-500 bg-orange-500/10" : "border-line-strong hover:border-line-hover")}>
        <span className={"shrink-0 w-5 h-5 rounded-full box-border " + (on ? "border-[6px] border-orange-500" : "border-2 border-line-hover")}/>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-slate-100">{title}</span>
          <span className="block text-xs text-fg-muted">{hint}</span>
        </span>
      </button>
    );
  };

  return (
    <Sheet onClose={onClose} label={t("races.field.join.title")} spacing="loose">
      <div>
        <h3 className="text-base font-bold text-fg">{t("races.field.join.title")}</h3>
        <p className="text-sm text-fg-subtle mt-1">
          {others != null ? t("races.field.join.bodyOpen", { count: others }) : t("races.field.join.bodyFirst")}
        </p>
      </div>

      <div role="radiogroup" aria-label={t("races.field.join.how")} className="space-y-2">
        {publicName
          ? option("named", t("races.field.join.named", { name: publicName }), t("races.field.join.namedHint"))
          : option("named", t("races.field.join.namedNoName"), t("races.field.join.namedNoNameHint"), true)}
        {option("count", t("races.field.join.count"), t("races.field.join.countHint"))}
        {option("none", t("races.field.join.none"), t("races.field.join.noneHint"))}
      </div>
      {!publicName && (
        <button type="button" onClick={onSetName} className="text-xs font-semibold text-accent-fg-soft hover:text-orange-200 px-1">
          {t("races.field.join.setName")}
        </button>
      )}

      {choice === "named" && publicName && hasGoal && (
        <div className="flex items-center gap-3 rounded-xl bg-slate-900/60 px-3.5 py-2.5">
          <span className="flex-1 text-sm text-fg-soft">{t("races.field.join.goal")}</span>
          <ToggleSwitch on={showGoal} onToggle={() => setShowGoal(v => !v)} label={t("races.field.join.goal")}/>
        </div>
      )}
      {current?.visibility === "named" && choice === "count" && (
        <p className="text-xs text-fg-muted">{t("races.field.join.nameLeaves")}</p>
      )}

      <button type="button" onClick={done} disabled={saving}
        className="w-full flex items-center justify-center gap-2 bg-accent hover:bg-accent-strong disabled:opacity-60 text-fg py-3 rounded-xl text-sm font-bold transition-colors">
        {saving && <Loader size={15} className="animate-spin"/>}{t("races.field.join.done")}
      </button>
      <p className="text-xs text-fg-faint text-center">{t("races.field.join.footer")}</p>
    </Sheet>
  );
}
