import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Notice } from "../components/ui/Notice";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { PublicNameRow } from "../components/PublicNameInline";
import { currentUserId } from "../db";
import { fmt } from "../utils/format";
import { joinGroup } from "../raceGroup";
import { fetchInvitePreview } from "../raceGroupInvite";
import type { InvitePreview } from "../raceGroupInvite";
import { fetchMyMembership, setFieldChoice } from "../raceField";
import type { MyMembership } from "../raceField";

// Accepting an invite (docs/race-group.md): who is asking, as which name, then an explicit
// tap. Opened only by an explicit handler, never on its own: nothing is written before Join.
type GroupJoinSheetProps = {
  token: string;
  // The race page this opens on; an invite for another race reads as a dead link.
  editionId: string;
  publicName: string | null | undefined;
  goalSec: number | null;
  onNameSaved: (name: string | null) => void;
  // The runner is in the group (new or already): list the race, read the group again.
  onJoined: () => void;
  onClose: () => void;
  showToast?: ((msg: string, type?: string) => void) | undefined;
};

type Read = { kind: "loading" } | { kind: "preview"; preview: InvitePreview } | { kind: "gone" } | { kind: "error" };

export function GroupJoinSheet({ token, editionId, publicName, goalSec, onNameSaved, onJoined, onClose, showToast }: GroupJoinSheetProps) {
  const { t } = useTranslation();
  const [read, setRead] = useState<Read>({ kind: "loading" });
  const [nonce, setNonce] = useState(0);
  const [fieldMine, setFieldMine] = useState<MyMembership | null | undefined>(undefined);
  const [showGoal, setShowGoal] = useState(false);
  const [countMe, setCountMe] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offerSwitch, setOfferSwitch] = useState(false);

  useEffect(() => {
    let alive = true;
    const uid = currentUserId();
    void fetchInvitePreview(token, { open: false }).then(res => {
      if (!alive) return;
      if (res.kind === "preview") setRead(res.preview.editionId === editionId ? { kind: "preview", preview: res.preview } : { kind: "gone" });
      else setRead({ kind: res.kind });
    });
    if (uid) void fetchMyMembership(uid, editionId).then(m => { if (alive) setFieldMine(m); });
    return () => { alive = false; };
  }, [token, editionId, nonce]);

  const preview = read.kind === "preview" ? read.preview : null;
  const named = !!publicName;
  const others = preview ? Math.max(0, preview.count - 1) : 0;

  const join = async (switchGroup: boolean) => {
    setBusy(true);
    const res = await joinGroup(token, showGoal ? goalSec : null, switchGroup);
    if (res.status === "ok" || res.status === "already") {
      const uid = currentUserId();
      // Best effort: the group is what the runner asked for, the field count is the extra.
      if (res.status === "ok" && countMe && uid) await setFieldChoice(uid, editionId, "count", null, null);
      setBusy(false);
      onJoined();
      showToast?.(t("races.group.toast.joined"));
      onClose();
      return;
    }
    setBusy(false);
    if (res.status === "other_group") { setOfferSwitch(true); return; }
    if (res.status === "error") { showToast?.(t("races.group.toast.error"), "error"); return; }
    showToast?.(t("races.group.toast." + (res.status === "name_required" ? "nameRequired" : res.status)), "error");
    if (res.status !== "name_required") onClose();
  };

  const title = preview
    ? others > 0 ? t("races.group.join.title", { name: preview.inviter, count: others }) : t("races.group.join.titleAlone", { name: preview.inviter })
    : t("races.group.join.loading");

  return (
    <Sheet onClose={onClose} label={title} spacing="loose">
      <h3 className="text-base font-bold text-fg">{title}</h3>

      {read.kind === "loading" && <p className="flex items-center gap-2 text-sm text-fg-muted"><Loader size={14} className="animate-spin"/>{t("races.group.join.loading")}</p>}

      {read.kind === "gone" && (
        <>
          <Notice tone="warn">{t("races.group.join.gone")}</Notice>
          <Button variant="secondary" fullWidth onClick={onClose}>{t("races.group.join.later")}</Button>
        </>
      )}

      {read.kind === "error" && (
        <>
          <Notice tone="warn">{t("races.group.join.error")}</Notice>
          <Button variant="secondary" fullWidth onClick={() => { setRead({ kind: "loading" }); setNonce(n => n + 1); }}>{t("races.group.join.retry")}</Button>
        </>
      )}

      {preview && (
        <>
          <p className="text-sm text-fg-subtle">
            {preview.race.name} · {fmt.date(preview.race.date)}
          </p>

          {preview.state === "full" ? (
            <>
              <Notice tone="info">{t("races.group.join.full")}</Notice>
              <Button variant="secondary" fullWidth onClick={onClose}>{t("races.group.join.later")}</Button>
            </>
          ) : (
            <>
              <Card variant="inset" className="space-y-2.5">
                <PublicNameRow publicName={publicName} onSaved={onNameSaved} lead={name => t("races.group.join.as", { name })}/>
                {named && (
                  <div className="flex items-center gap-3 border-t border-line pt-2.5">
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm text-fg-soft">{t("races.group.join.goal")}</span>
                      <span className="block text-xs text-fg-muted">{goalSec ? fmt.dur(goalSec) : t("races.group.goalAdd")}</span>
                    </span>
                    {!!goalSec && <ToggleSwitch on={showGoal} onToggle={() => setShowGoal(v => !v)} label={t("races.group.join.goal")}/>}
                  </div>
                )}
                {named && fieldMine === null && (
                  <div className="flex items-center gap-3 border-t border-line pt-2.5">
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm text-fg-soft">{t("races.group.join.count")}</span>
                      <span className="block text-xs text-fg-muted">{t("races.group.join.countHint")}</span>
                    </span>
                    <ToggleSwitch on={countMe} onToggle={() => setCountMe(v => !v)} label={t("races.group.join.count")}/>
                  </div>
                )}
              </Card>

              {offerSwitch && (
                <Notice tone="warn" live>{t("races.group.join.switch", { name: preview.inviter })}</Notice>
              )}

              <div className="space-y-2">
                <Button size="lg" fullWidth onClick={() => void join(offerSwitch)} disabled={busy || !named} className="font-bold">
                  {busy && <Loader size={15} className="animate-spin"/>}
                  {offerSwitch ? t("races.group.join.switchDo", { name: preview.inviter }) : t("races.group.join.done")}
                </Button>
                <Button variant="ghost" fullWidth onClick={onClose}>{t("races.group.join.later")}</Button>
              </div>
              <p className="text-xs text-fg-faint text-center leading-relaxed">{t("races.group.join.foot")}</p>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}
