import { CalendarClock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";
import { fmt } from "../utils/format";
import type { RaceDateChange } from "../utils/races";

type Props = {
  change: RaceDateChange;
  onApply: (c: RaceDateChange) => void;
  onKeep: (c: RaceDateChange) => void;
};

// A race on the user's list whose calendar date moved after they planned around it.
export function RaceDateChangeCard({ change, onApply, onKeep }: Props) {
  const { t } = useTranslation();
  return (
    <PromptCard live tone="warn" icon={<CalendarClock size={17}/>} title={t("races.dateChange.title")}
      body={<>
        <p>{t("races.dateChange.body", { label: change.label, newDate: fmt.date(change.newDate), oldDate: fmt.date(change.oldDate) })}</p>
        {change.isTarget && <p>{t("races.dateChange.planNote")}</p>}
      </>}
      actions={<>
        <Button size="sm" onClick={() => onApply(change)}>{t(change.isTarget ? "races.dateChange.updatePlan" : "races.dateChange.useNewDate")}</Button>
        <Button size="sm" variant="secondary" onClick={() => onKeep(change)}>{t("races.dateChange.keep")}</Button>
      </>}/>
  );
}

type ListProps = {
  changes?: RaceDateChange[] | undefined;
  onApply?: ((c: RaceDateChange) => void) | undefined;
  onKeep?: ((c: RaceDateChange) => void) | undefined;
};

export function RaceDateChanges({ changes, onApply, onKeep }: ListProps) {
  if (!changes?.length || !onApply || !onKeep) return null;
  return <>{changes.map(c => <RaceDateChangeCard key={c.editionId} change={c} onApply={onApply} onKeep={onKeep}/>)}</>;
}
