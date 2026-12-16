import { Suspense, lazy } from "react";
import { useTranslation } from "react-i18next";
import { ChunkLoadBoundary } from "../components/ChunkLoadBoundary";
import { useDismissable } from "../hooks/useDismissable";
import type { ShareCardProps } from "./ShareCardSheet";
import type { SharePreviewProps } from "./ShareCardPreview";

// The builder, its canvas code and its fonts live in their own chunk, fetched on first open.
const load = () => lazy(() => import("./ShareCardSheet"));
// React caches a rejected lazy import; a failed load swaps in a fresh one so the next open retries.
let ShareCardSheet = load();

function Loading({ onClose }: { onClose: () => void }) {
  useDismissable(true, onClose);
  return <div className="fixed inset-0 z-[2050] bg-slate-900" />;
}

export function ShareCardGate(props: ShareCardProps) {
  const { t } = useTranslation();
  return (
    <ChunkLoadBoundary fallback={null} onError={() => { ShareCardSheet = load(); props.showToast?.(t("shareCard.loadError"), "err"); props.onClose(); }}>
      <Suspense fallback={<Loading onClose={props.onClose} />}>
        <ShareCardSheet {...props} />
      </Suspense>
    </ChunkLoadBoundary>
  );
}

const loadPreview = () => lazy(() => import("./ShareCardPreview"));
let ShareCardPreview = loadPreview();

// The card on the finish screen. A chunk that won't load leaves the Share button to say so.
export function ShareCardPreviewGate(props: SharePreviewProps) {
  return (
    <ChunkLoadBoundary fallback={null} onError={() => { ShareCardPreview = loadPreview(); }}>
      <Suspense fallback={<div className="mx-auto rounded-xl bg-slate-900 border border-slate-800" style={{ width: props.width, aspectRatio: "9 / 16" }} />}>
        <ShareCardPreview {...props} />
      </Suspense>
    </ChunkLoadBoundary>
  );
}
