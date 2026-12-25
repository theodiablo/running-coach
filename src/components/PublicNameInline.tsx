import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Loader } from "lucide-react";
import { Button } from "./ui/Button";
import { INPUT_CLS } from "../constants";
import { currentUserId } from "../db";
import { fetchPublicName, normalizePublicName, publicNameIssue, savePublicName } from "../publicName";

// The one place a runner sets a public name from a sheet (race field, group invite and join):
// why, the field, what's wrong with it, save. `onSaved` fires only once the server has it.
type PublicNameInlineProps = {
  onSaved: (name: string) => void;
  onCancel?: (() => void) | undefined;
  autoFocus?: boolean;
};

export function PublicNameInline({ onSaved, onCancel, autoFocus = true }: PublicNameInlineProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const name = normalizePublicName(draft);
  const issue = name ? publicNameIssue(name) : null;

  const save = async () => {
    const uid = currentUserId();
    if (!uid || !name || issue) return;
    setSaving(true);
    setFailed(false);
    const ok = await savePublicName(uid, name);
    setSaving(false);
    if (!ok) { setFailed(true); return; }
    onSaved(name);
  };

  return (
    <div className="space-y-2 border-t border-line pt-2.5">
      <p className="text-xs text-fg-subtle leading-relaxed">{t("races.field.join.nameWhy")}</p>
      <input value={draft} onChange={e => setDraft(e.target.value)} autoComplete="nickname" autoFocus={autoFocus}
        aria-label={t("races.field.join.nameLabel")} placeholder={t("races.field.join.namePlaceholder")}
        aria-invalid={!!issue} aria-describedby={issue || failed ? "field-name-issue" : undefined} className={INPUT_CLS}/>
      {issue && <p id="field-name-issue" className="text-xs text-warn-fg">{t("settings.publicName.issue." + issue)}</p>}
      {failed && !issue && <p id="field-name-issue" className="text-xs text-warn-fg">{t("settings.publicName.error")}</p>}
      <div className="flex gap-2">
        {onCancel && (
          <Button variant="secondary" size="sm" onClick={onCancel}>{t("races.field.join.nameCancel")}</Button>
        )}
        <Button size="sm" className="flex-1" onClick={() => void save()} disabled={!name || !!issue || saving}>
          {saving && <Loader size={13} className="animate-spin"/>}{t("races.field.join.nameSave")}
        </Button>
      </div>
    </div>
  );
}

// A failed name read is a retry, never an empty field that a save would then overwrite.
export function PublicNameRetry({ onRead }: { onRead: (name: string | null) => void }) {
  const { t } = useTranslation();
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    const uid = currentUserId();
    if (!uid) return;
    setRetrying(true);
    const v = await fetchPublicName(uid);
    setRetrying(false);
    if (v !== undefined) onRead(v);
  };
  return (
    <div className="space-y-2">
      <p className="text-xs text-fg-subtle">{t("settings.publicName.loadError")}</p>
      <Button variant="secondary" size="sm" onClick={() => void retry()} disabled={retrying}>
        {retrying && <Loader size={13} className="animate-spin"/>}{t("settings.publicName.retry")}
      </Button>
    </div>
  );
}

// The runner's name on a group sheet: shown with a Change, or the field itself when there is none.
type PublicNameRowProps = {
  publicName: string | null | undefined;
  lead: (name: string) => ReactNode;
  onSaved: (name: string | null) => void;
};

export function PublicNameRow({ publicName, lead, onSaved }: PublicNameRowProps) {
  const { t } = useTranslation();
  const [changing, setChanging] = useState(false);
  if (publicName === undefined) return <PublicNameRetry onRead={onSaved}/>;
  if (!publicName || changing) {
    return (
      <div className="space-y-2">
        {publicName && <p className="text-sm text-fg-soft">{lead(publicName)}</p>}
        <PublicNameInline onSaved={name => { setChanging(false); onSaved(name); }} onCancel={publicName ? () => setChanging(false) : undefined}/>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3">
      <p className="flex-1 min-w-0 text-sm font-semibold text-fg-strong truncate">{lead(publicName)}</p>
      <Button variant="ghost" size="sm" onClick={() => setChanging(true)}>{t("races.group.invite.changeName")}</Button>
    </div>
  );
}
