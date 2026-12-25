import { useTranslation } from "react-i18next";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { Eyebrow } from "./ui/Eyebrow";
import { Flag, HeartPulse, Target } from "lucide-react";
import { fmt } from "../utils/format";
import type { RacePhaseInfo } from "../utils/planPhase";

// After the race: the Home slot the race countdown held. Asks how it went, then
// (once settled) how it felt, then points at what's next. The forgiving stance
// of overdue.ts applies: a slow result is amber, never red, and nothing here
// counts as a miss. docs/training-plan.md.

// "How did it feel?" answers, on the run's existing 1-10 effort field.
const FEEL_CHIPS = [["easy", 4], ["hard", 6], ["veryHard", 8], ["allOut", 10]] as const;

// Two answers a row, whatever their length.
const ANSWER = "flex-1 min-w-[40%]";

type DebriefCardProps = {
  info: RacePhaseInfo;
  // The catalogue name of the race, null for a hand-entered one (neutral copy).
  label: string | null;
  // settings.goalSec as a number; 0 when the runner never set one.
  goalSec: number;
  onRan: () => void;
  onDidntRun: () => void;
  onMoved: () => void;
  onFeel: (effort: number) => void;
};

export function DebriefCard({ info, label, goalSec, onRan, onDidntRun, onMoved, onFeel }: DebriefCardProps) {
  const { t } = useTranslation();

  if (info.debrief === "result") {
    const sec = info.resultSec;
    const line = !sec ? null
      : !goalSec ? { cls: "text-fg-subtle", text: t("dashboard.debrief.noGoal", { time: fmt.dur(sec) }) }
      : sec <= goalSec ? { cls: "text-ok-fg", text: t("dashboard.debrief.underGoal", { time: fmt.dur(sec), goal: fmt.dur(goalSec) }) }
      : { cls: "text-warn-fg", text: t("dashboard.debrief.overGoal", { time: fmt.dur(sec), goal: fmt.dur(goalSec) }) };
    return (
      <Card variant="hero-ok" padding="lg">
        <Eyebrow tone="ok" className="mb-1">{t("dashboard.debrief.result")}</Eyebrow>
        {line && <p className={"font-semibold " + line.cls}>{line.text}</p>}
        <p className="text-fg-muted text-sm mt-3">{t("dashboard.debrief.feelTitle")}</p>
        <div className="flex flex-wrap gap-2 mt-2">
          {FEEL_CHIPS.map(([key, effort]) => (
            <Button key={key} variant="secondary" className={ANSWER} onClick={() => onFeel(effort)}>{t("dashboard.debrief.feel." + key)}</Button>
          ))}
        </div>
      </Card>
    );
  }

  // Ask. A hand-entered race has no edition to name, so the question is plainer
  // and has no "moved" (the Plan tab is where its date lives).
  return (
    <Card variant="hero" padding="lg">
      <Eyebrow className="mb-1">{t("dashboard.race.title")}</Eyebrow>
      <p className="font-semibold">
        {label ? t("dashboard.debrief.askTitle", { label }) : t("dashboard.debrief.neutralTitle", { date: fmt.date(info.race.date) })}
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        <Button className={ANSWER} onClick={onRan}>
          {t(label ? "dashboard.debrief.ranIt" : "dashboard.debrief.neutralYes")}
        </Button>
        <Button variant="secondary" className={ANSWER} onClick={onDidntRun}>
          {t(label ? "dashboard.debrief.didntRun" : "dashboard.debrief.neutralNo")}
        </Button>
        {label && (
          <Button variant="secondary" className={ANSWER} onClick={onMoved}>
            {t("dashboard.debrief.moved")}
          </Button>
        )}
      </div>
    </Card>
  );
}

// The settled race's way forward: never a dead end, never urgent.
export function NextGoalCard({ onSetGoal, onBrowse }: { onSetGoal: () => void; onBrowse: () => void }) {
  const { t } = useTranslation();
  return (
    <Card variant="hero" padding="lg">
      <Eyebrow className="mb-1">{t("dashboard.next.title")}</Eyebrow>
      <p className="text-fg-subtle text-sm">{t("dashboard.next.subtitle")}</p>
      <Button fullWidth className="mt-3" onClick={onSetGoal}>
        <Target size={15}/>{t("plan.next.cta")}
      </Button>
      <Button variant="ghost" size="sm" fullWidth className="mt-2" onClick={onBrowse}>
        <Flag size={13}/>{t("dashboard.next.races")}
      </Button>
    </Card>
  );
}

// The race is done and the plan was written with a recovery after it: easy days
// until a date, nothing to answer. The next-session card below stays as normal.
export function RecoveryCard({ info }: { info: RacePhaseInfo }) {
  const { t } = useTranslation();
  const rec = info.recovery;
  if (!rec) return null;
  return (
    <Card variant="hero-ok" padding="lg">
      <Eyebrow tone="ok" className="mb-1">{t("dashboard.recoveryCard.title")}</Eyebrow>
      <p className="font-semibold">{t("dashboard.recoveryCard.headline", { date: fmt.date(rec.until) })}</p>
      <p className="text-fg-muted text-sm mt-1">
        {rec.daysLeft > 0 ? t("dashboard.recoveryCard.sub", { count: rec.daysLeft }) : t("dashboard.recoveryCard.lastDay")}
      </p>
    </Card>
  );
}

// Offered for as long as a recovery is running, debrief included.
export function SoreRow({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <Button variant="ghost" size="sm" fullWidth className="-mt-2" onClick={onOpen}>
      <HeartPulse size={13}/>{t("dashboard.sore.row")}
    </Button>
  );
}
