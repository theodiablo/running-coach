import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";

type AddRaceCardProps = {
  onClick: () => void;
  subtitle: string;
  children?: ReactNode;
};

// Shared "Don't see your race?" affordance: a divider + the orange dashed "Add it to the
// catalogue" card. Used by onboarding (the contributed race becomes the target) and Races →
// Browse. `children` slots in what follows (onboarding: manual entry; Browse: disclaimer).
export function AddRaceCard({ onClick, subtitle, children }: AddRaceCardProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-surface"/>
        <span className="text-xs text-fg-faint">{t("races.addCard.dontSee")}</span>
        <div className="h-px flex-1 bg-surface"/>
      </div>
      {/* oxlint-disable-next-line local/no-raw-button -- dashed call-to-action row, no row primitive has a dashed outline */}
      <button onClick={onClick}
        className="w-full flex items-center gap-3 text-left rounded-xl border border-dashed border-accent-fg/50 bg-accent/10 hover:bg-accent/15 hover:border-accent-fg px-4 py-3 transition-colors">
        <div className="w-8 h-8 rounded-full bg-accent/20 flex items-center justify-center shrink-0">
          <Plus size={16} className="text-accent-fg-soft"/>
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-accent-fg-pale">{t("races.addCard.addIt")}</p>
          <p className="text-xs text-fg-muted">{subtitle}</p>
        </div>
      </button>
      {children}
    </div>
  );
}
