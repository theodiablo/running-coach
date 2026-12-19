import { useEffect, useMemo, useState } from "react";
import { reportScreen } from "../telemetry/screens";
import { useTranslation } from "react-i18next";
import { Share2 } from "lucide-react";
import { HistoryView } from "./HistoryView";
import { StatsView } from "./StatsView";
import { Badge } from "../components/Badge";
import { Button } from "../components/ui/Button";
import { canShareImage } from "../share/shareImage";
import type { MomentEntry, ShareMoment } from "../share/moments";
import { computeBadges } from "../utils/badges";
import type { Plan, RacesState, Run, SettingsState, RunPatch, RunHighlight } from "../types";
import type { StretchLogEntry } from "../utils/stretchSuggest";

// "Progress" merges the former History + Stats tabs and adds Badges, under a
// segmented toggle. Each sub-view is the existing component, unchanged.
const TABS = [["log", "progress.tabs.log"], ["stats", "progress.tabs.stats"], ["badges", "progress.tabs.badges"]];
type ProgressSub = "log" | "stats" | "badges";
type ProgressViewProps = {
  runs: Run[];
  races: RacesState | null;
  plan?: Plan | null;
  settings: SettingsState;
  initialSub?: ProgressSub;
  isPremium?: boolean;
  stretchLog?: StretchLogEntry[];
  navKey?: number;
  deleteRun: (id: string) => void;
  updateRun: (id: string, patch: RunPatch) => void;
  goTab?: (tab: string) => void;
  openShareMoment?: (moment: ShareMoment, entry: MomentEntry) => void;
  openYearStory?: (year: number) => void;
  openRunDetail?: (run: Run) => void;
  highlight?: RunHighlight | null;
};

export function ProgressView(props: ProgressViewProps) {
  const { t, i18n } = useTranslation();
  const { runs, races, initialSub, navKey } = props;
  const [sub, setSub] = useState<ProgressSub>(initialSub || "log");
  // Re-apply the requested sub-tab whenever we're navigated here (navKey bumps),
  // even if it's the same target as last time. Render-time sync, not an effect.
  const [prevKey, setPrevKey] = useState(navKey);
  if (navKey !== prevKey) { setPrevKey(navKey); setSub(initialSub || "log"); }
  useEffect(() => { reportScreen(`progress_${sub}`); }, [sub]);
  const stretch = props.stretchLog ?? null;
  // Language is a dependency: computeBadges resolves its labels through t().
  // eslint-disable-next-line react-hooks/exhaustive-deps -- computeBadges resolves labels via t()
  const badges = useMemo(() => computeBadges(runs, races?.participations || [], stretch), [runs, races, stretch, i18n.language]);
  const unlocked = badges.filter(b => b.unlocked).length;
  const share = props.openShareMoment && canShareImage() ? props.openShareMoment : null;

  return (
    <div>
      <div className="max-w-lg mx-auto px-4 pt-4">
        <div className="flex bg-surface rounded-xl p-1 gap-1">
          {TABS.map(([id, label]) => (
            <button key={id} onClick={() => setSub(id as ProgressSub)}
              className={"flex-1 py-1.5 rounded-lg text-sm font-semibold transition-colors " +
                (sub === id ? "bg-accent text-fg" : "text-fg-muted hover:text-fg-soft")}>
              {t(label)}
            </button>
          ))}
        </div>
      </div>

      {sub === "log" && <HistoryView {...props}/>}
      {sub === "stats" && <StatsView {...props}/>}
      {sub === "badges" && (
        <div className="max-w-lg mx-auto p-4">
          <div className="mt-2 mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">{t("progress.badges.title")}</h2>
              <p className="text-fg-muted text-xs mt-0.5">{t("progress.badges.earned", { unlocked, total: badges.length })}</p>
            </div>
            {share && unlocked > 0 && (
              <Button variant="secondary" size="sm" className="shrink-0"
                onClick={() => share({ kind: "badges", badges }, "progress")}>
                <Share2 size={14}/>{t("shareCard.badges.open")}
              </Button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            {badges.map(b => <Badge key={b.id} badge={b}
              onClick={share && b.unlocked ? () => share({ kind: "badge", badge: b, unlocked, total: badges.length }, "progress") : undefined}/>)}
          </div>
          <p className="text-fg-faint text-xs text-center mt-5">
            {t("progress.badges.hint")}
          </p>
        </div>
      )}
    </div>
  );
}
