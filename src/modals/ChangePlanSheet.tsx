// "Change my plan": asks what the runner wants to change, and each answer opens one single-purpose
// place (RecordSheet's pattern). Every door that changes the plan leads here.

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftRight, CalendarDays, Flag, Gauge } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { CoachAvatar } from "../components/CoachAvatar";

export type ChangePlanChoice = "goal" | "avail" | "style" | "session" | "coach";

type ChangePlanSheetProps = {
  /** A plan with no race: the goal row reads "What I'm training for". */
  openPlan?: boolean;
  onPick: (choice: ChangePlanChoice) => void;
  onClose: () => void;
};

export function ChangePlanSheet({ openPlan = false, onPick, onClose }: ChangePlanSheetProps) {
  const { t } = useTranslation();

  const pick = (choice: ChangePlanChoice) => () => { onClose(); onPick(choice); };
  const row = (choice: ChangePlanChoice, icon: ReactNode, title: string, sub: string) => (
    <button key={choice} onClick={pick(choice)}
      className="w-full flex items-center gap-3 bg-slate-700/60 hover:bg-raised border border-line-strong text-slate-100 px-4 py-3 rounded-xl text-left transition-colors">
      <span className="w-5 flex justify-center flex-shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-fg-muted">{sub}</span>
      </span>
    </button>
  );

  return (
    <Sheet onClose={onClose} label={t("plan.change.title")} title={t("plan.change.title")}>
      {row("goal", <Flag size={18} className="text-accent-fg"/>,
        t(openPlan ? "plan.change.goalOpen" : "plan.change.goal"), t(openPlan ? "plan.change.goalOpenSub" : "plan.change.goalSub"))}
      {row("avail", <CalendarDays size={18} className="text-sky-400"/>, t("plan.change.avail"), t("plan.change.availSub"))}
      {row("style", <Gauge size={18} className="text-emerald-400"/>, t("plan.change.style"), t("plan.change.styleSub"))}
      {row("session", <ArrowLeftRight size={18} className="text-fg-subtle"/>, t("plan.change.session"), t("plan.change.sessionSub"))}
      {row("coach", <CoachAvatar chip size={15}/>, t("plan.change.coach"), t("plan.change.coachSub"))}
      <p className="text-xs text-fg-faint text-center pt-1">{t("plan.change.note")}</p>
    </Sheet>
  );
}
