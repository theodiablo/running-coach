import { useTranslation } from "react-i18next";
import { User, Cable, HeartPulse, CircleHelp } from "lucide-react";
import { RowButton } from "../../components/ui/RowButton";
import type { SettingsPage } from "../../types";

// The settings root: a menu, nothing else. Every actual control lives on one of
// the sub-pages, so this screen stays scannable as integrations pile up.
const ROWS: { page: SettingsPage; Icon: typeof User }[] = [
  { page: "account", Icon: User },
  { page: "integrations", Icon: Cable },
  { page: "training", Icon: HeartPulse },
  { page: "help", Icon: CircleHelp },
];

export function SettingsHub({ onOpen }: { onOpen: (page: SettingsPage) => void }) {
  const { t } = useTranslation();
  return (
    <div className="bg-slate-800 rounded-2xl divide-y divide-slate-700/60 overflow-hidden">
      {ROWS.map(({ page, Icon }) => (
        <RowButton key={page} onClick={() => onOpen(page)}
          icon={<Icon size={18} className="text-orange-400"/>}
          title={t(`settings.hub.${page}.title`)} description={t(`settings.hub.${page}.desc`)}/>
      ))}
    </div>
  );
}
