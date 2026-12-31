import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { markWidgetInviteSeen, requestWidgetPin } from "../widget/homeWidget";
import type { WidgetEntry } from "../utils/homeWidgetTypes";
import { Button } from "./ui/Button";
import { Sheet } from "./ui/Sheet";
import { WidgetBackdrop, WidgetPreview } from "./WidgetPreview";
import { track } from "../telemetry";

type WidgetAnnounceSheetProps = {
  onClose: () => void;
  // When the launcher can't pin.
  onManual: () => void;
  onDismiss: () => void;
};

// The widget's one-time announcement to a runner who had the app before it existed (docs/home-widget.md).
export function WidgetAnnounceSheet({ onClose, onManual, onDismiss }: WidgetAnnounceSheetProps) {
  const { t } = useTranslation();
  // Shares the invitation's per-device marker: one ask, whichever shape it took.
  useEffect(() => { track("hint_shown", { hint: "home_widget_announce" }); markWidgetInviteSeen(); }, []);
  // A fixed sample, not the runner's day: it has to look its best whatever today holds.
  const entry: WidgetEntry = {
    state: "run", tint: "easy", label: t("widget.labels.today"), title: "5 km", kind: t("widget.kinds.EASY"),
    phrase: (t("widget.phrases.EASY", { returnObjects: true }) as string[])[1] ?? "", cta: t("widget.cta.start"), ctaTarget: "start", target: "home",
  };
  const resolve = (how: "acted" | "dismissed") => { track("hint_resolved", { hint: "home_widget_announce", how }); onClose(); };
  const dismiss = () => { resolve("dismissed"); onDismiss(); };
  return (
    <Sheet onClose={dismiss} label={t("dashboard.widgetAnnounce.title")} spacing="roomy" width="lg">
      <WidgetBackdrop entry={entry}><WidgetPreview entry={entry} size="medium"/></WidgetBackdrop>
      <div className="space-y-1">
        <p className="text-xs font-semibold text-accent-fg">{t("dashboard.widgetAnnounce.eyebrow")}</p>
        <h3 className="text-xl font-extrabold text-fg leading-tight">{t("dashboard.widgetAnnounce.title")}</h3>
        <p className="text-sm text-fg-muted">{t("dashboard.widgetAnnounce.body")}</p>
      </div>
      <div className="space-y-2">
        <Button fullWidth onClick={() => { resolve("acted"); void requestWidgetPin("medium").then(ok => { if (!ok) onManual(); }); }}>{t("dashboard.widgetInvite.cta")}</Button>
        <Button fullWidth variant="ghost" onClick={dismiss}>{t("dashboard.widgetInvite.dismiss")}</Button>
      </div>
    </Sheet>
  );
}
