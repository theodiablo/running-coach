import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Flag, Loader, LogOut, RefreshCw } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { Modal } from "../components/ui/Modal";
import { RowButton } from "../components/ui/RowButton";
import { Card } from "../components/ui/Card";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { ConfirmButtons } from "../components/ModalPrimitives";
import { fmt } from "../utils/format";
import { currentUserId } from "../db";
import { getGroupLink, leaveGroup, setGroupGoal } from "../raceGroup";
import { reportRace } from "../races";

// What a member can do with their group (docs/race-group.md): the goal switch, a fresh link,
// leaving, and reporting another member's name. No one can remove another member.
type GroupManageSheetProps = {
  editionId: string;
  goalSec: number | null;
  goalShown: boolean;
  canInvite: boolean;
  // The other members' names, for a report. No ids reach the client.
  others: string[];
  // The group changed (goal): the card reads it again.
  onChanged: () => void;
  onLeft: () => void;
  onClose: () => void;
  showToast?: ((msg: string, type?: string) => void) | undefined;
};

type Ask = { kind: "reset" } | { kind: "leave" } | { kind: "report"; name: string } | null;

export function GroupManageSheet({ editionId, goalSec, goalShown, canInvite, others, onChanged, onLeft, onClose, showToast }: GroupManageSheetProps) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(goalShown);
  const [ask, setAsk] = useState<Ask>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  const toggleGoal = async () => {
    const next = !shown;
    const uid = currentUserId();
    if (!uid) return;
    setShown(next);
    if (await setGroupGoal(uid, editionId, next ? goalSec : null)) onChanged();
    else { setShown(!next); showToast?.(t("races.group.toast.error"), "error"); }
  };

  const confirm = async () => {
    const a = ask;
    const uid = currentUserId();
    if (!a || !uid) return;
    setBusy(true);
    let ok = false;
    try {
      if (a.kind === "reset") ok = (await getGroupLink(editionId, null, true)).status === "ok";
      else if (a.kind === "leave") ok = await leaveGroup(uid, editionId);
      else { await reportRace({ editionId, reason: "group_name", note: a.name }); ok = true; }
    } catch { ok = false; }
    setBusy(false);
    setAsk(null);
    if (!ok) { showToast?.(t("races.group.toast.error"), "error"); return; }
    if (a.kind === "reset") showToast?.(t("races.group.manage.resetDone"));
    else if (a.kind === "report") { showToast?.(t("races.group.manage.reported")); setPicking(false); }
    else { showToast?.(t("races.group.manage.left")); onLeft(); onClose(); }
  };

  const confirmCopy = ask?.kind === "reset" ? { body: t("races.group.manage.resetConfirm"), accept: t("races.group.manage.resetDo") }
    : ask?.kind === "leave" ? { body: t("races.group.manage.leaveConfirm"), accept: t("races.group.manage.leaveDo") }
    : ask?.kind === "report" ? { body: t("races.group.manage.reportConfirm", { name: ask.name }), accept: t("races.group.manage.reportSend") }
    : null;

  return (
    <Sheet onClose={onClose} label={t("races.group.manage.title")} spacing="loose">
      <h3 className="text-base font-bold text-fg">{t("races.group.manage.title")}</h3>

      <Card variant="inset">
        <div className="flex items-center gap-3">
          <span className="flex-1 min-w-0">
            <span className="block text-sm text-fg-soft">{t("races.group.manage.goal")}</span>
            <span className="block text-xs text-fg-muted">{goalSec ? fmt.dur(goalSec) : t("races.group.goalAdd")}</span>
          </span>
          {(!!goalSec || shown) && <ToggleSwitch on={shown} onToggle={() => void toggleGoal()} label={t("races.group.manage.goal")}/>}
        </div>
      </Card>

      <div className="space-y-2">
        {canInvite && (
          <RowButton variant="boxed" icon={<RefreshCw size={16} className="text-fg-muted"/>} title={t("races.group.manage.reset")}
            onClick={() => setAsk({ kind: "reset" })} trailing={null}/>
        )}
        {others.length > 0 && (
          <RowButton variant="boxed" icon={<Flag size={16} className="text-fg-muted"/>} title={t("races.group.manage.report")}
            onClick={() => setPicking(v => !v)} aria-expanded={picking} trailing={null}/>
        )}
        {picking && (
          <div role="group" aria-label={t("races.group.manage.reportPick")} className="space-y-1.5 pl-2">
            <p className="text-xs text-fg-muted">{t("races.group.manage.reportPick")}</p>
            {others.map((name, i) => (
              <RowButton key={i} variant="boxed" title={name} onClick={() => setAsk({ kind: "report", name })} trailing={null}/>
            ))}
          </div>
        )}
        <RowButton variant="boxed" icon={<LogOut size={16} className="text-danger-fg"/>} title={t("races.group.manage.leave")}
          onClick={() => setAsk({ kind: "leave" })} trailing={null}/>
      </div>

      {ask && confirmCopy && (
        <Modal onClose={() => !busy && setAsk(null)} label={confirmCopy.accept} padding="lg">
          <p className="text-sm text-fg-soft leading-relaxed">{confirmCopy.body}</p>
          {busy
            ? <Loader size={18} className="animate-spin text-fg-muted mx-auto"/>
            : <ConfirmButtons onCancel={() => setAsk(null)} onAccept={() => void confirm()}
                cancelLabel={t("races.group.manage.cancel")} acceptLabel={confirmCopy.accept}/>}
        </Modal>
      )}
    </Sheet>
  );
}
