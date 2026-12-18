import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Watch } from "lucide-react";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";
import { useCloudProviders } from "../hooks/useConnections";
import { recommendedPath } from "../utils/runsWith";
import { PLATFORM, pathSentence } from "./runsWithCopy";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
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
    <Card variant="bordered" className="space-y-3">
      <div ref={ref} className="flex items-start gap-3">
        <span className="w-9 h-9 shrink-0 rounded-full bg-info/15 text-info-fg grid place-items-center"><Watch size={17}/></span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-fg-strong">{t("runsWith.watchConnect.title")}</p>
          <p className="text-xs text-fg-muted leading-snug mt-0.5">{pathSentence(path, brand, t, false)}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => { track("hint_resolved", { hint: "watch_connect", how: "acted" }); onSeen(); onOpen(); }}>{t("runsWith.watchConnect.cta")}</Button>
        <Button variant="ghost" size="sm" onClick={() => { track("hint_resolved", { hint: "watch_connect", how: "dismissed" }); onSeen(); setGone(true); onDismiss(); }}>{t("runsWith.watchConnect.dismiss")}</Button>
      </div>
    </Card>
  );
}
