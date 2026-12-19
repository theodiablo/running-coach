import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { momentCard } from "../share/momentCard";
import type { MomentEntry, ShareMoment } from "../share/moments";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import { CardSheet } from "./CardSheet";
import { cardChip } from "./cardChip";

export type MomentShareProps = {
  moment: ShareMoment;
  // Where the builder was opened from, for the share counter.
  entry: MomentEntry;
  showToast?: ((msg: string, type?: string) => void) | undefined;
  onClose: () => void;
};

// The builder for a card that is not one run's: the shell with whatever `momentCard` resolves.
export function MomentShareSheet({ moment, entry, showToast, onClose }: MomentShareProps) {
  const { t, i18n } = useTranslation();
  const [variant, setVariant] = useState<string | undefined>();
  const card = momentCard(moment, (key, vars) => t(key, vars ?? {}), { ...(variant !== undefined && { variant }), lang: i18n.language });
  const style = moment.kind;
  const empty = !card;
  useEffect(() => { if (empty) onClose(); }, [empty, onClose]);
  if (!card) return null;
  const { variants, variant: shown, ...sheet } = card;
  const chips = variants && (
    <div role="group" aria-label={t("shareCard.stats.period")} className="grid gap-2"
      style={{ gridTemplateColumns: `repeat(${variants.length}, minmax(0, 1fr))` }}>
      {variants.map(v => (
        <button key={v.id} type="button" aria-pressed={shown === v.id} onClick={() => setVariant(v.id)} className={cardChip(shown === v.id)}>
          {v.label}
        </button>
      ))}
    </div>
  );
  return (
    <CardSheet {...sheet} chips={chips ?? sheet.chips} linkTag={style} showToast={showToast} onClose={onClose}
      events={{
        opened: () => shareOpened(entry, style),
        handedOff: (result, first, timings) => shareHandedOff(result, entry, style, style, first, timings),
        closed: () => shareClosed(entry, style, style),
      }} />
  );
}

export default MomentShareSheet;
