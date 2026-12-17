import { useState } from "react";
import { useTranslation } from "react-i18next";
import { UserPlus, UsersRound } from "lucide-react";
import { fmt } from "../../utils/format";
import type { GroupHomeNews } from "../../raceGroup";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { GroupInviteSheet } from "../../modals/GroupInviteSheet";
import { useSeenOnScreen } from "../../hooks/useSeenOnScreen";

// Home's return signal (docs/race-group.md): someone joined your group since you last looked.
// Spent once on screen, or by either button; the copy is the parent's captured snapshot.
type GroupNewsCardProps = {
  item: GroupHomeNews;
  publicName: string | null | undefined;
  goalSec: number | null;
  onSeen: () => void;
  onOpenRace: (editionId: string) => void;
  onNameSaved: (name: string | null) => void;
  showToast: (msg: string, type?: string) => void;
};

export function GroupNewsCard({ item, publicName, goalSec, onSeen, onOpenRace, onNameSaved, showToast }: GroupNewsCardProps) {
  const { t } = useTranslation();
  const [invite, setInvite] = useState(false);
  const ref = useSeenOnScreen<HTMLDivElement>(true, onSeen);
  const { news } = item;

  return (
    <Card variant="bordered" className="space-y-2.5">
      <div ref={ref} className="flex items-start gap-3">
        <span className="w-9 h-9 shrink-0 rounded-full bg-accent/15 text-accent-fg-soft grid place-items-center"><UsersRound size={17}/></span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-fg-strong">{t("races.group.home.joined", { name: news.name })}</p>
          <p className="text-xs text-fg-muted leading-snug mt-0.5">
            {[
              item.label,
              news.goalSec != null ? t("races.group.card.goal", { time: fmt.dur(news.goalSec) }) : null,
              news.count > 1 ? t("races.group.home.more", { count: news.count - 1 }) : null,
            ].filter(Boolean).join(" · ")}
          </p>
          {news.viaMe && <p className="text-xs text-fg-muted leading-snug">{t("races.group.home.viaMe")}</p>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => { onSeen(); onOpenRace(item.editionId); }}>{t("races.group.home.see")}</Button>
        {item.canInvite && (
          <Button variant="outline" size="sm" onClick={() => { onSeen(); setInvite(true); }}>
            <UserPlus size={13}/>{t("races.group.home.invite")}
          </Button>
        )}
      </div>
      {invite && (
        <GroupInviteSheet editionId={item.editionId} race={item.race} publicName={publicName} goalSec={goalSec}
          existing={{ goalShown: item.goalShown }} onNameSaved={onNameSaved} onLinked={() => {}}
          onClose={() => setInvite(false)} showToast={showToast}/>
      )}
    </Card>
  );
}
