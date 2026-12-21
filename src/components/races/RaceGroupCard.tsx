import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { UserPlus, UsersRound } from "lucide-react";
import { currentUserId } from "../../db";
import { fmt } from "../../utils/format";
import { fetchRaceGroup, markGroupSeen } from "../../raceGroup";
import type { RaceGroupState } from "../../raceGroup";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { GroupInviteSheet } from "../../modals/GroupInviteSheet";
import { GroupJoinSheet } from "../../modals/GroupJoinSheet";
import { GroupManageSheet } from "../../modals/GroupManageSheet";

// The race page's group (docs/race-group.md): who runs it together with you, or the one row
// that offers to start. Shown for any membership, listed race or not; outsiders see nothing.
type RaceGroupCardProps = {
  editionId: string;
  race: { name: string; date: string };
  // On the runner's list, upcoming and a verified catalogue race: only then is a group offered.
  canStart: boolean;
  // undefined = not read: no invite or join until it is, or a name field would overwrite it.
  publicName: string | null | undefined;
  goalSec: number | null;
  // An invite to answer: opens the join sheet. Set by whoever carries a pending invite.
  joinToken?: string | null | undefined;
  onJoinClosed?: (() => void) | undefined;
  // The runner joined: the race goes on their list.
  onJoined: () => void;
  onNameSaved: (name: string | null) => void;
  // Home's news for this race (or all, with no id) is spent or void: the hub drops it.
  clearGroupNews?: ((editionId?: string) => void) | undefined;
  showToast?: ((msg: string, type?: string) => void) | undefined;
};

type Loaded = { editionId: string; group: RaceGroupState | null };

const initials = (name: string) => name.split(/\s+/).map(w => [...w][0] || "").join("").slice(0, 2).toUpperCase();

export function RaceGroupCard({ editionId, race, canStart, publicName, goalSec, joinToken, onJoinClosed, onJoined, onNameSaved, clearGroupNews, showToast }: RaceGroupCardProps) {
  const { t } = useTranslation();
  const clearNews = useRef(clearGroupNews);
  useEffect(() => { clearNews.current = clearGroupNews; });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [nonce, setNonce] = useState(0);
  const [sheet, setSheet] = useState<"invite" | "manage" | null>(null);
  const [joinOpen, setJoinOpen] = useState(!!joinToken);
  const [prevToken, setPrevToken] = useState(joinToken);
  if (joinToken !== prevToken) {
    setPrevToken(joinToken);
    setJoinOpen(!!joinToken);
  }

  useEffect(() => {
    let alive = true;
    void fetchRaceGroup(editionId).then(group => {
      if (!alive) return;
      setLoaded({ editionId, group });
      // Looking at the group is what spends its "new" flags.
      const uid = currentUserId();
      if (uid && group?.in) void markGroupSeen(uid, [editionId]).then(ok => { if (ok) clearNews.current?.(editionId); });
    });
    return () => { alive = false; };
  }, [editionId, nonce]);

  const reload = () => setNonce(n => n + 1);
  const state = loaded?.editionId === editionId ? loaded : null;
  // A failed read hides the card rather than guess or offer a second group.
  const group = state?.group ?? null;
  const closeJoin = () => { setJoinOpen(false); onJoinClosed?.(); };

  const joinSheet = joinOpen && joinToken && (
    <GroupJoinSheet token={joinToken} editionId={editionId} publicName={publicName} goalSec={goalSec}
      onNameSaved={onNameSaved} onJoined={() => { onJoined(); reload(); }} onClose={closeJoin} {...(showToast && { showToast })}/>
  );

  const invite = sheet === "invite" && group && (
    <GroupInviteSheet editionId={editionId} race={race} publicName={publicName} goalSec={goalSec}
      existing={group.in ? { goalShown: group.goalShown } : null}
      onNameSaved={onNameSaved} onLinked={reload} onClose={() => setSheet(null)} {...(showToast && { showToast })}/>
  );
  const manage = sheet === "manage" && group?.in && (
    <GroupManageSheet editionId={editionId} goalSec={goalSec} goalShown={group.goalShown} canInvite={group.canInvite}
      others={group.members.filter(m => !m.me).map(m => m.name)}
      onChanged={reload} onLeft={() => { clearGroupNews?.(editionId); reload(); }} onClose={() => setSheet(null)} {...(showToast && { showToast })}/>
  );
  // The sheets sit after the card in every state, so one that creates the group isn't remounted.
  // While reading, the entry row's own footprint is held (hidden), so the field card never jumps.
  const loading = state === null;
  const card = !group && !loading ? null : (loading || !group?.in) ? (canStart && (
    <Card variant="bordered" className={"space-y-2.5" + (loading ? " invisible" : "")} aria-hidden={loading || undefined}>
      <div className="flex items-center gap-3">
        <span className="w-9 h-9 shrink-0 rounded-full bg-accent/15 text-accent-fg-soft grid place-items-center"><UsersRound size={17}/></span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-fg-strong">{t("races.group.entry.title")}</p>
          <p className="text-xs text-fg-muted leading-snug mt-0.5">{t("races.group.entry.body")}</p>
        </div>
      </div>
      <Button variant="outline" size="sm" tabIndex={loading ? -1 : undefined} onClick={() => setSheet("invite")}>{t("races.group.invite.title")}</Button>
    </Card>
  )) : !group ? null : (
    <Card variant="bordered" className="space-y-3">
      <div className="flex items-center gap-3">
        <span className="w-9 h-9 shrink-0 rounded-full bg-accent/15 text-accent-fg-soft grid place-items-center"><UsersRound size={17}/></span>
        <p className="text-sm font-bold text-fg-strong">{t("races.group.card.title", { count: group.members.length })}</p>
      </div>
      <ul className="space-y-1.5">
        {group.members.map((m, i) => (
          <li key={i} className="flex items-center gap-3 rounded-xl bg-page/60 px-3 py-2">
            <span className="w-9 h-9 shrink-0 rounded-full bg-accent-stronger text-orange-50 grid place-items-center text-xs font-extrabold">{initials(m.name)}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-fg-strong truncate">
                {m.name}{m.me && <span className="text-fg-muted font-normal"> {t("races.group.card.you")}</span>}
              </span>
              <span className="block text-xs text-fg-muted">
                {m.goalSec != null ? t("races.group.card.goal", { time: fmt.dur(m.goalSec) }) : t("races.group.card.noGoal")}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {group.canInvite && (
          <Button variant="outline" size="sm" onClick={() => setSheet("invite")}><UserPlus size={13}/>{t("races.group.card.invite")}</Button>
        )}
        <Button variant="secondary" size="sm" onClick={() => setSheet("manage")}>{t("races.group.card.manage")}</Button>
      </div>
      <p className="text-xs text-fg-faint leading-snug">{t("races.group.card.foot")}</p>
    </Card>
  );

  return <>{card}{invite}{manage}{joinSheet}</>;
}
