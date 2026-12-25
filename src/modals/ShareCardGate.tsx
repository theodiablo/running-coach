import { Component, Suspense, lazy } from "react";
import type { ReactNode } from "react";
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
  return <div className="fixed inset-0 z-[2050] bg-page" />;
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

// The preview is decoration on the finish screen: whatever fails in it (the chunk, the card's
// data, the drawing), it goes blank and the screen stays up. The Share button still opens the builder.
class PreviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(error: unknown) {
    ShareCardPreview = loadPreview();
    console.warn("share preview failed", error);
  }
  override render() { return this.state.failed ? null : this.props.children; }
}

export function ShareCardPreviewGate(props: SharePreviewProps) {
  return (
    <PreviewBoundary>
      <Suspense fallback={<div className="mx-auto rounded-xl bg-page border border-line-subtle" style={{ width: props.width, aspectRatio: "9 / 16" }} />}>
        <ShareCardPreview {...props} />
      </Suspense>
    </PreviewBoundary>
  );
}
