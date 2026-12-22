import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/Button";
import { PromptCard } from "../ui/PromptCard";
import { Users } from "lucide-react";
import { currentUserId } from "../../db";
import { listKnownRaces } from "../../races";
import { fetchMyMembership, fetchRaceField, fieldIntroNothing, setFieldChoice } from "../../raceField";
import type { FieldChoice } from "../../raceField";
import { FieldJoinSheet } from "../../modals/FieldJoinSheet";
import { useSeenOnScreen } from "../../hooks/useSeenOnScreen";
import { track } from "../../telemetry";

// The race field's one-time Home intro (docs/race-field.md, Decisions 5): the first verified,
// upcoming race on the list whose field the runner hasn't joined. Renders nothing until that
// is known, and nothing at all when no race qualifies.
type FieldIntroCardProps = {
  candidates: string[];
  // Goal per edition, offered under "show my goal time".
  goals: Record<string, number | null>;
  publicName: string | null | undefined;
  onSeen: () => void;
  onNameSaved: (name: string) => void;
  showToast: (msg: string, type?: string) => void;
};

type Offer = { key: string; editionId: string; name: string; others: number | null };

export function FieldIntroCard({ candidates, goals, publicName, onSeen, onNameSaved, showToast }: FieldIntroCardProps) {
  const { t } = useTranslation();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [sheet, setSheet] = useState(false);
  const [gone, setGone] = useState(false);
  const key = candidates.join(",");
  const onSeenRef = useRef(onSeen);
  useEffect(() => { onSeenRef.current = onSeen; });

  useEffect(() => {
    let alive = true;
    const uid = currentUserId();
    if (!uid || !key || fieldIntroNothing.has(key)) return;
    void (async () => {
      const ids = key.split(",");
      const races = await listKnownRaces({ editionIds: ids }).catch(() => []);
      for (const id of ids) {
        const race = races.find(r => r.editions.some(e => e.id === id && e.verified === true));
        if (!race) continue;
        const mine = await fetchMyMembership(uid, id);
        if (mine === undefined) return;
        // Already in a field: they've met the feature, so the intro is spent.
        if (mine) { if (alive) onSeenRef.current(); return; }
        const field = await fetchRaceField(id);
        if (!field || !alive) return;
        setOffer({ key, editionId: id, name: race.name, others: field.open ? field.count : null });
        return;
      }
      if (races.length || !ids.length) fieldIntroNothing.add(key);
    })();
    return () => { alive = false; };
  }, [key]);

  // Only an offer for the current list, and only once it can render: the seen check
  // needs the card on screen when it turns active.
  const shown = offer?.key === key && !gone && publicName !== undefined ? offer : null;
  const seenRef = useSeenOnScreen<HTMLDivElement>(!!shown, () => { track("hint_shown", { hint: "race_field_intro" }); onSeen(); });

  if (!shown) return null;
  const goalSec = goals[shown.editionId] ?? null;
  const close = () => { setSheet(false); setGone(true); onSeen(); };
  const save = async (choice: FieldChoice, showGoal: boolean) => {
    const uid = currentUserId();
    if (!uid) { showToast(t("races.field.toast.error"), "error"); return false; }
    const result = await setFieldChoice(uid, shown.editionId, choice, showGoal ? goalSec : null, null);
    if (result !== "ok") { showToast(t("races.field.toast." + result), "error"); return false; }
    return true;
  };

  return (
    <PromptCard ref={seenRef} tone="info" icon={<Users size={17}/>} body={t("races.field.intro.body")}
      title={shown.others != null ? t("races.field.intro.titleOpen", { count: shown.others, race: shown.name }) : t("races.field.intro.titleFirst", { race: shown.name })}
      actions={<>
        <Button size="sm" onClick={() => { track("hint_resolved", { hint: "race_field_intro", how: "acted" }); setSheet(true); }}>{t("races.field.intro.choose")}</Button>
        <Button size="sm" variant="ghost" onClick={() => { track("hint_resolved", { hint: "race_field_intro", how: "dismissed" }); setGone(true); onSeen(); }}>{t("races.field.intro.notNow")}</Button>
      </>}>
      {sheet && (
        <FieldJoinSheet publicName={publicName ?? null} current={null} others={shown.others} hasGoal={!!goalSec}
          onNameSaved={onNameSaved} onDone={save} onClose={close}/>
      )}
    </PromptCard>
  );
}
