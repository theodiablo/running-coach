import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "../../components/ui/Card";
import { Calendar, ChevronDown, HeartPulse, PersonStanding, TrendingUp } from "lucide-react";
import { PlanInfoBody } from "../../components/PlanInfo";
import { PredictionsInfoBody } from "../../components/PredictionsInfo";
import { HrZonesInfoBody } from "../../components/HrZonesInfo";
import { StretchInfoBody } from "../../components/StretchInfo";
import { track } from "../../telemetry";
import type { ExplainerTopic } from "../../components/InfoButton";
import type { SettingsState } from "../../types";

type Topic = { id: ExplainerTopic; Icon: typeof Calendar; title: string; body: ReactNode };

// Help & FAQ: the app's explainers gathered in one place. Each topic is the
// same body its in-context "info" link opens, so the two never drift.
export function HelpPage({ settings }: { settings?: SettingsState }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const topics: Topic[] = [
    { id: "plan", Icon: Calendar, title: t("settings.help.plan"), body: <PlanInfoBody/> },
    { id: "predictions", Icon: TrendingUp, title: t("settings.help.predictions"), body: <PredictionsInfoBody/> },
    { id: "hrZones", Icon: HeartPulse, title: t("settings.help.hrZones"), body: <HrZonesInfoBody settings={settings}/> },
    { id: "stretching", Icon: PersonStanding, title: t("settings.help.stretching"), body: <StretchInfoBody/> },
  ];
  return (
    <>
      <p className="text-sm text-fg-muted">{t("settings.help.intro")}</p>
      <div className="space-y-2.5">
        {topics.map(({ id, Icon, title, body }) => {
          const expanded = open === id;
          return (
            <Card key={id} padding="none" className="overflow-hidden">
              {/* oxlint-disable-next-line local/no-raw-button -- accordion header that is the whole Card */}
              <button type="button" onClick={() => { setOpen(expanded ? null : id); if (!expanded) track("explainer_opened", { topic: id, from: "help" }); }} aria-expanded={expanded}
                className="w-full flex items-center gap-3 p-4 text-left hover:bg-raised/40 transition-colors">
                <Icon size={18} className="text-accent-fg shrink-0"/>
                <span className="flex-1 flex items-center gap-2 text-sm font-semibold text-fg-soft">{title}</span>
                <ChevronDown size={16} className={"text-fg-faint shrink-0 transition-transform " + (expanded ? "rotate-180" : "")}/>
              </button>
              {expanded && <div className="px-4 pb-4 space-y-4 text-sm text-fg-subtle leading-relaxed">{body}</div>}
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-fg-faint">{t("settings.help.more")}</p>
    </>
  );
}
