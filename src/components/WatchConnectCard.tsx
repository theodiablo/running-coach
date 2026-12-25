import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Watch } from "lucide-react";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";
import { useCloudProviders } from "../hooks/useConnections";
import { recommendedPath } from "../utils/runsWith";
import { PLATFORM, pathSentence } from "./runsWithCopy";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";
import { track } from "../telemetry";
import type { WatchBrand } from "../types";

type WatchConnectCardProps = { brand: WatchBrand; onSeen: () => void; onOpen: () => void; onDismiss: () => void };

// Home's one-time pointer for a runner who said "a watch" and has connected nothing.
export function WatchConnectCard({ brand, onSeen, onOpen, onDismiss }: WatchConnectCardProps) {
  const { t } = useTranslation();
  const providers = useCloudProviders();
  const [gone, setGone] = useState(false);
  const ref = useSeenOnScreen<HTMLDivElement>(!gone, () => { track("hint_shown", { hint: "watch_connect" }); onSeen(); });
  const path = recommendedPath("watch", brand, PLATFORM, new Set(providers.map(p => p.id)));
  if (gone || !path) return null;
  return (
    <PromptCard ref={ref} tone="info" icon={<Watch size={17}/>} title={t("runsWith.watchConnect.title")} body={pathSentence(path, brand, t, false)}
      actions={<>
        <Button size="sm" onClick={() => { track("hint_resolved", { hint: "watch_connect", how: "acted" }); onSeen(); onOpen(); }}>{t("runsWith.watchConnect.cta")}</Button>
        <Button variant="ghost" size="sm" onClick={() => { track("hint_resolved", { hint: "watch_connect", how: "dismissed" }); onSeen(); setGone(true); onDismiss(); }}>{t("runsWith.watchConnect.dismiss")}</Button>
      </>}/>
  );
}
