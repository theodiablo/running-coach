// "I did it" on a plan session: one door for every way a done session gets recorded, so the
// session card carries two verbs (Start run, I did it) instead of five.

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, Link2, PenLine } from "lucide-react";
import { Sheet } from "../components/ui/Sheet";
import { track } from "../telemetry";
import { describeSession } from "../utils/sessionDesc";
import { fmt } from "../utils/format";
import type { PlanSession } from "../types";

export type DidItChoice = "details" | "saved" | "tick";

type DidItSheetProps = {
  session: PlanSession;
  /** A future session can't be ticked off yet (it would consume sessions weeks out); the note on
   *  when it can is left out when a saved run can settle it now. */
  canTick: boolean;
  /** Runs already in the log that could be this session; absent hides the row. */
  hasSavedRuns: boolean;
  onPick: (choice: DidItChoice) => void;
  onClose: () => void;
};

export function DidItSheet({ session, canTick, hasSavedRuns, onPick, onClose }: DidItSheetProps) {
  const { t } = useTranslation();

  const pick = (choice: DidItChoice) => () => { track("did_it_picked", { choice }); onClose(); onPick(choice); };
  const row = (choice: DidItChoice, icon: ReactNode, title: string, sub: string, primary = false) => (
    // oxlint-disable-next-line local/no-raw-button -- choice row with an accent-filled primary, which RowButton has no variant for
    <button onClick={pick(choice)}
      className={"w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left transition-colors " + (primary
        ? "bg-accent hover:bg-accent-strong text-fg"
        : "bg-raised/60 hover:bg-raised border border-line-strong text-fg-strong")}>
      <span className="w-5 flex justify-center flex-shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className={"block text-xs " + (primary ? "text-fg/80" : "text-fg-muted")}>{sub}</span>
      </span>
    </button>
  );

  return (
    <Sheet onClose={onClose} label={t("log.didIt.title")} title={t("log.didIt.title")} subtitle={describeSession(session)}>
      {row("details", <PenLine size={18}/>, t("log.didIt.details"), t("log.didIt.detailsSub"), true)}
      {hasSavedRuns && row("saved", <Link2 size={18} className="text-accent-fg-soft"/>, t("log.didIt.saved"), t("log.didIt.savedSub"))}
      {canTick
        ? row("tick", <Check size={18} className="text-ok-bright"/>, t("log.didIt.tick"), t("log.didIt.tickSub"))
        : !hasSavedRuns && <p className="text-xs text-fg-faint text-center leading-snug px-2 pt-1">{t("log.didIt.tickLocked", { date: fmt.sht(session.date) })}</p>}
    </Sheet>
  );
}
