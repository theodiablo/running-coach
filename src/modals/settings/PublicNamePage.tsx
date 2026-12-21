import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Loader, X } from "lucide-react";
import { INPUT_CLS, LABEL_CLS } from "../../constants";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { ConfirmButtons } from "../../components/ModalPrimitives";
import { fmt } from "../../utils/format";
import { fetchMyGroups, leaveGroup } from "../../raceGroup";
import { listKnownRaces } from "../../races";
import { currentUserId } from "../../db";
import { fetchPublicName, normalizePublicName, publicNameIssue, savePublicName } from "../../publicName";

// Settings › Account › Public name: the one name other runners can see, and only in a
// race field the runner chose to appear in by name (docs/race-field.md), and the name of a
// private group; the groups are listed here with a way out (docs/race-group.md).
type PublicNamePageProps = {
  // undefined = not read; the page then offers a retry rather than an empty field.
  publicName: string | null | undefined;
  onSaved: (name: string | null) => void;
  // Leaving a group or clearing the name voids Home's group news: the hub drops it.
  clearGroupNews?: ((editionId?: string) => void) | undefined;
  showToast?: ((msg: string, type?: string) => void) | undefined;
};

type GroupRow = { editionId: string; label: string | null };

// An edition id ends in its date: enough to tell two unresolved rows apart.
const idTail = (id: string) => /\d{4}-\d{2}-\d{2}$/.exec(id)?.[0] ?? id.slice(-8);

const initials = (name: string) => name.split(/\s+/).map(w => [...w][0] || "").join("").slice(0, 2).toUpperCase();

export function PublicNamePage({ publicName, onSaved, clearGroupNews, showToast }: PublicNamePageProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(publicName ?? "");
  const [prev, setPrev] = useState(publicName);
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  // Until the list has been read (or when it can not be), the runner may be in groups we do not know of.
  const [groupsKnown, setGroupsKnown] = useState(false);
  const [leaving, setLeaving] = useState<GroupRow | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (publicName !== prev) { setPrev(publicName); setDraft(publicName ?? ""); }

  // The way out of a group never depends on the race list or the race page.
  useEffect(() => {
    let alive = true;
    const uid = currentUserId();
    if (!uid) return;
    void (async () => {
      const mine = await fetchMyGroups(uid);
      if (!alive) return;
      if (mine && !mine.length) { setGroupsKnown(true); return; }
      if (!mine) return;
      const races = await listKnownRaces({ editionIds: mine.map(g => g.editionId) }).catch(() => []);
      if (!alive) return;
      setGroupsKnown(true);
      setGroups(mine.map(g => {
        const race = races.find(r => r.editions.some(e => e.id === g.editionId));
        const ed = race?.editions.find(e => e.id === g.editionId);
        return { editionId: g.editionId, label: race && ed ? `${race.name} · ${fmt.date(ed.date)}` : null };
      }));
    })();
    return () => { alive = false; };
  }, []);

  const name = normalizePublicName(draft);
  const issue = name ? publicNameIssue(name) : null;
  const changed = name !== (publicName ?? "");

  const retry = async () => {
    const uid = currentUserId();
    if (!uid) return;
    setRetrying(true);
    const v = await fetchPublicName(uid);
    setRetrying(false);
    if (v !== undefined) onSaved(v);
  };

  const write = async (next: string | null) => {
    const uid = currentUserId();
    if (!uid) return;
    setSaving(true);
    const ok = await savePublicName(uid, next);
    setSaving(false);
    if (!ok) { showToast?.(t("settings.publicName.error"), "error"); return; }
    onSaved(next);
    // Clearing the name takes the runner out of every group, server side.
    if (!next) { setGroups([]); clearGroupNews?.(); }
    showToast?.(t(next ? "settings.publicName.saved" : "settings.publicName.removed"));
  };

  const leave = async (g: GroupRow) => {
    const uid = currentUserId();
    setLeaving(null);
    if (!uid) return;
    if (!(await leaveGroup(uid, g.editionId))) { showToast?.(t("settings.publicName.groups.error"), "error"); return; }
    setGroups(list => list.filter(x => x.editionId !== g.editionId));
    clearGroupNews?.(g.editionId);
    showToast?.(t("settings.publicName.groups.left"));
  };

  if (publicName === undefined) {
    return (
      <div className="rounded-2xl bg-surface p-4 space-y-3">
        <p className="text-sm text-fg-subtle">{t("settings.publicName.loadError")}</p>
        <button type="button" onClick={retry} disabled={retrying}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-raised hover:bg-raised-hover text-sm font-semibold disabled:opacity-60">
          {retrying && <Loader size={14} className="animate-spin"/>}{t("settings.publicName.retry")}
        </button>
      </div>
    );
  }

  const shown = name || t("settings.publicName.placeholder");
  return (
    <div className="space-y-5">
      <p className="text-sm text-fg-subtle leading-relaxed">{t("settings.publicName.intro")}</p>

      <div>
        <label htmlFor="public-name" className={LABEL_CLS}>{t("settings.publicName.label")}</label>
        <input id="public-name" value={draft} autoComplete="nickname"
          onChange={e => setDraft(e.target.value)} className={INPUT_CLS}
          aria-invalid={!!issue} aria-describedby="public-name-hint"/>
        <p id="public-name-hint" className={"text-xs mt-1.5 " + (issue ? "text-warn-fg" : "text-fg-muted")}>
          {issue ? t("settings.publicName.issue." + issue) : t("settings.publicName.hint")}
        </p>
      </div>

      <div className="rounded-2xl bg-surface p-4 space-y-2">
        <p className="text-xs font-semibold text-fg-muted">{t("settings.publicName.preview")}</p>
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-full bg-accent-stronger text-orange-50 grid place-items-center text-sm font-extrabold">{initials(name)}</span>
          <span className="font-bold text-fg-strong">{shown}</span>
        </div>
      </div>

      <div className="space-y-2.5">
        <p className="text-sm font-bold text-fg-subtle">{t("settings.publicName.whereTitle")}</p>
        <p className="flex gap-2.5 text-sm text-fg-soft"><Check size={17} className="text-ok-bright shrink-0 mt-0.5"/>{t("settings.publicName.whereYes")}</p>
        <p className="flex gap-2.5 text-sm text-fg-soft"><X size={17} className="text-fg-muted shrink-0 mt-0.5"/>{t("settings.publicName.whereNo")}</p>
        <p className="text-xs text-fg-muted">{t("settings.publicName.sameName")}</p>
      </div>

      {groups.length > 0 && (
        <div className="space-y-2.5">
          <p className="text-sm font-bold text-fg-subtle">{t("settings.publicName.groups.title")}</p>
          <p className="text-xs text-fg-muted">{t("settings.publicName.groups.intro")}</p>
          <ul className="space-y-1.5">
            {groups.map(g => {
              const label = g.label ?? `${t("settings.publicName.groups.unknown")} · ${idTail(g.editionId)}`;
              return (
                <li key={g.editionId} className="flex items-center gap-3 rounded-xl bg-surface px-3.5 py-2">
                  <span className="flex-1 min-w-0 text-sm text-fg-soft truncate">{label}</span>
                  <Button variant="outline" size="sm" onClick={() => setLeaving(g)}
                    aria-label={t("settings.publicName.groups.leaveAria", { race: label })}>
                    {t("settings.publicName.groups.leave")}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        <button type="button" onClick={() => write(name)} disabled={!name || !!issue || !changed || saving}
          className="w-full flex items-center justify-center gap-2 bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg py-3 rounded-xl text-sm font-bold transition-colors">
          {saving && <Loader size={15} className="animate-spin"/>}{t("settings.publicName.save")}
        </button>
        {publicName && (
          <button type="button" onClick={() => (groups.length || !groupsKnown ? setConfirmRemove(true) : write(null))} disabled={saving}
            className="w-full py-2.5 text-sm font-semibold text-fg-muted hover:text-fg-soft disabled:opacity-40">
            {t("settings.publicName.remove")}
          </button>
        )}
        {publicName && <p className="text-xs text-fg-faint text-center">{t("settings.publicName.removeNote")}</p>}
      </div>

      {leaving && (
        <Modal onClose={() => setLeaving(null)} label={t("settings.publicName.groups.leave")} padding="lg">
          <p className="text-sm text-fg-soft leading-relaxed">
            {t("settings.publicName.groups.confirm", { race: leaving.label ?? `${t("settings.publicName.groups.unknown")} · ${idTail(leaving.editionId)}` })}
          </p>
          <ConfirmButtons onCancel={() => setLeaving(null)} onAccept={() => void leave(leaving)}
            cancelLabel={t("settings.publicName.groups.cancel")} acceptLabel={t("settings.publicName.groups.leave")}/>
        </Modal>
      )}
      {confirmRemove && (
        <Modal onClose={() => setConfirmRemove(false)} label={t("settings.publicName.remove")} padding="lg">
          <p className="text-sm text-fg-soft leading-relaxed">{groupsKnown ? t("settings.publicName.removeGroups", { count: groups.length }) : t("settings.publicName.removeGroupsMaybe")}</p>
          <ConfirmButtons onCancel={() => setConfirmRemove(false)} onAccept={() => { setConfirmRemove(false); void write(null); }}
            cancelLabel={t("settings.publicName.groups.cancel")} acceptLabel={t("settings.publicName.removeConfirm")}/>
        </Modal>
      )}
    </div>
  );
}
