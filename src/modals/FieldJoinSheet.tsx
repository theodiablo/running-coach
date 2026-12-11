import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { Button } from "../components/ui/Button";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { INPUT_CLS } from "../constants";
import { currentUserId } from "../db";
import { normalizePublicName, publicNameIssue, savePublicName } from "../publicName";
import type { FieldChoice, MyMembership } from "../raceField";

// How the runner appears in one race's field (docs/race-field.md): count me in or not, and,
// when in, whether by name. A runner with no public name sets one right here.
type FieldJoinSheetProps = {
  publicName: string | null;
  current: MyMembership | null;
  // The others already in the field, when it's open; null shows the "be one of the first" line.
  others: number | null;
  hasGoal: boolean;
  onNameSaved: (name: string) => void;
  onDone: (choice: FieldChoice, showGoal: boolean) => Promise<boolean>;
  onClose: () => void;
};

export function FieldJoinSheet({ publicName, current, others, hasGoal, onNameSaved, onDone, onClose }: FieldJoinSheetProps) {
  const { t } = useTranslation();
  const [inField, setInField] = useState(true);
  // A runner who chose a public name means to be seen by it; a sharing switch otherwise starts off.
  const [showName, setShowName] = useState(current ? current.visibility === "named" : !!publicName);
  const [showGoal, setShowGoal] = useState(current ? current.goalSec != null : false);
  const [settingName, setSettingName] = useState(false);
  const [draft, setDraft] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [nameFailed, setNameFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const name = normalizePublicName(draft);
  const issue = name ? publicNameIssue(name) : null;
  const named = inField && showName && !!publicName;

  const toggleName = () => {
    if (showName) { setShowName(false); return; }
    if (publicName) setShowName(true); else setSettingName(true);
  };

  const saveName = async () => {
    const uid = currentUserId();
    if (!uid || !name || issue) return;
    setSavingName(true);
    setNameFailed(false);
    const ok = await savePublicName(uid, name);
    setSavingName(false);
    if (!ok) { setNameFailed(true); return; }
    onNameSaved(name);
    setSettingName(false);
    setShowName(true);
  };

  const done = async () => {
    setSaving(true);
    const ok = await onDone(!inField ? "none" : named ? "named" : "count", named && showGoal && hasGoal);
    setSaving(false);
    if (ok) onClose();
  };

  const option = (on: boolean, title: string, hint: string, pick: () => void) => (
    <button type="button" role="radio" aria-checked={on} onClick={pick}
      className={"w-full flex items-center gap-3 min-h-[56px] px-3.5 py-2.5 rounded-xl border text-left transition-colors "
        + (on ? "border-orange-500 bg-orange-500/10" : "border-line-strong hover:border-line-hover")}>
      <span className={"shrink-0 w-5 h-5 rounded-full box-border " + (on ? "border-[6px] border-orange-500" : "border-2 border-line-hover")}/>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-slate-100">{title}</span>
        <span className="block text-xs text-fg-muted">{hint}</span>
      </span>
    </button>
  );

  return (
    <Sheet onClose={onClose} label={t("races.field.join.title")} spacing="loose">
      <div>
        <h3 className="text-base font-bold text-fg">{t("races.field.join.title")}</h3>
        <p className="text-sm text-fg-subtle mt-1">
          {others != null ? t("races.field.join.bodyOpen", { count: others }) : t("races.field.join.bodyFirst")}
        </p>
      </div>

      <div role="radiogroup" aria-label={t("races.field.join.how")} className="space-y-2">
        {option(inField, t("races.field.join.in"), t("races.field.join.inHint"), () => setInField(true))}
        {option(!inField, t("races.field.join.none"), t("races.field.join.noneHint"), () => { setInField(false); setSettingName(false); setDraft(""); })}
      </div>

      {inField && (
        <div className="rounded-xl bg-slate-900/60 px-3.5 py-2.5 space-y-2.5">
          <div className="flex items-center gap-3">
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-fg-soft">
                {publicName ? t("races.field.join.showAs", { name: publicName }) : t("races.field.join.showName")}
              </span>
              <span className="block text-xs text-fg-muted">{t("races.field.join.showNameHint")}</span>
            </span>
            <ToggleSwitch on={showName && !!publicName} onToggle={toggleName} label={t("races.field.join.showName")}/>
          </div>

          {settingName && !publicName && (
            <div className="space-y-2 border-t border-line pt-2.5">
              <p className="text-xs text-fg-subtle leading-relaxed">{t("races.field.join.nameWhy")}</p>
              <input value={draft} onChange={e => setDraft(e.target.value)} autoComplete="nickname" autoFocus
                aria-label={t("races.field.join.nameLabel")} placeholder={t("races.field.join.namePlaceholder")}
                aria-invalid={!!issue} aria-describedby={issue || nameFailed ? "field-name-issue" : undefined} className={INPUT_CLS}/>
              {issue && <p id="field-name-issue" className="text-xs text-amber-300">{t("settings.publicName.issue." + issue)}</p>}
              {nameFailed && !issue && <p id="field-name-issue" className="text-xs text-amber-300">{t("settings.publicName.error")}</p>}
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={() => { setSettingName(false); setDraft(""); }}>
                  {t("races.field.join.nameCancel")}
                </Button>
                <Button size="sm" className="flex-1" onClick={() => void saveName()} disabled={!name || !!issue || savingName}>
                  {savingName && <Loader size={13} className="animate-spin"/>}{t("races.field.join.nameSave")}
                </Button>
              </div>
            </div>
          )}

          {named && hasGoal && (
            <div className="flex items-center gap-3 border-t border-line pt-2.5">
              <span className="flex-1 text-sm text-fg-soft">{t("races.field.join.goal")}</span>
              <ToggleSwitch on={showGoal} onToggle={() => setShowGoal(v => !v)} label={t("races.field.join.goal")}/>
            </div>
          )}
        </div>
      )}
      {current?.visibility === "named" && inField && !named && (
        <p className="text-xs text-fg-muted">{t("races.field.join.nameLeaves")}</p>
      )}

      <Button size="lg" fullWidth onClick={done} disabled={saving || settingName} className="font-bold">
        {saving && <Loader size={15} className="animate-spin"/>}{t("races.field.join.done")}
      </Button>
      <p className="text-xs text-fg-faint text-center">{t("races.field.join.footer")}</p>
    </Sheet>
  );
}
