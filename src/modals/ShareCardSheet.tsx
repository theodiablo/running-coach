import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as LinkIcon, ShieldCheck, X } from "lucide-react";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { currentLang } from "../i18n";
import { useDismissable } from "../hooks/useDismissable";
import { isNative } from "../native";
import { cheersLine } from "../share/cardModel";
import type { CardStyle } from "../share/cardModel";
import { cardSummary } from "../share/cardSummary";
import { cardView, useCardInput } from "../share/cardView";
import type { CardSource } from "../share/cardView";
import { CARD_H, CARD_W, drawCard } from "../share/drawCard";
import type { CardView, TFn } from "../share/drawCard";
import { loadCardFonts } from "../share/fonts";
import { toPublicCard } from "../share/publicCard";
import { opensShareSheet, prepareImage, shareImage, shareLink } from "../share/shareImage";
import { CREATED_PER_DAY, LIVE_PER_USER, shareCardLink, shareLinksOn } from "../share/shareLinkPublish";
import type { LinkShare } from "../share/shareLinkPublish";
import { shareText } from "../share/shareLinkText";
import type { PreparedImage, ShareTimings } from "../share/shareImage";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import type { ShareEntry } from "../share/shareEvents";

export type ShareCardProps = CardSource & {
  // Where the builder was opened from, for the share counter.
  entry: ShareEntry;
  showToast?: (msg: string, type?: string) => void;
  // Opens Settings on Shared run cards (the "too many links" notice offers it); absent where the hub can't.
  onOpenSharedCards?: () => void;
  onClose: () => void;
};

const PREVIEW_W = 190;
const PREVIEW_H = (PREVIEW_W * CARD_H) / CARD_W;
const EXPORT_SCALE = 3;
// The export is prepared once the preview has settled, so Share only hands it off (docs/share-card.md, "Speed").
const PREP_DELAY_MS = 300;

const now = () => performance.now();
const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (o: object | null | undefined) => {
  if (!o) return 0;
  if (!ids.has(o)) ids.set(o, ++nextId);
  return ids.get(o)!;
};

async function renderExport(view: CardView): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W * EXPORT_SCALE;
  canvas.height = CARD_H * EXPORT_SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  drawCard(ctx, view, EXPORT_SCALE);
  const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, "image/png"));
  if (!blob) throw new Error("no image");
  return blob;
}

type Timings = ShareTimings & { prepMs?: number; waitMs?: number };
type Prep = { key: string; image: Promise<PreparedImage>; timings: Timings };


function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-fg">{label}</p>
        <p className="text-xs text-fg-muted">{hint}</p>
      </div>
      <button type="button" aria-pressed={on} aria-label={label} onClick={() => onChange(!on)}
        className={"shrink-0 w-12 h-7 rounded-full p-0.5 flex transition-colors " + (on ? "bg-accent justify-end" : "bg-raised-hover justify-start")}>
        <span className="w-6 h-6 rounded-full bg-white block" />
      </button>
    </div>
  );
}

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
  const [fontsReady, setFontsReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sharedOnce, setSharedOnce] = useState(false);
  // Level B (docs/share-link.md): the button waits for app_config.share_links.
  const [linksOn, setLinksOn] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkNotice, setLinkNotice] = useState<{ text: string; total?: boolean } | null>(null);
  // The page made for the card as it was drawn (`key`); `again` = the browser refused the share, so a second tap is offered.
  const [link, setLink] = useState<{ key: string; url: string; again: boolean } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Counted against the style offered at open, even if a late trace changes the pre-selection.
  const [openedWith] = useState(preselected);
  const handedOff = useRef(false);
  // Closed while a hand-off was in flight: `share()` writes `closed` only if it then doesn't hand off.
  const inFlight = useRef(false);
  const closedOn = useRef<CardStyle | null>(null);
  const closed = useRef(false);
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    shareOpened(entry, openedWith);
  }, [entry, openedWith]);
  const close = () => {
    if (!closed.current) {
      closed.current = true;
      if (inFlight.current) closedOn.current = style;
      else if (!handedOff.current) shareClosed(entry, openedWith, style);
    }
    onClose();
  };
  useDismissable(true, close);

  const view: CardView = cardView(input, style, masked, indoor, { showRoute, showPace, showHr, showCheers }, tf);

  useEffect(() => {
    let alive = true;
    void shareLinksOn().then(on => { if (alive) setLinksOn(on); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    void loadCardFonts().then(() => { if (alive) setFontsReady(true); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !fontsReady) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    canvas.width = Math.round(PREVIEW_W * dpr);
    canvas.height = Math.round(PREVIEW_H * dpr);
    drawCard(ctx, view, (PREVIEW_W * dpr) / CARD_W);
  });

  const summary = cardSummary(view, tf);
  const routeOn = view.style === "route" && view.showRoute && !!view.shape;
  const hrShown = view.model.stats.some(st => st.label.key === "shareCard.stat.hr");

  const fileName = `run-${run.date}.png`;
  // Everything the exported pixels depend on; the trace's identity stands in for its shape.
  const prepKey = [style, showRoute, showPace, showHr, showCheers, idOf(masked), summary].join("|");
  const viewRef = useRef(view);
  useEffect(() => { viewRef.current = view; });
  const prepRef = useRef<Prep | null>(null);
  // Preparations run one at a time, so an older write can never land over a newer file.
  const prepChain = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = (job: () => Promise<PreparedImage>) => {
    const image = prepChain.current.then(job);
    prepChain.current = image.catch(() => {});
    return image;
  };
  useEffect(() => {
    if (!fontsReady) return;
    const id = setTimeout(() => {
      const timings: Timings = {};
      // The card as it is now: a job queued behind a slow write must not draw a later selection under this key.
      const snapshot = viewRef.current;
      const entry: Prep = { key: prepKey, image: Promise.resolve(null as unknown as PreparedImage), timings };
      entry.image = enqueue(async () => {
        // Replaced while it waited: drawing it would only hold up the current one.
        if (prepRef.current !== entry) throw new Error("superseded");
        const t0 = now();
        const blob = await renderExport(snapshot);
        timings.prepMs = Math.round(now() - t0);
        return prepareImage(blob, fileName, timings);
      });
      prepRef.current = entry;
    }, PREP_DELAY_MS);
    return () => clearTimeout(id);
  }, [prepKey, fontsReady, fileName]);

  // The export for this tap: the prepared one when it is for this card, else drawn now.
  const obtainImage = async (): Promise<{ image: PreparedImage; timings: Timings }> => {
    let image: PreparedImage | null = null;
    let timings: Timings = {};
    const prep = prepRef.current;
    if (prep && prep.key === prepKey) {
      image = await prep.image.catch(() => null);
      if (image) timings = { ...prep.timings };
    }
    if (!image) {
      const t0 = now();
      const blob = await renderExport(view);
      timings.prepMs = Math.round(now() - t0);
      // This write replaces the one cache file, so an earlier preparation no longer matches it.
      if (isNative) prepRef.current = null;
      // Queued in a shell only: there it writes the one cache file; the web writes nothing and must stay quick.
      image = isNative ? await enqueue(() => prepareImage(blob, fileName, timings)) : { blob, fileName };
    }
    return { image, timings };
  };

  const share = async () => {
    // The ref, not `busy`: a double tap lands before the re-render that disables the button.
    if (inFlight.current) return;
    setBusy(true);
    inFlight.current = true;
    const tap = now();
    try {
      const { image, timings } = await obtainImage();
      timings.waitMs = Math.round(now() - tap);
      const result = await shareImage(image, t("shareCard.shareText", { url: shareLink(style) }), timings);
      if (result === "shared" || result === "saved") {
        shareHandedOff(result, entry, openedWith, style, !handedOff.current, timings);
        handedOff.current = true;
        if (result === "shared") setSharedOnce(true);
      }
      // The prepared file may be what failed (the OS can clear the cache): the next tap starts afresh.
      if (result === "failed") prepRef.current = null;
      if (result === "failed") showToast?.(t("shareCard.failed"), "err");
      else if (result === "saved") showToast?.(t("shareCard.saved"));
    } catch {
      showToast?.(t("shareCard.failed"), "err");
    } finally {
      inFlight.current = false;
      if (closedOn.current && !handedOff.current) shareClosed(entry, openedWith, closedOn.current);
      setBusy(false);
    }
  };

  const linkNoticeFor = (r: LinkShare): { text: string; total?: boolean } | null => {
    if (r.status === "published") return null;
    if (r.status === "limit") {
      if (r.which === "total") return { text: t("shareCard.link.limitTotal", { count: LIVE_PER_USER }), total: true };
      return { text: r.which === "day" ? t("shareCard.link.limitDay", { count: CREATED_PER_DAY }) : t("shareCard.link.limitGlobal") };
    }
    return { text: t(`shareCard.link.${r.status}`) };
  };

  const shareAsLink = async () => {
    if (inFlight.current || !run.id) return;
    setLinking(true);
    setLinkNotice(null);
    inFlight.current = true;
    try {
      const { image } = await obtainImage();
      const r = await shareCardLink({ runId: run.id, card: toPublicCard(view, input, currentLang()), image: image.blob });
      if (r.status !== "published") { setLinkNotice(linkNoticeFor(r)); return; }
      setLink({ key: prepKey, url: r.url, again: r.share === "blocked" });
      if (r.share === "copied") showToast?.(t("shareCard.linkCopied"));
      else if (r.share === "failed") showToast?.(t("shareCard.failed"), "err");
    } catch {
      setLinkNotice({ text: t("shareCard.link.unavailable") });
    } finally {
      inFlight.current = false;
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

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link && link.key === prepKey ? link.url : shareLink(style));
      showToast?.(t("shareCard.linkCopied"));
    } catch {
      showToast?.(t("shareCard.linkCopyFailed"), "err");
    }
  };

  const chip = (on: boolean) => "min-h-11 rounded-xl text-sm font-semibold border transition-colors "
    + (on ? "border-accent bg-accent/10 text-accent-fg-soft" : "border-line text-fg-subtle");

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="share-card-title"
      onClick={e => e.stopPropagation()}
      className="fixed inset-0 z-[2050] bg-page flex flex-col animate-slide-up"
      style={{ paddingTop: "calc(1rem + var(--safe-top))", paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
      <div className="flex-1 overflow-y-auto px-4 max-w-md w-full mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="share-card-title" className="text-xl font-extrabold text-fg">{t("shareCard.title")}</h2>
          <button type="button" onClick={close} aria-label={t("common.close")}
            className="w-11 h-11 rounded-full bg-surface text-fg-muted hover:text-fg flex items-center justify-center">
            <X size={18} aria-hidden />
          </button>
        </div>

        <canvas ref={canvasRef} role="img" aria-label={t("shareCard.preview", { summary })}
          className="mx-auto block rounded-2xl shadow-2xl bg-slate-950"
          style={{ width: PREVIEW_W, height: PREVIEW_H }} />
        {view.style === "route" && view.showRoute && view.shape && (
          <p className="flex items-start justify-center gap-1.5 text-xs text-fg-muted text-center">
            <ShieldCheck size={14} className="shrink-0 mt-px text-fg-faint" aria-hidden />
            {t("shareCard.privacyNote")}
          </p>
        )}

        <div role="group" aria-label={t("shareCard.styleGroup")}
          className="grid gap-2" style={{ gridTemplateColumns: `repeat(${offered.length}, minmax(0, 1fr))` }}>
          {offered.map(s => (
            <button key={s} type="button" aria-pressed={style === s} onClick={() => setStyle(s)} className={chip(style === s)}>
              {t(`shareCard.styles.${s}`)}
            </button>
          ))}
        </div>

        <div className="rounded-2xl bg-surface divide-y divide-slate-900">
          {style === "route" && (
            <Toggle label={t("shareCard.toggles.route")} hint={t("shareCard.toggles.routeHint")} on={showRoute} onChange={setShowRoute} />
          )}
          {!indoor && <Toggle label={t("shareCard.toggles.pace")} hint={t("shareCard.toggles.paceHint")} on={showPace} onChange={setShowPace} />}
          {cheersLine(run) && <Toggle label={t("shareCard.showCheers")} hint={t("shareCard.showCheersHint")} on={showCheers} onChange={setShowCheers} />}
          {indoor && !!run.hr && <Toggle label={t("shareCard.toggles.hr")} hint={t("shareCard.toggles.hrHint")} on={showHr} onChange={setShowHr} />}
        </div>
      </div>
      <div className="px-4 pt-3 max-w-md w-full mx-auto">
        <button type="button" onClick={() => void share()} disabled={busy || linking || !fontsReady}
          className="w-full min-h-[52px] rounded-2xl bg-accent hover:bg-accent-strong disabled:opacity-60 text-slate-950 font-extrabold">
          {busy || !fontsReady ? t("shareCard.preparing") : t(opensShareSheet() ? "shareCard.share" : "shareCard.download")}
        </button>
        {linksOn && !!run.id && (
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
                  <Button variant="outline" size="sm" className="mt-2" onClick={() => { close(); onOpenSharedCards(); }}>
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
              <Button variant="secondary" fullWidth disabled={busy || linking || !fontsReady} onClick={() => void shareAsLink()}>
                <LinkIcon size={16} aria-hidden />
                {linking ? t("shareCard.link.creating") : t("shareCard.link.button")}
              </Button>
            )}
          </section>
        )}
        {(sharedOnce || (link && link.key === prepKey)) && (
          <Button variant="secondary" size="lg" fullWidth className="mt-2" onClick={() => void copyLink()}>
            <LinkIcon size={16} aria-hidden />
            {t("shareCard.copyLink")}
          </Button>
        )}
      </div>
    </div>
  );
}

export default ShareCardSheet;
