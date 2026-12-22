import { useState } from "react";
import { useTranslation } from "react-i18next";
import { UserPlus, UsersRound } from "lucide-react";
import { fmt } from "../../utils/format";
import type { GroupHomeNews } from "../../raceGroup";
import { Button } from "../ui/Button";
import { PromptCard } from "../ui/PromptCard";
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
    <PromptCard ref={ref} icon={<UsersRound size={17}/>} title={t("races.group.home.joined", { name: news.name })}
      body={<>
        <p>
          {[
            item.label,
            news.goalSec != null ? t("races.group.card.goal", { time: fmt.dur(news.goalSec) }) : null,
            news.count > 1 ? t("races.group.home.more", { count: news.count - 1 }) : null,
          ].filter(Boolean).join(" · ")}
        </p>
        {news.viaMe && <p>{t("races.group.home.viaMe")}</p>}
      </>}
      actions={<>
        <Button variant="secondary" size="sm" onClick={() => { onSeen(); onOpenRace(item.editionId); }}>{t("races.group.home.see")}</Button>
        {item.canInvite && (
          <Button variant="outline" size="sm" onClick={() => { onSeen(); setInvite(true); }}>
            <UserPlus size={13}/>{t("races.group.home.invite")}
          </Button>
        )}
      </>}>
      {invite && (
        <GroupInviteSheet editionId={item.editionId} race={item.race} publicName={publicName} goalSec={goalSec}
          existing={{ goalShown: item.goalShown }} onNameSaved={onNameSaved} onLinked={() => {}}
          onClose={() => setInvite(false)} showToast={showToast}/>
      )}
    </PromptCard>
  );
}
