// The public /c/:token page: one shared run card, drawn by the same drawCard the builder uses from the
// parameters `c` serves, re-validated here. A standalone leaf like src/join/PublicInvite.tsx: this chunk
// imports no src/supabase.ts, no auth, no store, nothing stored on the visitor's device, no analytics. The token
// IS the capability; main.tsx branches here BEFORE <App/> mounts. Detail: docs/share-link.md, "Level B".

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleOff, Flag, Loader } from "lucide-react";
import i18n, { loadLocaleBundle } from "../i18n";
import { BrandLogo } from "../components/BrandLogo";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { cardSummary } from "../share/cardSummary";
import { CARD_H, CARD_W, drawCard } from "../share/drawCard";
import type { CardView, TFn } from "../share/drawCard";
import { loadCardFonts } from "../share/fonts";
import { fromPublicCard } from "../share/publicCard";
import type { PublicCard as PublicCardData } from "../share/publicCard";
import { StoreButtons } from "../watch/AppPromo";
import { useUnlistedPage } from "../watch/unlisted";
import { visitorPlatform } from "../watch/storeLinks";
import { cardGetLink, fetchCard, reportCard } from "./fetchCard";
import type { CardResult } from "./fetchCard";

const SHOWN_W = 320;

// Only the first read asks to be counted as an open (the weekly counter).
function useCard(token: string) {
  const [result, setResult] = useState<CardResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void fetchCard(token, { open: attempt === 0 }).then(r => { if (live) setResult(r); });
    return () => { live = false; };
  }, [token, attempt]);
  const retry = () => { setResult(null); setAttempt(n => n + 1); };
  return { result, retry };
}

export default function PublicCard({ token }: { token: string }) {
  const { t } = useTranslation();
  const { result, retry } = useCard(token);
  const platform = useMemo(() => visitorPlatform(navigator.userAgent, navigator.maxTouchPoints), []);
  useUnlistedPage(t("cardPage.docTitle"));

  return (
    <div className="fixed inset-0 bg-page text-fg-strong flex flex-col">
      <header className="flex items-center gap-2 px-4 border-b border-line-subtle text-accent"
        style={{ height: "calc(52px + var(--safe-top))", paddingTop: "var(--safe-top)" }}>
        <BrandLogo size={16} />
        <span translate="no" className="text-base font-bold text-fg-strong truncate">Running Coach</span>
      </header>
      <main className="flex-1 overflow-y-auto" style={{ paddingBottom: "var(--safe-bottom)" }}>
        <div className="max-w-md mx-auto px-4 py-6 md:py-10 flex flex-col items-center gap-5">
          {!result ? (
            <div className="grid place-items-center py-24" role="status" aria-label={t("cardPage.loading")}>
              <Loader className="text-accent-fg animate-spin" size={28} />
            </div>
          ) : result.kind === "card" ? (
            <Shown token={token} card={result.card} platform={platform} />
          ) : result.kind === "gone" ? (
            <Message title={t("cardPage.goneTitle")} body={t("cardPage.goneBody")}>
              <Actions platform={platform} />
            </Message>
          ) : (
            <Message title={t("cardPage.errorTitle")} body={t("cardPage.errorHint")}>
              <Button fullWidth variant="secondary" onClick={retry}>{t("cardPage.retry")}</Button>
            </Message>
          )}
        </div>
      </main>
    </div>
  );
}

function Message({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <Card variant="bordered" padding="lg" className="w-full flex flex-col items-center gap-3 text-center">
      <div className="grid place-items-center w-14 h-14 rounded-full bg-raised text-fg-muted"><CircleOff size={26} aria-hidden /></div>
      <h1 className="text-xl font-extrabold tracking-tight">{title}</h1>
      <p className="text-sm leading-relaxed text-fg-subtle">{body}</p>
      <div className="w-full mt-2">{children}</div>
    </Card>
  );
}

function Actions({ platform }: { platform: ReturnType<typeof visitorPlatform> }) {
  const { t } = useTranslation();
  return (
    <div className="w-full flex flex-col gap-2.5">
      <StoreButtons platform={platform} hrefFor={cardGetLink} />
      <a href={cardGetLink("web")} target="_blank" rel="noopener noreferrer"
        className="flex items-center justify-center min-h-10 text-sm text-fg-subtle hover:text-fg-soft underline underline-offset-2">
        {t("cardPage.openWeb")}
      </a>
    </div>
  );
}

// The card's words in the runner's language, whatever the visitor's: their bundle is loaded without switching ours.
function useCardView(card: PublicCardData): CardView | null {
  const [view, setView] = useState<CardView | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      await loadLocaleBundle(card.locale);
      const fixed = i18n.getFixedT(card.locale);
      const tf: TFn = (key, vars) => fixed(key, vars ?? {});
      const next = fromPublicCard(card, tf, card.locale);
      await loadCardFonts();
      if (live) setView(next);
    })();
    return () => { live = false; };
  }, [card]);
  return view;
}

function Shown({ token, card, platform }: { token: string; card: PublicCardData; platform: ReturnType<typeof visitorPlatform> }) {
  const { t } = useTranslation();
  const view = useCardView(card);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [report, setReport] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !view) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(SHOWN_W * dpr);
    canvas.height = Math.round((SHOWN_W * CARD_H / CARD_W) * dpr);
    drawCard(ctx, view, (SHOWN_W * dpr) / CARD_W);
  }, [view]);

  const alt = view ? view.t("shareCard.preview", { summary: cardSummary(view, view.t) }) : "";
  const send = async () => {
    setReport("sending");
    setReport((await reportCard(token)) ? "sent" : "failed");
  };

  return (
    <>
      <div className="w-full flex justify-center" style={{ minHeight: (SHOWN_W * CARD_H) / CARD_W }}>
        {view ? (
          <canvas ref={canvasRef} role="img" aria-label={alt}
            className="block rounded-2xl shadow-2xl bg-slate-950"
            style={{ width: "100%", maxWidth: SHOWN_W, aspectRatio: `${CARD_W} / ${CARD_H}` }} />
        ) : (
          <div className="grid place-items-center" role="status" aria-label={t("cardPage.loading")}>
            <Loader className="text-accent-fg animate-spin" size={28} />
          </div>
        )}
      </div>
      <p className="text-sm font-semibold text-fg-soft">{t("cardPage.madeWith")}</p>
      <Actions platform={platform} />
      {report === "sent" ? (
        <p role="status" className="text-xs text-fg-muted">{t("cardPage.reported")}</p>
      ) : (
        <>
          <Button variant="ghost" size="sm" disabled={report === "sending"} onClick={() => void send()}>
            <Flag size={13} aria-hidden />{t("cardPage.report")}
          </Button>
          {report === "failed" && <p role="status" className="text-xs text-warn-fg">{t("cardPage.reportFailed")}</p>}
        </>
      )}
    </>
  );
}
