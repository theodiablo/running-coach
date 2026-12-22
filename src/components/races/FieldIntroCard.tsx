import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
    <div ref={seenRef} className="rounded-2xl bg-surface border border-info/30 p-4 space-y-2.5">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 shrink-0 rounded-full bg-info/15 text-info-fg grid place-items-center"><Users size={17}/></span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-fg-strong">
            {shown.others != null ? t("races.field.intro.titleOpen", { count: shown.others, race: shown.name }) : t("races.field.intro.titleFirst", { race: shown.name })}
          </p>
          <p className="text-xs text-fg-muted leading-snug mt-0.5">{t("races.field.intro.body")}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => { track("hint_resolved", { hint: "race_field_intro", how: "acted" }); setSheet(true); }}
          className="min-h-[40px] px-3.5 rounded-xl bg-info/15 text-info-fg-pale hover:bg-info/25 text-xs font-bold transition-colors">
          {t("races.field.intro.choose")}
        </button>
        <button type="button" onClick={() => { track("hint_resolved", { hint: "race_field_intro", how: "dismissed" }); setGone(true); onSeen(); }}
          className="min-h-[40px] px-3.5 rounded-xl text-fg-muted hover:text-fg-soft text-xs font-semibold">
          {t("races.field.intro.notNow")}
        </button>
      </div>
      {sheet && (
        <FieldJoinSheet publicName={publicName ?? null} current={null} others={shown.others} hasGoal={!!goalSec}
          onNameSaved={onNameSaved} onDone={save} onClose={close}/>
      )}
    </div>
  );
}
