import { useTranslation } from "react-i18next";
import { LayoutGrid } from "lucide-react";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";
import { markWidgetInviteSeen, requestWidgetPin } from "../widget/homeWidget";
import { Button } from "./ui/Button";
import { PromptCard } from "./ui/PromptCard";
import { track } from "../telemetry";
import { isIos } from "../native";

type WidgetInviteCardProps = {
  // Both answers take the card away; `onManual` when the launcher can't pin.
  onClose: () => void;
  onManual: () => void;
  onDismiss: () => void;
};

// Home's one-time invitation to the home-screen widget.
export function WidgetInviteCard({ onClose, onManual, onDismiss }: WidgetInviteCardProps) {
  const { t } = useTranslation();
  // The marker is per device, not a synced setting: a widget is per install.
  const ref = useSeenOnScreen<HTMLDivElement>(true, () => { track("hint_shown", { hint: "home_widget" }); markWidgetInviteSeen(); });
  const resolve = (how: "acted" | "dismissed") => { track("hint_resolved", { hint: "home_widget", how }); markWidgetInviteSeen(); onClose(); };
  return (
    <PromptCard ref={ref} tone="accent" icon={<LayoutGrid size={17}/>} title={t(isIos ? "dashboard.widgetInvite.titleIos" : "dashboard.widgetInvite.title")} body={t("dashboard.widgetInvite.body")}
      actions={<>
        <Button size="sm" onClick={() => { resolve("acted"); void requestWidgetPin("medium").then(ok => { if (!ok) onManual(); }); }}>{t(isIos ? "dashboard.widgetInvite.ctaIos" : "dashboard.widgetInvite.cta")}</Button>
        <Button variant="ghost" size="sm" onClick={() => { resolve("dismissed"); onDismiss(); }}>{t("dashboard.widgetInvite.dismiss")}</Button>
      </>}/>
  );
}
