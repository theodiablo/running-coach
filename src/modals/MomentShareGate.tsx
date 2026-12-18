import { Suspense, lazy } from "react";
import { useTranslation } from "react-i18next";
import { ChunkLoadBoundary } from "../components/ChunkLoadBoundary";
import { useDismissable } from "../hooks/useDismissable";
import type { MomentShareProps } from "./MomentShareSheet";

// Same chunk rules as ShareCardGate: fetched on first open, and a failed load is retried by the next one.
const load = () => lazy(() => import("./MomentShareSheet"));
let MomentShareSheet = load();

function Loading({ onClose }: { onClose: () => void }) {
  useDismissable(true, onClose);
  return <div className="fixed inset-0 z-[2050] bg-page" />;
}

export function MomentShareGate(props: MomentShareProps) {
  const { t } = useTranslation();
  return (
    <ChunkLoadBoundary fallback={null} onError={() => { MomentShareSheet = load(); props.showToast?.(t("shareCard.loadError"), "err"); props.onClose(); }}>
      <Suspense fallback={<Loading onClose={props.onClose} />}>
        <MomentShareSheet {...props} />
      </Suspense>
    </ChunkLoadBoundary>
  );
}
