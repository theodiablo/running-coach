import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DEFAULT_TOGGLES, cardView, useCardInput } from "../share/cardView";
import type { CardSource } from "../share/cardView";
import { CARD_H, CARD_W, drawCard } from "../share/drawCard";
import type { TFn } from "../share/drawCard";
import { loadCardFonts } from "../share/fonts";

export type SharePreviewProps = CardSource & { width: number; onOpen: () => void };

// The run's card as the builder would first show it; tapping it opens the builder.
export function ShareCardPreview({ width, onOpen, ...source }: SharePreviewProps) {
  const height = (width * CARD_H) / CARD_W;
  const { t } = useTranslation();
  const tf: TFn = (key, vars) => t(key, vars ?? {});
  const { input, masked, indoor, preselected } = useCardInput(source);
  const view = cardView(input, preselected, masked, indoor, DEFAULT_TOGGLES, tf);
  const [fontsReady, setFontsReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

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
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    // A card that can't be drawn stays blank: the finish screen must not go down with it.
    try { drawCard(ctx, view, (width * dpr) / CARD_W); } catch (e) { console.warn("share preview failed", e); }
  });

  return (
    // A pointer shortcut only: "Share this run" below is the control assistive tech meets.
    <button type="button" tabIndex={-1} aria-hidden onClick={e => { e.stopPropagation(); onOpen(); }}
      className="mx-auto block rounded-xl shadow-2xl animate-scale-in">
      <canvas ref={canvasRef} className="block rounded-xl bg-slate-950 border border-line"
        style={{ width, height }} />
    </button>
  );
}

export default ShareCardPreview;
