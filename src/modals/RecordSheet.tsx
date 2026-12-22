// The center FAB's chooser: asks how the run happened, and each answer leads somewhere single-purpose.
// File import is deliberately absent (account admin, not recording): it lives in Settings -> Integrations, with a
// quiet link from the manual form.

import { useTranslation } from "react-i18next";
import { Bike, MapPin, PenLine, PersonStanding } from "lucide-react";
import { RowButton } from "../components/ui/RowButton";
import { Sheet } from "../components/ui/Sheet";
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
  const pick = (choice: "track" | "indoor" | "manual" | "stretch", run: () => void) => () => { track("record_sheet_picked", { choice }); onClose(); run(); };

  return (
    <Sheet onClose={onClose} label={t("log.sheet.title")} title={t("log.sheet.title")}>
      {/* oxlint-disable-next-line local/no-raw-button -- accent-filled lead row, RowButton has no such variant */}
      <button onClick={pick("track", onTrack)}
        className="w-full flex items-center gap-3 bg-accent hover:bg-accent-strong text-fg px-4 py-3 rounded-xl text-left transition-colors">
        <span className="w-5 flex justify-center shrink-0"><MapPin size={18}/></span>
        <span>
          <span className="block text-sm font-semibold">{t("log.sheet.track")}</span>
          <span className="block text-xs text-fg/80">{t("log.sheet.trackSub")}</span>
        </span>
      </button>

      <RowButton variant="boxed" onClick={pick("indoor", onIndoor)}
        icon={<Bike size={18} className="text-type-other"/>}
        title={t("log.sheet.indoor")} description={t("log.sheet.indoorSub")} />

      <RowButton variant="boxed" onClick={pick("manual", onManual)}
        icon={<PenLine size={18} className="text-fg-subtle"/>}
        title={t("log.sheet.manual")} description={t("log.sheet.manualSub")} />

      {onStretch && (
        <>
          <div className="flex items-center gap-3 text-2xs uppercase tracking-widest text-fg-faint pt-1" aria-hidden>
            <span className="flex-1 h-px bg-raised"/>{t("stretch.record.or")}<span className="flex-1 h-px bg-raised"/>
          </div>
          {/* oxlint-disable-next-line local/no-raw-button -- row bordered in the stretch colour */}
          <button onClick={pick("stretch", onStretch)}
            className="w-full flex items-center gap-3 bg-raised/60 hover:bg-raised border border-stretch/40 text-fg-strong px-4 py-3 rounded-xl text-left transition-colors">
            <span className="w-5 flex justify-center shrink-0 text-stretch-bright"><PersonStanding size={18}/></span>
            <span>
              <span className="flex items-center gap-2 text-sm font-semibold">{t("stretch.record.row")}</span>
              <span className="block text-xs text-fg-muted">{t("stretch.record.rowSub")}</span>
            </span>
          </button>
        </>
      )}
    </Sheet>
  );
}
