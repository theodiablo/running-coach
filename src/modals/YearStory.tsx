import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { useDismissable } from "../hooks/useDismissable";
import { CARD_H, CARD_W } from "../share/cardChrome";
import { shareRenderedCard } from "../share/exportCard";
import { loadCardFonts } from "../share/fonts";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import { canShareImage, opensShareSheet, shareLink } from "../share/shareImage";
import { yearPageDraw, yearPageSummary } from "../share/yearCards";
import type { Participation, Run } from "../types";
import type { StretchLogEntry } from "../utils/stretchSuggest";
import { regionTag } from "../utils/journeys";
import { yearReview } from "../utils/yearReview";

export type YearStoryProps = {
  runs: Run[];
  participations: Participation[];
  stretch: StretchLogEntry[] | null;
  year: number;
  // YYYY-MM-DD: the story reads no clock.
  today: string;
  showToast?: ((msg: string, type?: string) => void) | undefined;
  onClose: () => void;
};

const FALLBACK_W = 270;

// The year as a story: one page at a time, tap or arrow keys to move, no timer. Each page is the same canvas
// drawing the export uses, so what is on screen is what is shared. docs/share-card.md.
export function YearStory({ runs, participations, stretch, year, today, showToast, onClose }: YearStoryProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const review = useMemo(
    () => yearReview({ runs, participations, stretch, year, today, tag: regionTag(lang, typeof navigator === "undefined" ? "" : navigator.language) }),
    [runs, participations, stretch, year, today, lang],
  );
  const [index, setIndex] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [width, setWidth] = useState(FALLBACK_W);
  const stage = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const empty = !review;
  useEffect(() => { if (empty) onClose(); }, [empty, onClose]);

  // The share counter's semantics, as the builder's: one `closed` for a visit that never handed anything off.
  const handedOff = useRef(false);
  const inFlight = useRef(false);
  const closedLate = useRef(false);
  const closed = useRef(false);
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current || empty) return;
    counted.current = true;
    shareOpened("story", "year");
  }, [empty]);
  const close = () => {
    if (!closed.current) {
      closed.current = true;
      if (inFlight.current) closedLate.current = true;
      else if (!handedOff.current && counted.current) shareClosed("story", "year", "year");
    }
    onClose();
  };
  useDismissable(true, close);

  useEffect(() => {
    let alive = true;
    void loadCardFonts().then(() => { if (alive) setFontsReady(true); });
    return () => { alive = false; };
  }, []);

  // The largest 9:16 page that fits between the progress bar and the button.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => {
      const { width: w, height: h } = el.getBoundingClientRect();
      if (w > 0 && h > 0) setWidth(Math.floor(Math.min(w, (h * CARD_W) / CARD_H)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const pages = review?.pages ?? [];
  const last = pages.length - 1;
  // A page set that shrinks while the story is open must not leave the position past the end.
  const at = Math.min(index, Math.max(last, 0));
  const page = pages[at];
  const go = (to: number) => setIndex(i => Math.max(0, Math.min(last, Math.min(i, Math.max(last, 0)) + to)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const ctxArg = { t: (key: string, vars?: Record<string, string | number>) => t(key, vars ?? {}), lang, year };
  const height = Math.round((width * CARD_H) / CARD_W);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !fontsReady || !page) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    yearPageDraw(page, ctxArg)(ctx, (width * dpr) / CARD_W);
  });

  if (!review || !page) return null;

  const share = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const { result, timings } = await shareRenderedCard(
        yearPageDraw(page, ctxArg), `year-${year}-${page.kind}.png`, t("shareCard.shareText", { url: shareLink("year") }),
      );
      if (result === "shared" || result === "saved") {
        shareHandedOff(result, "story", "year", "year", !handedOff.current, timings);
        handedOff.current = true;
      }
      if (result === "failed") showToast?.(t("shareCard.failed"), "err");
      else if (result === "saved") showToast?.(t("shareCard.saved"));
    } catch {
      showToast?.(t("shareCard.failed"), "err");
    } finally {
      inFlight.current = false;
      if (closedLate.current && !handedOff.current) shareClosed("story", "year", "year");
      setBusy(false);
    }
  };

  const title = t("shareCard.year.title", { year });
  const position = t("shareCard.year.story.page", { n: at + 1, total: pages.length });
  return (
    <div role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}
      className="fixed inset-0 z-[2050] bg-backdrop flex flex-col animate-overlay-fade"
      style={{ paddingTop: "calc(0.75rem + var(--safe-top))", paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
      <div className="flex items-center gap-3 px-4 max-w-md w-full mx-auto">
        <div role="progressbar" aria-label={t("shareCard.year.story.pages")} aria-valuemin={1} aria-valuemax={pages.length}
          aria-valuenow={at + 1} aria-valuetext={position} className="flex-1 flex gap-1">
          {pages.map((p, i) => (
            <span key={p.kind} className={"h-1 flex-1 rounded-full transition-colors " + (i <= at ? "bg-accent" : "bg-white/20")} />
          ))}
        </div>
        {/* oxlint-disable-next-line local/no-raw-button -- story viewer's own 44px round close */}
        <button type="button" onClick={close} aria-label={t("shareCard.year.story.close")}
          className="w-11 h-11 -mr-2 rounded-full text-fg-muted hover:text-fg flex items-center justify-center">
          <X size={20} aria-hidden />
        </button>
      </div>

      <div ref={stage} className="relative flex-1 min-h-0 w-full max-w-md mx-auto my-2 flex items-center justify-center">
        <div key={at} className="animate-scale-in" style={{ width, height }}>
          <canvas ref={canvasRef} aria-hidden="true" className="block rounded-2xl shadow-2xl bg-backdrop" style={{ width, height }} />
        </div>
        {/* oxlint-disable-next-line local/no-raw-button -- invisible half-screen tap zone of the story */}
        <button type="button" aria-label={t("shareCard.year.story.previous")} disabled={at === 0} onClick={() => go(-1)}
          className="absolute inset-y-0 left-0 w-1/2 focus-visible:outline-2 focus-visible:outline-accent-fg" />
        {/* oxlint-disable-next-line local/no-raw-button -- invisible half-screen tap zone of the story */}
        <button type="button" aria-label={t("shareCard.year.story.next")} disabled={at === last} onClick={() => go(1)}
          className="absolute inset-y-0 right-0 w-1/2 focus-visible:outline-2 focus-visible:outline-accent-fg" />
      </div>
      <p aria-live="polite" className="sr-only">{`${position}. ${yearPageSummary(page, ctxArg)}`}</p>

      {canShareImage() && (
        <div className="px-4 max-w-md w-full mx-auto">
          {/* oxlint-disable-next-line local/no-raw-button -- share surfaces' one large call to action */}
          <button type="button" onClick={() => void share()} disabled={busy || !fontsReady}
            className="w-full min-h-[52px] rounded-2xl bg-accent hover:bg-accent-strong disabled:opacity-60 text-on-accent font-extrabold">
            {busy || !fontsReady ? t("shareCard.year.story.preparing") : t(opensShareSheet() ? "shareCard.year.story.share" : "shareCard.year.story.download")}
          </button>
        </div>
      )}
    </div>
  );
}

export default YearStory;
