import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Flag, Pencil, ShieldCheck } from "lucide-react";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { currentLang } from "../i18n";
import { INPUT_CLS } from "../constants";
import { isAndroid, isNative } from "../native";
import { loadPhoto } from "../share/photo";
import { cheersLine } from "../share/cardModel";
import type { CardStyle } from "../share/cardModel";
import { cardSummary } from "../share/cardSummary";
import { cardView, useCardInput } from "../share/cardView";
import type { CardSource } from "../share/cardView";
import { CARD_H, drawCard, HEADLINE_Y, WORDS_LINES } from "../share/drawCard";
import type { CardView, TFn } from "../share/drawCard";
import { toPublicCard } from "../share/publicCard";
import { opensShareSheet } from "../share/shareImage";
import type { PreparedImage } from "../share/shareImage";
import { CREATED_PER_DAY, LIVE_PER_USER, publishCardLink, shareLinksOn } from "../share/shareLinkPublish";
import type { LinkPublish } from "../share/shareLinkPublish";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import type { ShareEntry } from "../share/shareEvents";
import { CardSheet, CardToggle } from "./CardSheet";
import type { CardSheetEvents, CardShareLink } from "./CardSheet";
import { Chip } from "../components/ui/Chip";

export type ShareCardProps = CardSource & {
  // Where the builder was opened from, for the share counter.
  entry: ShareEntry;
  showToast?: ((msg: string, type?: string) => void) | undefined;
  // Opens Settings on Shared run cards (the "too many links" notice offers it); absent where the hub can't.
  onOpenSharedCards?: (() => void) | undefined;
  onClose: () => void;
};

const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (o: object | null | undefined) => {
  if (!o) return 0;
  if (!ids.has(o)) ids.set(o, ++nextId);
  return ids.get(o)!;
};

const WORDS_MAX = 90;

// The share builder: one preview, the offered styles, a few switches, one button.
// docs/share-card.md ("The builder").
export function ShareCardSheet({ entry, run, runs, plan, settings, participations, points, session, showToast, onOpenSharedCards, onClose }: ShareCardProps) {
  const { t } = useTranslation();
  const tf: TFn = (key, vars) => t(key, vars ?? {});
  const { input, shape: byDefault, trimmed, whole, indoor, offered, preselected } = useCardInput({ run, runs, plan, settings, participations, points, session });
  const [picked, setStyle] = useState<CardStyle>(preselected);
  const style = offered.includes(picked) ? picked : preselected;
  // The runner's own picture behind the card, cropped on the device; never uploaded. docs/share-card.md ("Photo").
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const shootRef = useRef<HTMLInputElement>(null);
  const photoSeq = useRef(0);
  // The runner's own line on the route card; image only. docs/share-card.md ("Your own words").
  const [wordsDraft, setWords] = useState("");
  const words = wordsDraft.split("\n").map(l => l.trim()).filter(Boolean).slice(0, WORDS_LINES).join("\n");
  // The pencil beside the preview's headline opens the box, and closes it again while it is empty.
  // Never closed on blur: the switches under it would jump up under the runner's tap.
  const [editingWords, setEditingWords] = useState(false);
  const wordsRef = useRef<HTMLTextAreaElement>(null);
  const wordsOpen = style === "route" && (editingWords || !!wordsDraft);
  const editWords = () => {
    if (!wordsOpen) setEditingWords(true);
    else if (words) wordsRef.current?.focus();
    else { setWords(""); setEditingWords(false); }
  };
  // An empty box doesn't follow the runner to another style and back: it would grab focus from a chip tap.
  const pickStyle = (s: CardStyle) => { setStyle(s); if (!words) { setWords(""); setEditingWords(false); } };
  const takesSelfie = isNative || (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
  // Android's camera app picks its own lens: `capture="user"` is ignored there.
  const selfieLabel = isAndroid ? "shareCard.photo.take" : "shareCard.photo.selfie";
  const onPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Emptied so picking the same file again still fires.
    e.target.value = "";
    if (!file) return;
    // Only the latest pick lands: a slow decode must not undo a later pick or a Remove.
    const seq = ++photoSeq.current;
    void loadPhoto(file).then(
      c => { if (seq === photoSeq.current) setPhoto(c); },
      () => { if (seq === photoSeq.current) showToast?.(t("shareCard.photo.failed"), "err"); },
    );
  };
  const removePhoto = () => { photoSeq.current++; setPhoto(null); };
  const [showRoute, setShowRoute] = useState(true);
  // Null until the runner touches it: trimmed, except a race. Offered only when both lines exist.
  const [trimPick, setTrim] = useState<boolean | null>(null);
  const canTrim = !!trimmed && !!whole;
  const trim = trimPick ?? !!byDefault?.masked;
  const shape = canTrim ? (trim ? trimmed : whole) : byDefault;
  const [showPace, setShowPace] = useState(true);
  const [showHr, setShowHr] = useState(false);
  const [showCheers, setShowCheers] = useState(true);
  // Level B (docs/share-link.md): the button waits for app_config.share_links.
  const [linksOn, setLinksOn] = useState(false);
  const [addLink, setAddLink] = useState(true);
  const [linking, setLinking] = useState(false);
  // Keyed by the card it was raised for: a notice about one card never sits under another.
  const [linkNotice, setLinkNotice] = useState<{ key: string; text: string; total?: boolean } | null>(null);
  // Set when a web tap's activation expired after publishing: the next tap shares the cached URL at once.
  const [ready, setReady] = useState<{ key: string; linked: boolean } | null>(null);
  // One page per card as drawn (`prepKey`); a refused publish is remembered when retrying can't change it.
  const urls = useRef(new Map<string, string>());
  const refused = useRef(new Map<string, LinkPublish>());
  // A failed publish that also cost the tap its activation: the next tap sends the image without trying again.
  const imageOnly = useRef(new Set<string>());

  useEffect(() => {
    let alive = true;
    void shareLinksOn().then(on => { if (alive) setLinksOn(on); });
    return () => { alive = false; };
  }, []);

  // Counted against the style offered at open, even if a late trace changes the pre-selection.
  const [openedWith] = useState(preselected);
  const view: CardView = { ...cardView(input, style, shape, indoor, { showRoute, showPace, showHr, showCheers }, tf), photo, ...(style === "route" && words && { words }) };

  const summary = cardSummary(view, tf);
  const routeOn = view.style === "route" && view.showRoute && !!view.shape;
  const NoteIcon = shape?.masked ? ShieldCheck : Flag;
  // Only where Share opens a sheet: a download drops the text, so a page made there would reach no one.
  // Never with a photo or the runner's own words: a page stores keyed parameters, not pixels or free text.
  const linkOffered = linksOn && !!run.id && opensShareSheet() && !photo;
  const linkAvailable = linkOffered && !view.words;
  const hrShown = view.model.stats.some(st => st.label.key === "shareCard.stat.hr");

  const fileName = `run-${run.date}.${photo ? "jpg" : "png"}`;
  // Everything the exported pixels depend on; the trace's identity stands in for its shape.
  const prepKey = [style, showRoute, showPace, showHr, showCheers, idOf(shape), idOf(photo), view.words ?? "", summary].join("|");

  const linkNoticeFor = (r: LinkPublish): { key: string; text: string; total?: boolean } | null => {
    if (r.status === "published") return null;
    const key = prepKey;
    if (r.status === "limit") {
      if (r.which === "total") return { key, text: t("shareCard.link.limitTotal", { count: LIVE_PER_USER }), total: true };
      return { key, text: r.which === "day" ? t("shareCard.link.limitDay", { count: CREATED_PER_DAY }) : t("shareCard.link.limitGlobal") };
    }
    return { key, text: t(`shareCard.link.${r.status}`) };
  };

  // The card's URL: cached, else published. Null = the image goes out with the store link and a notice says why.
  const cardLinkFor = async (image: PreparedImage): Promise<string | null> => {
    const cached = urls.current.get(prepKey);
    if (cached) return cached;
    if (imageOnly.current.delete(prepKey)) return null;
    const failed = refused.current.get(prepKey);
    if (failed) { setLinkNotice(linkNoticeFor(failed)); return null; }
    setLinking(true);
    let r: LinkPublish;
    try {
      r = await publishCardLink({ runId: run.id!, card: toPublicCard(view, input, currentLang()), image: image.blob });
    } catch {
      r = { status: "unavailable" };
    } finally {
      setLinking(false);
    }
    if (r.status !== "published") {
      if (r.status === "invalid" || r.status === "off") refused.current.set(prepKey, r);
      setLinkNotice(linkNoticeFor(r));
      return null;
    }
    urls.current.set(prepKey, r.url);
    return r.url;
  };

  const shareUrl = async (image: PreparedImage): Promise<CardShareLink> => {
    if (!linkAvailable || !addLink) return { url: null };
    const publishes = !urls.current.has(prepKey) && !refused.current.has(prepKey) && !imageOnly.current.has(prepKey);
    const url = await cardLinkFor(image);
    // A browser refuses navigator.share once the tap's activation lapsed over the publish (unknown = lapsed).
    if (publishes && !isNative && !(typeof navigator !== "undefined" && navigator.userActivation?.isActive)) {
      if (!url) imageOnly.current.add(prepKey);
      setReady({ key: prepKey, linked: !!url });
      return { url, hold: true };
    }
    return { url };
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
      imageType={photo ? "image/jpeg" : "image/png"}
      linkTag={style}
      summary={summary}
      events={events}
      showToast={showToast}
      onClose={onClose}
      onShareTap={() => { setLinkNotice(null); setReady(null); }}
      shareUrl={shareUrl}
      busyLabel={linking ? t("shareCard.link.creating") : null}
      above={close => (
        <>
          {linkNotice?.key === prepKey && (
            <Notice tone="warn" live className="mb-2">
              {linkNotice.text}
              {linkNotice.total && onOpenSharedCards && (
                <Button variant="outline" size="sm" className="mt-2" onClick={() => { close(); onOpenSharedCards(); }}>
                  {t("shareCard.link.openShared")}
                </Button>
              )}
            </Notice>
          )}
          {ready?.key === prepKey && <Notice tone="info" live className="mb-2">{t(ready.linked ? "shareCard.link.ready" : "shareCard.link.readyImage")}</Notice>}
        </>
      )}
      overlay={style === "route" && (
        // oxlint-disable-next-line local/no-raw-button -- a round pencil pinned beside the preview's headline; no primitive hangs off a canvas
        <button type="button" onClick={editWords} aria-label={t("shareCard.words.edit")}
          aria-expanded={wordsOpen} aria-controls="share-card-words"
          className="absolute left-full ml-2 -translate-y-3/4 w-11 h-11 rounded-full bg-accent text-fg shadow-lg flex items-center justify-center"
          style={{ top: `${(HEADLINE_Y[photo ? "photo" : "plain"] / CARD_H) * 100}%` }}>
          <Pencil size={14} aria-hidden />
        </button>
      )}
      note={(
        <>
          {wordsOpen && (
            <div className="text-left">
              <label htmlFor="share-card-words" className="block text-sm font-semibold text-fg">{t("shareCard.words.label")}</label>
              <p id="share-card-words-hint" className="text-xs text-fg-muted mb-2">
                {t("shareCard.words.hint")}{linkOffered && " " + t("shareCard.words.noLink")}
              </p>
              <textarea id="share-card-words" ref={wordsRef} autoFocus={editingWords && !wordsDraft} rows={WORDS_LINES} aria-describedby="share-card-words-hint" className={INPUT_CLS + " resize-none"} maxLength={WORDS_MAX}
                value={wordsDraft} placeholder={view.style === "route" ? tf(view.model.headline.key, view.model.headline.vars) : ""}
                onChange={e => setWords(e.target.value)} />
            </div>
          )}
          {routeOn && shape && (
            <p className="flex items-start justify-center gap-1.5 text-xs text-fg-muted text-center">
              <NoteIcon size={14} className="shrink-0 mt-px text-fg-faint" aria-hidden />
              {t(shape.masked ? "shareCard.privacyNote" : "shareCard.wholeNote")}
            </p>
          )}
        </>
      )}
      chips={(
        <div role="group" aria-label={t("shareCard.styleGroup")}
          className="grid gap-2" style={{ gridTemplateColumns: `repeat(${offered.length}, minmax(0, 1fr))` }}>
          {offered.map(s => (
            <Chip key={s} size="md" on={style === s} onClick={() => pickStyle(s)}>
              {t(`shareCard.styles.${s}`)}
            </Chip>
          ))}
        </div>
      )}
      toggles={(
        <div className="rounded-2xl bg-surface divide-y divide-page">
          <div className="px-4 py-2.5 space-y-2">
            <div>
              <p className="text-sm font-semibold text-fg">{t("shareCard.photo.label")}</p>
              <p className="text-xs text-fg-muted">{t("shareCard.photo.hint")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {/* A desktop browser ignores `capture` and would open the same file dialog twice. */}
              {takesSelfie && <Button variant="outline" size="sm" onClick={() => shootRef.current?.click()}>{t(selfieLabel)}</Button>}
              <Button variant="outline" size="sm" onClick={() => pickRef.current?.click()}>{t("shareCard.photo.choose")}</Button>
              {photo && <Button variant="ghost" size="sm" onClick={removePhoto}>{t("shareCard.photo.remove")}</Button>}
            </div>
            <input ref={pickRef} type="file" accept="image/*" className="hidden" onChange={onPhoto} data-testid="photo-pick" />
            <input ref={shootRef} type="file" accept="image/*" capture="user" className="hidden" onChange={onPhoto} />
          </div>
          {style === "route" && (
            <CardToggle label={t("shareCard.toggles.route")} hint={t("shareCard.toggles.routeHint")} on={showRoute} onChange={setShowRoute} />
          )}
          {routeOn && canTrim && <CardToggle label={t("shareCard.toggles.trim")} hint={t("shareCard.toggles.trimHint")} on={trim} onChange={setTrim} />}
          {!indoor && <CardToggle label={t("shareCard.toggles.pace")} hint={t("shareCard.toggles.paceHint")} on={showPace} onChange={setShowPace} />}
          {cheersLine(run) && <CardToggle label={t("shareCard.showCheers")} hint={t("shareCard.showCheersHint")} on={showCheers} onChange={setShowCheers} />}
          {indoor && !!run.hr && <CardToggle label={t("shareCard.toggles.hr")} hint={t("shareCard.toggles.hrHint")} on={showHr} onChange={setShowHr} />}
          {linkAvailable && (
            <CardToggle label={t("shareCard.link.toggle")} on={addLink} onChange={setAddLink}
              hint={t(!routeOn ? "shareCard.link.disclosure" : shape?.masked ? "shareCard.link.disclosureRoute" : "shareCard.link.disclosureRouteFull") + (hrShown ? " " + t("shareCard.link.disclosureHr") : "")} />
          )}
        </div>
      )}
    />
  );
}

export default ShareCardSheet;
