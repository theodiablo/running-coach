import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { momentCard } from "../share/momentCard";
import type { MomentEntry, ShareMoment } from "../share/moments";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import { CardSheet } from "./CardSheet";

export type MomentShareProps = {
  moment: ShareMoment;
  // Where the builder was opened from, for the share counter.
  entry: MomentEntry;
  showToast?: (msg: string, type?: string) => void;
  onClose: () => void;
};

// The builder for a card that is not one run's: the shell with whatever `momentCard` resolves.
export function MomentShareSheet({ moment, entry, showToast, onClose }: MomentShareProps) {
  const { t } = useTranslation();
  const card = momentCard(moment, (key, vars) => t(key, vars ?? {}));
  const style = moment.kind;
  const empty = !card;
  useEffect(() => { if (empty) onClose(); }, [empty, onClose]);
  if (!card) return null;
  return (
    <CardSheet {...card} linkTag={style} showToast={showToast} onClose={onClose}
      events={{
        opened: () => shareOpened(entry, style),
        handedOff: (result, first, timings) => shareHandedOff(result, entry, style, style, first, timings),
        closed: () => shareClosed(entry, style, style),
      }} />
  );
}

export default MomentShareSheet;
