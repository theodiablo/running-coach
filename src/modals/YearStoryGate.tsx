import { Suspense, lazy } from "react";
import { useTranslation } from "react-i18next";
import { ChunkLoadBoundary } from "../components/ChunkLoadBoundary";
import { useDismissable } from "../hooks/useDismissable";
import type { YearStoryProps } from "./YearStory";

// Same chunk rules as MomentShareGate: fetched on first open, and a failed load is retried by the next one.
const load = () => lazy(() => import("./YearStory"));
let YearStory = load();

function Loading({ onClose }: { onClose: () => void }) {
  useDismissable(true, onClose);
  return <div className="fixed inset-0 z-[2050] bg-page" />;
}

export function YearStoryGate(props: YearStoryProps) {
  const { t } = useTranslation();
  return (
    <ChunkLoadBoundary fallback={null} onError={() => { YearStory = load(); props.showToast?.(t("shareCard.loadError"), "err"); props.onClose(); }}>
      <Suspense fallback={<Loading onClose={props.onClose} />}>
        <YearStory {...props} />
      </Suspense>
    </ChunkLoadBoundary>
  );
}
