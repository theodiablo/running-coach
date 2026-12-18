import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ShieldCheck } from "lucide-react";
import { cheersLine } from "../share/cardModel";
import type { CardStyle, Stat } from "../share/cardModel";
import { cardView, useCardInput } from "../share/cardView";
import type { CardSource } from "../share/cardView";
import { drawCard } from "../share/drawCard";
import type { CardView, TFn } from "../share/drawCard";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import type { ShareEntry } from "../share/shareEvents";
import { CardSheet, CardToggle } from "./CardSheet";
import { cardChip } from "./cardChip";
import type { CardSheetEvents } from "./CardSheet";

export type ShareCardProps = CardSource & {
  // Where the builder was opened from, for the share counter.
  entry: ShareEntry;
  showToast?: (msg: string, type?: string) => void;
  onClose: () => void;
};

const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (o: object | null | undefined) => {
  if (!o) return 0;
  if (!ids.has(o)) ids.set(o, ++nextId);
  return ids.get(o)!;
};

const statText = (t: TFn, s: Stat) => `${t(s.label.key)} ${s.value}${s.unit ? " " + s.unit : ""}`;

// The share builder: one preview, the offered styles, a few switches, one button.
// docs/share-card.md ("The builder").
export function ShareCardSheet({ entry, run, runs, plan, settings, participations, points, session, showToast, onClose }: ShareCardProps) {
  const { t } = useTranslation();
  const tf: TFn = (key, vars) => t(key, vars ?? {});
  const { input, masked, indoor, offered, preselected } = useCardInput({ run, runs, plan, settings, participations, points, session });
  const [picked, setStyle] = useState<CardStyle>(preselected);
  const style = offered.includes(picked) ? picked : preselected;
  const [showRoute, setShowRoute] = useState(true);
  const [showPace, setShowPace] = useState(true);
  const [showHr, setShowHr] = useState(false);
  const [showCheers, setShowCheers] = useState(true);

  // Counted against the style offered at open, even if a late trace changes the pre-selection.
  const [openedWith] = useState(preselected);
  const view: CardView = cardView(input, style, masked, indoor, { showRoute, showPace, showHr, showCheers }, tf);

  const summary = (() => {
    const lead: string[] = [];
    if (view.style === "number") {
      const m = view.model;
      if (m.tag) lead.push(t(m.tag.key, m.tag.vars ?? {}));
      lead.push([m.label ? t(m.label.key) : "", m.figure + (m.unit ? " " + m.unit : "")].filter(Boolean).join(" "));
      if (m.context) lead.push(t(m.context.key, m.context.vars ?? {}));
    } else if (view.style === "week") {
      const m = view.model;
      lead.push(m.header.kind === "race" ? m.header.title || t("shareCard.week.myRace") : t("shareCard.week.block", { block: m.header.block }));
      if (m.header.kind === "race") lead.push(m.header.daysToGo === 0 ? t("shareCard.week.raceDay") : t("shareCard.week.daysToGo", { count: m.header.daysToGo }));
      lead.push(t("shareCard.week.weekOf", { n: m.weekN, m: m.weekM }), t("shareCard.week.summary", { done: m.done, planned: m.planned, km: m.weekKm }));
    } else {
      lead.push(t(view.model.headline.key));
      if (view.model.pill) lead.push(t("shareCard.route.pill", { dist: t(view.model.pill.dist), time: view.model.pill.time }));
    }
    const parts = [t(`shareCard.styles.${style}`), ...lead, ...view.model.stats.map(s => statText(tf, s))];
    if (view.cheers) parts.push(t(view.cheers.key, view.cheers.vars ?? {}));
    if (view.style === "route" && view.showRoute && view.shape) parts.push(t("shareCard.toggles.route"));
    return parts.join(", ");
  })();

  const fileName = `run-${run.date}.png`;
  // Everything the exported pixels depend on; the trace's identity stands in for its shape.
  const prepKey = [style, showRoute, showPace, showHr, showCheers, idOf(masked), summary].join("|");

  const events: CardSheetEvents = {
    opened: () => shareOpened(entry, openedWith),
    handedOff: (result, first, timings) => shareHandedOff(result, entry, openedWith, style, first, timings),
    closed: () => shareClosed(entry, openedWith, style),
  };

  return (
    <CardSheet
      draw={(ctx, scale) => drawCard(ctx, view, scale)}
      prepKey={prepKey}
      fileName={fileName}
      linkTag={style}
      summary={summary}
      events={events}
      showToast={showToast}
      onClose={onClose}
      note={view.style === "route" && view.showRoute && view.shape && (
        <p className="flex items-start justify-center gap-1.5 text-xs text-fg-muted text-center">
          <ShieldCheck size={14} className="shrink-0 mt-px text-fg-faint" aria-hidden />
          {t("shareCard.privacyNote")}
        </p>
      )}
      chips={(
        <div role="group" aria-label={t("shareCard.styleGroup")}
          className="grid gap-2" style={{ gridTemplateColumns: `repeat(${offered.length}, minmax(0, 1fr))` }}>
          {offered.map(s => (
            <button key={s} type="button" aria-pressed={style === s} onClick={() => setStyle(s)} className={cardChip(style === s)}>
              {t(`shareCard.styles.${s}`)}
            </button>
          ))}
        </div>
      )}
      toggles={(
        <div className="rounded-2xl bg-surface divide-y divide-slate-900">
          {style === "route" && (
            <CardToggle label={t("shareCard.toggles.route")} hint={t("shareCard.toggles.routeHint")} on={showRoute} onChange={setShowRoute} />
          )}
          {!indoor && <CardToggle label={t("shareCard.toggles.pace")} hint={t("shareCard.toggles.paceHint")} on={showPace} onChange={setShowPace} />}
          {cheersLine(run) && <CardToggle label={t("shareCard.showCheers")} hint={t("shareCard.showCheersHint")} on={showCheers} onChange={setShowCheers} />}
          {indoor && !!run.hr && <CardToggle label={t("shareCard.toggles.hr")} hint={t("shareCard.toggles.hrHint")} on={showHr} onChange={setShowHr} />}
        </div>
      )}
    />
  );
}

export default ShareCardSheet;
