// The center FAB's chooser: asks how the run happened, and each answer leads somewhere single-purpose.
// File import is deliberately absent (account admin, not recording): it lives in Settings -> Integrations, with a
// quiet link from the manual form.

import { useTranslation } from "react-i18next";
import { Bike, MapPin, PenLine, PersonStanding } from "lucide-react";
import { useDismissable } from "../hooks/useDismissable";
import { track } from "../telemetry";

type RecordSheetProps = {
  onTrack: () => void;
  onIndoor: () => void;
  onManual: () => void;
  /** Stretching; absent hides the row. Not a run, so it sits below a divider. */
  onStretch?: (() => void) | undefined;
  onClose: () => void;
};

export function RecordSheet({ onTrack, onIndoor, onManual, onStretch, onClose }: RecordSheetProps) {
  const { t } = useTranslation();
  // Registered here, in the overlay's own component, so Android back / Escape
  // close it via the LIFO dismiss registry.
  useDismissable(true, onClose);

  const pick = (choice: "track" | "indoor" | "manual" | "stretch", run: () => void) => () => { track("record_sheet_picked", { choice }); onClose(); run(); };

  return (
    <div className="fixed inset-0 bg-scrim/70 z-[2000] flex items-end animate-overlay-fade" onClick={onClose}>
      <div
        className="w-full max-h-full overflow-y-auto bg-surface border-t border-line rounded-t-2xl p-4 space-y-2.5 animate-slide-up"
        style={{ paddingBottom: "calc(1.5rem + var(--safe-bottom))" }}
        onClick={e => e.stopPropagation()}
      >
        <div className="w-9 h-1 rounded-full bg-raised-hover mx-auto mb-1"/>
        <h3 className="text-base font-bold text-fg">{t("log.sheet.title")}</h3>

        <button onClick={pick("track", onTrack)}
          className="w-full flex items-center gap-3 bg-accent hover:bg-accent-strong text-fg px-4 py-3 rounded-xl text-left transition-colors">
          <MapPin size={18} className="flex-shrink-0"/>
          <span>
            <span className="block text-sm font-semibold">{t("log.sheet.track")}</span>
            <span className="block text-xs text-orange-50/80">{t("log.sheet.trackSub")}</span>
          </span>
        </button>

        <button onClick={pick("indoor", onIndoor)}
          className="w-full flex items-center gap-3 bg-raised/60 hover:bg-raised border border-line-strong text-fg-strong px-4 py-3 rounded-xl text-left transition-colors">
          <Bike size={18} className="text-type-other flex-shrink-0"/>
          <span>
            <span className="block text-sm font-semibold">{t("log.sheet.indoor")}</span>
            <span className="block text-xs text-fg-muted">{t("log.sheet.indoorSub")}</span>
          </span>
        </button>

        <button onClick={pick("manual", onManual)}
          className="w-full flex items-center gap-3 bg-raised/60 hover:bg-raised border border-line-strong text-fg-strong px-4 py-3 rounded-xl text-left transition-colors">
          <PenLine size={18} className="text-fg-subtle flex-shrink-0"/>
          <span>
            <span className="block text-sm font-semibold">{t("log.sheet.manual")}</span>
            <span className="block text-xs text-fg-muted">{t("log.sheet.manualSub")}</span>
          </span>
        </button>

        {onStretch && (
          <>
            <div className="flex items-center gap-3 text-2xs uppercase tracking-widest text-fg-faint pt-1" aria-hidden>
              <span className="flex-1 h-px bg-raised"/>{t("stretch.record.or")}<span className="flex-1 h-px bg-raised"/>
            </div>
            <button onClick={pick("stretch", onStretch)}
              className="w-full flex items-center gap-3 bg-raised/60 hover:bg-raised border border-stretch/40 text-fg-strong px-4 py-3 rounded-xl text-left transition-colors">
              <PersonStanding size={18} className="text-stretch-bright flex-shrink-0"/>
              <span>
                <span className="flex items-center gap-2 text-sm font-semibold">{t("stretch.record.row")}</span>
                <span className="block text-xs text-fg-muted">{t("stretch.record.rowSub")}</span>
              </span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
