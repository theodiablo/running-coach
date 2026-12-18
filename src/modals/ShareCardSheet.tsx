import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as LinkIcon, ShieldCheck } from "lucide-react";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { currentLang } from "../i18n";
import { cheersLine } from "../share/cardModel";
import type { CardStyle } from "../share/cardModel";
import { cardSummary } from "../share/cardSummary";
import { cardView, useCardInput } from "../share/cardView";
import type { CardSource } from "../share/cardView";
import { drawCard } from "../share/drawCard";
import type { CardView, TFn } from "../share/drawCard";
import { toPublicCard } from "../share/publicCard";
import { CREATED_PER_DAY, LIVE_PER_USER, shareCardLink, shareLinksOn } from "../share/shareLinkPublish";
import type { LinkShare } from "../share/shareLinkPublish";
import { shareText } from "../share/shareLinkText";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import type { ShareEntry } from "../share/shareEvents";
import { CardSheet, CardToggle } from "./CardSheet";
import { cardChip } from "./cardChip";
import type { CardSheetEvents, CardSheetHandle } from "./CardSheet";

export type ShareCardProps = CardSource & {
  // Where the builder was opened from, for the share counter.
  entry: ShareEntry;
  showToast?: (msg: string, type?: string) => void;
  // Opens Settings on Shared run cards (the "too many links" notice offers it); absent where the hub can't.
  onOpenSharedCards?: () => void;
  onClose: () => void;
};

const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (o: object | null | undefined) => {
  if (!o) return 0;
  if (!ids.has(o)) ids.set(o, ++nextId);
  return ids.get(o)!;
};

// The share builder: one preview, the offered styles, a few switches, one button.
// docs/share-card.md ("The builder").
export function ShareCardSheet({ entry, run, runs, plan, settings, participations, points, session, showToast, onOpenSharedCards, onClose }: ShareCardProps) {
  const { t } = useTranslation();
  const tf: TFn = (key, vars) => t(key, vars ?? {});
  const { input, masked, indoor, offered, preselected } = useCardInput({ run, runs, plan, settings, participations, points, session });
  const [picked, setStyle] = useState<CardStyle>(preselected);
  const style = offered.includes(picked) ? picked : preselected;
  const [showRoute, setShowRoute] = useState(true);
  const [showPace, setShowPace] = useState(true);
  const [showHr, setShowHr] = useState(false);
  const [showCheers, setShowCheers] = useState(true);
  // Level B (docs/share-link.md): the button waits for app_config.share_links.
  const [linksOn, setLinksOn] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkNotice, setLinkNotice] = useState<{ text: string; total?: boolean } | null>(null);
  // The page made for the card as it was drawn (`key`); `again` = the browser refused the share, so a second tap is offered.
  const [link, setLink] = useState<{ key: string; url: string; again: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    void shareLinksOn().then(on => { if (alive) setLinksOn(on); });
    return () => { alive = false; };
  }, []);

  // Counted against the style offered at open, even if a late trace changes the pre-selection.
  const [openedWith] = useState(preselected);
  const view: CardView = cardView(input, style, masked, indoor, { showRoute, showPace, showHr, showCheers }, tf);

  const summary = cardSummary(view, tf);
  const routeOn = view.style === "route" && view.showRoute && !!view.shape;
  const hrShown = view.model.stats.some(st => st.label.key === "shareCard.stat.hr");

  const fileName = `run-${run.date}.png`;
  // Everything the exported pixels depend on; the trace's identity stands in for its shape.
  const prepKey = [style, showRoute, showPace, showHr, showCheers, idOf(masked), summary].join("|");

  const linkNoticeFor = (r: LinkShare): { text: string; total?: boolean } | null => {
    if (r.status === "published") return null;
    if (r.status === "limit") {
      if (r.which === "total") return { text: t("shareCard.link.limitTotal", { count: LIVE_PER_USER }), total: true };
      return { text: r.which === "day" ? t("shareCard.link.limitDay", { count: CREATED_PER_DAY }) : t("shareCard.link.limitGlobal") };
    }
    return { text: t(`shareCard.link.${r.status}`) };
  };

  const shareAsLink = async (h: CardSheetHandle) => {
    if (!run.id || h.working) return;
    setLinking(true);
    setLinkNotice(null);
    try {
      await h.withImage(async image => {
        const r = await shareCardLink({ runId: run.id!, card: toPublicCard(view, input, currentLang()), image: image.blob });
        if (r.status !== "published") { setLinkNotice(linkNoticeFor(r)); return; }
        setLink({ key: prepKey, url: r.url, again: r.share === "blocked" });
        if (r.share === "copied") showToast?.(t("shareCard.linkCopied"));
        else if (r.share === "failed") showToast?.(t("shareCard.failed"), "err");
      });
    } catch {
      setLinkNotice({ text: t("shareCard.link.unavailable") });
    } finally {
      setLinking(false);
    }
  };

  // The second tap: nothing awaited before the share, so the browser sees a live tap.
  const shareLinkAgain = async () => {
    if (!link) return;
    const r = await shareText({ text: link.url, url: link.url });
    if (r === "failed" || r === "blocked") showToast?.(t("shareCard.failed"), "err");
    else {
      if (r === "copied") showToast?.(t("shareCard.linkCopied"));
      setLink({ ...link, again: false });
    }
  };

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
      copyUrl={link && link.key === prepKey ? link.url : null}
      footer={h => linksOn && !!run.id && (
        <section aria-label={t("shareCard.link.title")} className="mt-2 rounded-2xl bg-surface p-3 space-y-2">
          <p className="text-xs text-fg-muted">
            {t(routeOn ? "shareCard.link.disclosureRoute" : "shareCard.link.disclosure")}
            {hrShown && " " + t("shareCard.link.disclosureHr")}
            {routeOn && (
              <>
                {" "}
                <button type="button" onClick={() => setShowRoute(false)}
                  className="font-semibold text-accent-fg underline underline-offset-2">
                  {t("shareCard.link.hideRoute")}
                </button>
              </>
            )}
          </p>
          {linkNotice && (
            <Notice tone="warn" live>
              {linkNotice.text}
              {linkNotice.total && onOpenSharedCards && (
                <Button variant="outline" size="sm" className="mt-2" onClick={() => { h.close(); onOpenSharedCards(); }}>
                  {t("shareCard.link.openShared")}
                </Button>
              )}
            </Notice>
          )}
          {link?.again && link.key === prepKey ? (
            <Button variant="primary" fullWidth onClick={() => void shareLinkAgain()}>
              <LinkIcon size={16} aria-hidden />
              {t("shareCard.link.again")}
            </Button>
          ) : (
            <Button variant="secondary" fullWidth disabled={h.working || linking || !h.ready} onClick={() => void shareAsLink(h)}>
              <LinkIcon size={16} aria-hidden />
              {linking ? t("shareCard.link.creating") : t("shareCard.link.button")}
            </Button>
          )}
        </section>
      )}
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
