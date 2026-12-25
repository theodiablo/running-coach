import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader, Lock } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { PublicNameRow } from "../components/PublicNameInline";
import { currentUserId } from "../db";
import { getGroupLink, setGroupGoal } from "../raceGroup";
import { inviteMessage, inviteUrl } from "../raceGroupInvite";
import { fmt } from "../utils/format";
import { shareText } from "../share/shareLinkText";

// Invite someone to run this race together (docs/race-group.md): name, goal switch, the message,
// then the link goes to the OS share sheet. Sending creates the group on first use.
type GroupInviteSheetProps = {
  editionId: string;
  race: { name: string; date: string };
  publicName: string | null | undefined;
  goalSec: number | null;
  // The runner's group when it exists: its goal switch is then written straight through.
  existing: { goalShown: boolean } | null;
  onNameSaved: (name: string | null) => void;
  // The group exists now (or changed): the card reads it again.
  onLinked: () => void;
  onClose: () => void;
  showToast?: ((msg: string, type?: string) => void) | undefined;
};

export function GroupInviteSheet({ editionId, race, publicName, goalSec, existing, onNameSaved, onLinked, onClose, showToast }: GroupInviteSheetProps) {
  const { t } = useTranslation();
  const [showGoal, setShowGoal] = useState(existing?.goalShown ?? false);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hasGoal = !!goalSec;
  const named = !!publicName;
  const rowExists = !!existing || !!token;

  const toggleGoal = async () => {
    const next = !showGoal;
    setShowGoal(next);
    const uid = currentUserId();
    if (!rowExists || !uid) return;
    if (await setGroupGoal(uid, editionId, next ? goalSec : null)) onLinked();
    else {
      setShowGoal(!next);
      showToast?.(t("races.group.toast.error"), "error");
    }
  };

  const share = async (link: string) => {
    const url = inviteUrl(link);
    const result = await shareText({ text: inviteMessage(t, race, url), url });
    if (result === "shared") onClose();
    else if (result === "copied") { showToast?.(t("races.group.invite.sentCopied")); onClose(); }
    else if (result === "blocked") showToast?.(t("races.group.invite.ready"));
    else if (result === "failed") showToast?.(url);
  };

  const send = async () => {
    // A link already minted is shared at once: the tap's activation is still live.
    if (token) { await share(token); return; }
    setBusy(true);
    const res = await getGroupLink(editionId, showGoal ? goalSec : null);
    setBusy(false);
    if (res.status !== "ok") {
      const key = res.status === "name_required" ? "nameRequired" : res.status;
      showToast?.(t("races.group.toast." + key), "error");
      return;
    }
    setToken(res.token);
    onLinked();
    await share(res.token);
  };

  // The message as it will be sent, with its link split out to sit on its own line.
  const shownUrl = inviteUrl(token ?? "…");
  const full = inviteMessage(t, race, shownUrl);
  const at = full.lastIndexOf(shownUrl);
  const before = full.slice(0, at).trimEnd();
  const after = full.slice(at + shownUrl.length).trim();

  return (
    <Sheet onClose={onClose} label={t("races.group.invite.title")} spacing="loose">
      <h3 className="text-base font-bold text-fg">{t("races.group.invite.title")}</h3>

      <Card variant="inset" className="space-y-2.5">
        <PublicNameRow publicName={publicName} onSaved={onNameSaved}
          lead={name => t("races.group.invite.name") + ": " + name}/>
        {named && (
          <div className="flex items-center gap-3 border-t border-line pt-2.5">
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-fg-soft">{t("races.group.invite.goal")}</span>
              <span className="block text-xs text-fg-muted">{hasGoal ? fmt.dur(goalSec) : t("races.group.goalAdd")}</span>
            </span>
            {(hasGoal || showGoal) && <ToggleSwitch on={showGoal} onToggle={() => void toggleGoal()} label={t("races.group.invite.goal")}/>}
          </div>
        )}
      </Card>

      <p className="flex items-center gap-1.5 text-xs text-fg-muted"><Lock size={12} className="shrink-0"/>{t("races.group.invite.never")}</p>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-fg-muted">{t("races.group.invite.preview")}</p>
        <Card variant="inset">
          <p className="text-sm text-fg-soft leading-relaxed break-words">{before}</p>
          <p className="text-sm text-accent-fg-soft truncate">{shownUrl}</p>
          {after && <p className="text-sm text-fg-soft leading-relaxed break-words">{after}</p>}
        </Card>
      </div>

      <Button size="lg" fullWidth onClick={() => void send()} disabled={busy || !named} className="font-bold">
        {busy && <Loader size={15} className="animate-spin"/>}{t(token ? "races.group.invite.sendAgain" : "races.group.invite.send")}
      </Button>
      <p className="text-xs text-fg-faint text-center leading-relaxed">{t("races.group.invite.foot")}</p>
    </Sheet>
  );
}
