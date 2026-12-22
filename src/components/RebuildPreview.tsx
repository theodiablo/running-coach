import { useTranslation } from "react-i18next";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { Tag } from "./ui/Tag";
import { ArrowLeft } from "lucide-react";
import { TCLR } from "../constants";
import { fmt } from "../utils/format";
import { useDismissable } from "../hooks/useDismissable";
import type { PlanDiff, SessionChange, WeekDiff } from "../utils/planDiff";
import type { PlanSession, RunType } from "../types";

type RebuildPreviewProps = {
  diff: PlanDiff;
  raceDate: string;
  onApply: () => void;
  onBack: () => void;
  onKeep: () => void;
};

const typeClass = (type: PlanSession["type"]) => TCLR[type as RunType] || TCLR.OTHER;
const km1 = (n: number) => n.toFixed(1);

// Unchanged weeks between two changed ones collapse into one "no change" row.
type Block = { kind: "week"; week: WeekDiff } | { kind: "same"; from: string; to: string };
const blocks = (weeks: WeekDiff[]): Block[] => {
  const out: Block[] = [];
  for (const week of weeks) {
    const last = out[out.length - 1];
    if (week.changes.length) out.push({ kind: "week", week });
    else if (last?.kind === "same") last.to = week.start;
    else out.push({ kind: "same", from: week.start, to: week.start });
  }
  return out;
};

export function RebuildPreview({ diff, raceDate, onApply, onBack, onKeep }: RebuildPreviewProps) {
  const { t } = useTranslation();
  useDismissable(true, onBack);
  const typeLabel = (s: PlanSession) => t("common.types." + s.type, { defaultValue: s.type });

  const row = (c: SessionChange, i: number) => {
    const { before: b, after: a } = c;
    const tag = !b ? t("plan.preview.added") : !a ? t("plan.preview.removed") : null;
    const cur = a ?? b!;
    const typeChanged = !!(a && b && a.type !== b.type);
    const kmChanged = !!(a && b && Number(a.km) !== Number(b.km));
    return (
      <li key={c.date + i} className="flex items-start gap-2 bg-accent/5 rounded-lg px-2 py-1.5 -mx-2">
        <span className="w-14 flex-shrink-0 text-xs text-fg-faint pt-0.5">{fmt.sht(c.date)}</span>
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-1.5 flex-wrap">
            {typeChanged && <span className="text-xs font-bold line-through text-fg-faint">{typeLabel(b!)}</span>}
            <span className={"text-xs font-bold " + (a ? typeClass(cur.type) : "line-through text-fg-faint")}>{typeLabel(cur)}</span>
            {tag && <Tag tone={a ? "ok" : "neutral"}>{tag}</Tag>}
          </div>
          {a && b && !typeChanged && !kmChanged && <p className="text-xs text-fg-muted mt-0.5">{a.desc}</p>}
        </div>
        <span className="text-sm tabular-nums flex-shrink-0 flex items-baseline gap-1.5">
          {kmChanged && <span className="text-xs text-fg-faint line-through">{km1(Number(b!.km))}</span>}
          <span className={a ? "text-fg-soft" : "text-fg-faint line-through"}>{km1(Number(cur.km))} km</span>
        </span>
      </li>
    );
  };

  const changed = diff.changed > 0;

  return (
    <div className="p-4 max-w-lg mx-auto">
      <div className="flex items-center gap-2.5 mt-4 mb-1">
        <Button variant="secondary" iconOnly className="shrink-0" onClick={onBack} aria-label={t("common.back")}><ArrowLeft size={18}/></Button>
        <h2 className="text-lg font-bold">{t("plan.preview.title")}</h2>
      </div>
      <p className="text-xs text-fg-faint mb-3">{t("plan.preview.intro")}</p>

      <div className="flex flex-wrap gap-1.5 mb-4">
        {changed
          ? <Tag size="md" tone="warn">{t("plan.preview.changed", { count: diff.changed })}</Tag>
          : <Tag size="md" tone="ok">{t("plan.preview.noChanges")}</Tag>}
        {diff.raceDateMoved
          ? <Tag size="md" tone="warn">{t("plan.preview.raceMoved", { date: fmt.sht(raceDate) })}</Tag>
          : <Tag size="md" tone="ok">{t("plan.preview.raceSame")}</Tag>}
        {diff.keptDone > 0 && <Tag size="md" tone="neutral">{t("plan.preview.kept", { count: diff.keptDone })}</Tag>}
      </div>

      <div className="space-y-2">
        {blocks(diff.weeks).map(bl => bl.kind === "same" ? (
          <div key={"same" + bl.from} className="bg-surface/60 rounded-2xl px-3 py-2.5 flex justify-between text-xs text-fg-muted">
            <span>{bl.from === bl.to
              ? t("plan.preview.weekOf", { date: fmt.sht(bl.from) })
              : t("plan.preview.range", { from: fmt.sht(bl.from), to: fmt.sht(bl.to) })}</span>
            <span>{t("plan.preview.noChange")}</span>
          </div>
        ) : (
          <Card key={bl.week.start} padding="sm">
            <div className="flex justify-between text-xs mb-1.5">
              <span className="font-semibold text-fg-soft">{t("plan.preview.weekOf", { date: fmt.sht(bl.week.start) })}</span>
              <span className="text-fg-muted tabular-nums">
                {km1(bl.week.kmBefore) !== km1(bl.week.kmAfter) && <><span className="line-through text-fg-faint">{km1(bl.week.kmBefore)}</span> → </>}
                {km1(bl.week.kmAfter)} km
              </span>
            </div>
            <ul className="space-y-1">{bl.week.changes.map(row)}</ul>
          </Card>
        ))}
      </div>

      <Button size="xl" fullWidth className="mt-5" onClick={onApply}>{changed ? t("plan.preview.apply") : t("plan.preview.applySettings")}</Button>
      <Button variant="outline" size="xl" fullWidth className="mt-2" onClick={onKeep}>{t("plan.preview.keep")}</Button>
    </div>
  );
}
