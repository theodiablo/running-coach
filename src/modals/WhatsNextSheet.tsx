import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Flag, Gauge, Leaf, MapPin, Mountain, Sparkles, Target } from "lucide-react";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Chip } from "../components/ui/Chip";
import { Eyebrow } from "../components/ui/Eyebrow";
import { RowButton } from "../components/ui/RowButton";
import { Sheet } from "../components/ui/Sheet";
import { useNearMeFilter } from "../hooks/useNearMeFilter";
import { track } from "../telemetry";
import { findEdition, flattenRaces } from "../utils/races";
import { useRaceSearch } from "../hooks/useRaceSearch";
import { fmt } from "../utils/format";
import { BlockRecap } from "../components/BlockRecap";
import type { BlockRecap as Recap } from "../utils/blockRecap";
import {
  FASTER_OPTIONS, FEELINGS, bestSecByKey, goalOrder, raceSuggestions, suggestionSearch, wishlistLead,
  type Feeling, type GoalOption, type WhatsNextVariant,
} from "../utils/whatsNext";
import type { OpenTarget, Participation, Run } from "../types";
import { useToday } from "../hooks/useToday";
import { TextButton } from "../components/ui/TextButton";

// "What's next?": a recap of the block, how the runner feels, then the goals in
// the order that answer suggests. One screen, one job: it only collects an
// answer, the hub (RunningCoach.startNextGoal) acts on it. docs/races.md.

export type Promotable = { name: string; raceId?: string | undefined; edition: { id: string; date: string; distanceKm: number; elevation?: number | undefined } };

export type WhatsNextAnswer =
  | { choice: "later" }
  // null edition: nothing picked, browse the Races tab.
  | { choice: "race"; edition: Promotable | null }
  | { choice: "improve"; target: OpenTarget; distanceKm: number }
  | { choice: "lighter" };

type Props = {
  variant: WhatsNextVariant;
  // The race just run, for the race-first title.
  label?: string | undefined;
  // The distance just raced, else the plan's reference distance; 0 when unknown.
  kmRef: number;
  recap: Recap | null;
  // On a plan with no race already: the race option reads "Try a real race".
  blockRunner: boolean;
  participations: Participation[];
  runs: Run[];
  onAnswer: (answer: WhatsNextAnswer, feeling: Feeling | null) => void;
};

type Step = "recap" | "feeling" | "goals";

export function WhatsNextSheet({ variant, label, kmRef, recap, blockRunner, participations, runs, onAnswer }: Props) {
  const { t } = useTranslation();
  const [feeling, setFeeling] = useState<Feeling | null>(null);
  const [step, setStep] = useState<Step>(variant === "raceFirst" ? "goals" : recap ? "recap" : "feeling");
  const answer = (a: WhatsNextAnswer) => onAnswer(a, feeling);
  const later = () => answer({ choice: "later" });
  useEffect(() => { track("whats_next_shown", { variant }); }, [variant]);

  const today = useToday();
  const near = useNearMeFilter("whatsnext_near_me");
  const lead = wishlistLead(participations, today);
  const nearLoc = near.nearMe ? near.loc : null;
  const found = useRaceSearch(suggestionSearch(today, kmRef, nearLoc), !lead);
  const suggestions = lead ? [] : raceSuggestions(flattenRaces(found.races), {
    today, km: kmRef, listed: participations, loc: near.nearMe ? near.loc : null,
  });
  const best = bestSecByKey(runs);
  const order = goalOrder(feeling, variant);
  const weeksAway = (date: string) => Math.max(1, Math.round((new Date(date + "T00:00:00").getTime() - new Date(today + "T00:00:00").getTime()) / (7 * 86400000)));

  const promotable = (p: Participation): Promotable => {
    const joined = findEdition(p.editionId);
    return joined ?? { name: String(p.label || ""), raceId: String(p.raceId || ""),
      edition: { id: String(p.editionId || ""), date: String(p.raceDate || ""), distanceKm: Number(p.distanceKm) || 0 } };
  };

  const raceRow = (name: string, date: string, km: number, onPick: () => void, sub?: string) => (
    <Card key={name + date} variant="inset" className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold truncate">{name}</p>
        <p className="text-xs text-fg-muted truncate">{[fmt.date(date), km + " km", t("whatsNext.race.weeks", { count: weeksAway(date) }), sub].filter(Boolean).join(" · ")}</p>
      </div>
      <Button size="sm" onClick={onPick} className="shrink-0">{t("whatsNext.race.train")}</Button>
    </Card>
  );

  const option = (o: GoalOption) => {
    if (o === "race") return (
      <Card key="race" variant="highlight" padding="sm" className="space-y-2.5">
        <div className="flex items-start gap-2.5">
          <Flag size={18} className="text-accent-fg-soft shrink-0 mt-0.5"/>
          <div>
            <p className="text-sm font-semibold">{t(blockRunner ? "whatsNext.race.titleBlock" : "whatsNext.race.title")}</p>
            <p className="text-xs text-fg-muted mt-0.5">{t("whatsNext.race.sub")}</p>
          </div>
        </div>
        {lead ? (
          <div className="space-y-1.5">
            <Eyebrow tone="muted">{t("whatsNext.race.wishlist")}</Eyebrow>
            {raceRow(String(lead.label || ""), String(lead.raceDate), Number(lead.distanceKm) || 0, () => answer({ choice: "race", edition: promotable(lead) }))}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Eyebrow tone="muted">{t("whatsNext.race.suggested")}</Eyebrow>
              <Chip size="pill" on={near.nearMe} onClick={() => void near.toggleNearMe()} className="shrink-0">
                <MapPin size={11}/>{near.status === "locating" ? t("whatsNext.race.locating") : t("whatsNext.race.nearMe")}
              </Chip>
            </div>
            {near.status === "denied" && <p role="alert" className="text-xs text-warn-fg">{t("whatsNext.race.denied")}</p>}
            {found.status === "loading" ? <p className="text-xs text-fg-faint">{t("races.find.searching")}</p>
              : found.status === "error" ? (
                <p className="text-xs text-fg-muted">{t("races.find.searchFailed")}{" "}
                  <TextButton tone="accent" strong underline={false} onClick={found.retry}>{t("races.find.retry")}</TextButton></p>
              )
              : suggestions.length
              ? suggestions.map(({ e, distM }) => raceRow(String(e.name), e.edition.date, Number(e.edition.distanceKm) || 0,
                  () => answer({ choice: "race", edition: e }), distM != null ? Math.round(distM / 1000) + " km" : undefined))
              : <p className="text-xs text-fg-muted">{t("whatsNext.race.none")}</p>}
          </div>
        )}
        <Button variant="ghost" size="sm" onClick={() => answer({ choice: "race", edition: null })} className="-ml-3">
          {t("whatsNext.race.browse")}<ChevronRight size={13}/>
        </Button>
      </Card>
    );
    if (o === "improve") return (
      <Card key="improve" variant="bordered" padding="sm" className="space-y-2.5">
        <div className="flex items-start gap-2.5">
          <Sparkles size={18} className="text-ok-fg shrink-0 mt-0.5"/>
          <div>
            <p className="text-sm font-semibold">{t("whatsNext.improve.title")}</p>
            <p className="text-xs text-fg-muted mt-0.5">{t("whatsNext.improve.sub")}</p>
          </div>
        </div>
        <div className="space-y-1.5">
          {FASTER_OPTIONS.map(({ key, km }) => (
            <RowButton key={key} variant="inset" trailing={null} onClick={() => answer({ choice: "improve", target: "faster", distanceKm: km })}
              icon={<Gauge size={16} className="text-info-fg"/>}
              title={t("whatsNext.improve.faster", { distance: t("whatsNext.improve." + (key === "5k" ? "d5" : key === "10k" ? "d10" : "dHalf")) })}
              description={best[key] ? t("whatsNext.improve.best", { time: fmt.dur(best[key]) }) : t("whatsNext.improve.noBest")}/>
          ))}
          <RowButton variant="inset" trailing={null} onClick={() => answer({ choice: "improve", target: "further", distanceKm: kmRef })}
            icon={<Mountain size={16} className="text-warn-fg"/>} title={t("whatsNext.improve.further")} description={t("whatsNext.improve.furtherSub")}/>
          <RowButton variant="inset" trailing={null} onClick={() => answer({ choice: "improve", target: "healthy", distanceKm: kmRef })}
            icon={<Leaf size={16} className="text-ok-fg"/>} title={t("whatsNext.improve.healthy")} description={t("whatsNext.improve.healthySub")}/>
        </div>
      </Card>
    );
    return (
      <Card key="lighter" variant="hero-ok" padding="sm" className="space-y-2.5">
        <div className="flex items-start gap-2.5">
          <Target size={18} className="text-ok-fg shrink-0 mt-0.5"/>
          <div>
            <p className="text-sm font-semibold">{t("whatsNext.lighter.title")}</p>
            <p className="text-xs text-fg-muted mt-0.5">{t("whatsNext.lighter.sub")}</p>
          </div>
        </div>
        <Button variant="ok" fullWidth onClick={() => answer({ choice: "lighter" })}>{t("whatsNext.lighter.cta")}</Button>
      </Card>
    );
  };

  return (
    <Sheet onClose={later} label={t("whatsNext.eyebrow")} width="lg" maxHeight="90vh" spacing="roomy" handle="none">
      <Eyebrow>{t("whatsNext.eyebrow")}</Eyebrow>

      {step === "recap" && recap && (
        <>
          <div>
            <h3 className="text-base font-bold">{t(blockRunner ? "whatsNext.recap.titleOpen" : "whatsNext.recap.title")}</h3>
            <p className="text-xs text-fg-muted mt-0.5">{t("whatsNext.recap.sub")}</p>
          </div>
          <BlockRecap recap={recap}/>
          <Button fullWidth onClick={() => setStep("feeling")}>{t("whatsNext.continue")}</Button>
        </>
      )}

      {step === "feeling" && (
        <>
          <div>
            <h3 className="text-base font-bold">{t("whatsNext.feeling.title")}</h3>
            <p className="text-xs text-fg-muted mt-0.5">{t("whatsNext.feeling.sub")}</p>
          </div>
          <div className="space-y-2">
            {FEELINGS.map(f => (
              <RowButton key={f} variant="boxed" onClick={() => { setFeeling(f); setStep("goals"); }}
                title={t("whatsNext.feeling." + f)} description={t("whatsNext.feeling." + f + "Sub")}/>
            ))}
          </div>
        </>
      )}

      {step === "goals" && (
        <>
          {variant === "raceFirst" ? (
            <div className="text-center">
              <h3 className="text-base font-bold">{t("whatsNext.goals.raceFirstTitle", { label })}</h3>
              <p className="text-xs text-fg-muted mt-0.5">{t("whatsNext.goals.raceFirstSub")}</p>
            </div>
          ) : (
            <h3 className="text-base font-bold">{t("whatsNext.goals.title")}</h3>
          )}
          <div className="space-y-3">{order.map(option)}</div>
        </>
      )}

      <div className="flex justify-center">
        <Button variant="ghost" onClick={later}>{t("whatsNext.later")}</Button>
      </div>
    </Sheet>
  );
}
