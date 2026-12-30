import { useTranslation } from "react-i18next";
import { Card } from "../../components/ui/Card";
import { User, Cable, HeartPulse, CircleHelp, Sparkles, LayoutGrid } from "lucide-react";
import { RowButton } from "../../components/ui/RowButton";
import type { SettingsPage } from "../../types";
import { widgetSupported } from "../../widget/homeWidget";
import { hubKey } from "./hubKey";

// The settings root: a menu, nothing else. Every actual control lives on one of
// the sub-pages, so this screen stays scannable as integrations pile up.
const ROWS: { page: SettingsPage; Icon: typeof User }[] = [
  { page: "account", Icon: User },
  { page: "integrations", Icon: Cable },
  { page: "training", Icon: HeartPulse },
  { page: "premium", Icon: Sparkles },
  { page: "widget", Icon: LayoutGrid },
  { page: "help", Icon: CircleHelp },
];

// Premium is the one door of the no-nag contract: its row exists only for premium runners or once the tier is unveiled.
export function SettingsHub({ onOpen, showPremium = false }: { onOpen: (page: SettingsPage) => void; showPremium?: boolean }) {
  const { t } = useTranslation();
  return (
    <Card padding="none" className="divide-y divide-line/60 overflow-hidden">
      {ROWS.filter(r => (r.page !== "premium" || showPremium) && (r.page !== "widget" || widgetSupported)).map(({ page, Icon }) => (
        <RowButton key={page} onClick={() => onOpen(page)}
          icon={<Icon size={18} className="text-accent-fg"/>}
          title={t(`settings.hub.${hubKey(page)}.title`)} description={t(`settings.hub.${hubKey(page)}.desc`)}/>
      ))}
    </Card>
  );
}
