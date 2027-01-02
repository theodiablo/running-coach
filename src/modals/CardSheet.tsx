import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { useDismissable } from "../hooks/useDismissable";
import { isNative } from "../native";
import { CARD_H, CARD_W } from "../share/cardChrome";
import type { CardDraw } from "../share/cardChrome";
import { renderCardExport } from "../share/exportCard";
import type { ExportType } from "../share/exportCard";
import { loadCardFonts } from "../share/fonts";
import { opensShareSheet, prepareImage, shareImage, shareLink } from "../share/shareImage";
import type { PreparedImage, ShareTimings } from "../share/shareImage";

type Timings = ShareTimings & { prepMs?: number; waitMs?: number };
type Prep = { key: string; image: Promise<PreparedImage>; timings: Timings };

export type CardSheetEvents = {
  opened: () => void;
  handedOff: (event: "shared" | "saved", firstShare: boolean, timings: Timings) => void;
  closed: () => void;
};

// What the caller adds to a tap: the card's own page to send with the image. `hold` = don't hand off on this tap.
export type CardShareLink = { url: string | null; hold?: boolean };

export type CardSheetProps = {
  draw: CardDraw;
  // Everything the exported pixels depend on: the preview and export re-render when it changes.
  prepKey: string;
  fileName: string;
  imageType?: ExportType | undefined;
  linkTag: string;
  // Read out by the preview's label.
  summary: string;
  title?: string | undefined;
  chips?: ReactNode | undefined;
  note?: ReactNode | undefined;
  toggles?: ReactNode | undefined;
  // Controls laid over the preview, positioned by the caller in the card's own proportions.
  overlay?: ReactNode | undefined;
  // Notices above the Share button; `close` shuts the sheet as its own X does.
  above?: ((close: () => void) => ReactNode) | undefined;
  // Runs at each Share tap, before anything is awaited.
  onShareTap?: (() => void) | undefined;
  // Awaited between the export and the hand-off; its URL replaces the app address in the shared text.
  shareUrl?: ((image: PreparedImage) => Promise<CardShareLink>) | undefined;
  // Replaces the button's label while the caller works.
  busyLabel?: string | null | undefined;
  events: CardSheetEvents;
  showToast?: ((msg: string, type?: string) => void) | undefined;
  onClose: () => void;
};

const PREVIEW_W = 190;
const PREVIEW_H = (PREVIEW_W * CARD_H) / CARD_W;
// The export is prepared once the preview has settled, so Share only hands it off (docs/share-card.md, "Speed").
const PREP_DELAY_MS = 300;

const now = () => performance.now();

export function CardToggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-fg">{label}</p>
        <p className="text-xs text-fg-muted">{hint}</p>
      </div>
      {/* oxlint-disable-next-line local/no-raw-button -- share builder switch, announced as a pressed button */}
      <button type="button" aria-pressed={on} aria-label={label} onClick={() => onChange(!on)}
        className={"shrink-0 w-12 h-7 rounded-full p-0.5 flex transition-colors " + (on ? "bg-accent justify-end" : "bg-raised-hover justify-start")}>
        <span className="w-6 h-6 rounded-full bg-white block" />
      </button>
    </div>
  );
}

// The share builder's shell: sheet, preview, prepared export, hand-off. What a card draws is the caller's.
// docs/share-card.md ("The builder").
export function CardSheet({ draw, prepKey, fileName, imageType, linkTag, summary, title, chips, note, toggles, overlay, above, onShareTap, shareUrl, busyLabel, events, showToast, onClose }: CardSheetProps) {
  const { t } = useTranslation();
  const [fontsReady, setFontsReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const handedOff = useRef(false);
  // Closed while a hand-off was in flight: `share()` writes `closed` only if it then doesn't hand off.
  const inFlight = useRef(false);
  const closedOn = useRef<(() => void) | null>(null);
  const closed = useRef(false);
  const counted = useRef(false);
  const eventsRef = useRef(events);
  useEffect(() => { eventsRef.current = events; });
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    eventsRef.current.opened();
  }, []);
  const close = () => {
    if (!closed.current) {
      closed.current = true;
      // The event as of this render, so a late hand-off failure counts the style chosen now.
      if (inFlight.current) closedOn.current = events.closed;
      else if (!handedOff.current) events.closed();
    }
    onClose();
  };
  useDismissable(true, close);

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
    draw(ctx, (PREVIEW_W * dpr) / CARD_W);
  });

  const drawRef = useRef(draw);
  useEffect(() => { drawRef.current = draw; });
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
      const snapshot = drawRef.current;
      const entry: Prep = { key: prepKey, image: Promise.resolve(null as unknown as PreparedImage), timings };
      entry.image = enqueue(async () => {
        // Replaced while it waited: drawing it would only hold up the current one.
        if (prepRef.current !== entry) throw new Error("superseded");
        const t0 = now();
        const blob = await renderCardExport(snapshot, imageType);
        timings.prepMs = Math.round(now() - t0);
        return prepareImage(blob, fileName, timings);
      });
      prepRef.current = entry;
    }, PREP_DELAY_MS);
    return () => clearTimeout(id);
  }, [prepKey, fontsReady, fileName, imageType]);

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
      const blob = await renderCardExport(draw, imageType);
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
    onShareTap?.();
    inFlight.current = true;
    const tap = now();
    try {
      const { image, timings } = await obtainImage();
      const link = shareUrl ? await shareUrl(image) : null;
      if (link?.hold) return;
      timings.waitMs = Math.round(now() - tap);
      const result = await shareImage(image, t("shareCard.shareText", { url: link?.url ?? shareLink(linkTag) }), timings);
      if (result === "shared" || result === "saved") {
        events.handedOff(result, !handedOff.current, timings);
        handedOff.current = true;
      }
      // The prepared file may be what failed (the OS can clear the cache): the next tap starts afresh.
      if (result === "failed") prepRef.current = null;
      if (result === "failed") showToast?.(t("shareCard.failed"), "err");
      else if (result === "saved") showToast?.(t("shareCard.saved"));
    } catch {
      showToast?.(t("shareCard.failed"), "err");
    } finally {
      inFlight.current = false;
      if (closedOn.current && !handedOff.current) closedOn.current();
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="share-card-title"
      onClick={e => e.stopPropagation()}
      className="fixed inset-0 z-[2050] bg-page flex flex-col animate-slide-up"
      style={{ paddingTop: "calc(1rem + var(--safe-top))", paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
      <div className="flex-1 overflow-y-auto px-4 max-w-md w-full mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="share-card-title" className="text-xl font-extrabold text-fg">{title ?? t("shareCard.title")}</h2>
          {/* oxlint-disable-next-line local/no-raw-button -- share builder's own 44px round close */}
          <button type="button" onClick={close} aria-label={t("common.close")}
            className="w-11 h-11 rounded-full bg-surface text-fg-muted hover:text-fg flex items-center justify-center">
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="relative mx-auto" style={{ width: PREVIEW_W, height: PREVIEW_H }}>
          <canvas ref={canvasRef} role="img" aria-label={t("shareCard.preview", { summary })}
            className="block rounded-2xl shadow-2xl bg-backdrop"
            style={{ width: PREVIEW_W, height: PREVIEW_H }} />
          {overlay}
        </div>
        {note}
        {chips}
        {toggles}
      </div>
      <div className="px-4 pt-3 max-w-md w-full mx-auto">
        {/* oxlint-disable-next-line react/refs -- `close` reads its refs on a tap, never in render */}
        {above?.(close)}
        {/* oxlint-disable-next-line local/no-raw-button -- share builder's one large call to action */}
        <button type="button" onClick={() => void share()} disabled={busy || !fontsReady}
          className="w-full min-h-[52px] rounded-2xl bg-accent hover:bg-accent-strong disabled:opacity-60 text-on-accent font-extrabold">
          {busyLabel ?? (busy || !fontsReady ? t("shareCard.preparing") : t(opensShareSheet() ? "shareCard.share" : "shareCard.download"))}
        </button>
      </div>
    </div>
  );
}

export default CardSheet;
