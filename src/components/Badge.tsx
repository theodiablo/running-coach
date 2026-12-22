import { Footprints, Medal, Trophy, Gauge, CalendarCheck, CalendarHeart,
  Star, Flag, MapPin, Mountain, PersonStanding, Sparkles, Award } from "lucide-react";
import { createElement, type ComponentType } from "react";
import { useTranslation } from "react-i18next";

// Lucide icons referenced by name from src/utils/badges.ts (kept React-free).
const ICONS = { Footprints, Medal, Trophy, Gauge, CalendarCheck, CalendarHeart,
  Star, Flag, MapPin, Mountain, PersonStanding, Sparkles };

type BadgeIconName = keyof typeof ICONS;

/** A badge's icon on its own (the finish screen). */
export function BadgeGlyph({ name, size, className }: { name: string; size: number; className?: string }) {
  return createElement(ICONS[name as BadgeIconName] || Award, { size, className });
}
type BadgeData = {
  Icon: string;
  unlocked: boolean;
  label: string;
  desc: string;
  progress: number;
  hint?: string | null;
};

// `onClick` makes an unlocked tile a button (share); omitted, the tile stays inert.
type BadgeProps = { badge: BadgeData; onClick?: (() => void) | undefined };

// One badge: unlocked = orange accent + icon; locked = greyed with a thin
// progress bar + remaining-amount hint, so it reads as "almost there", not
// "you failed".
export function Badge({ badge, onClick }: BadgeProps) {
  const { t } = useTranslation();
  const Icon: ComponentType<{ size?: number; className?: string }> = ICONS[badge.Icon as BadgeIconName] || Award;
  const u = badge.unlocked;
  const tile = "rounded-xl p-3 border flex flex-col items-center text-center gap-1.5 " +
    (u ? "border-accent/40 bg-accent/10" : "border-line bg-surface");
  const body = (
    <>
      <Icon size={24} className={u ? "text-accent-fg" : "text-fg-dim"}/>
      <p className={"text-xs font-semibold leading-tight " + (u ? "text-fg" : "text-fg-muted")}>{badge.label}</p>
      <p className="text-2xs text-fg-faint leading-tight">{badge.desc}</p>
      {!u && (
        <>
          <div className="w-full h-1 bg-raised rounded-full overflow-hidden mt-0.5">
            <div className="h-full bg-fg-faint rounded-full transition-[width] duration-500" style={{width: Math.round(badge.progress * 100) + "%"}}/>
          </div>
          {badge.hint && <p className="text-2xs text-fg-faint">{badge.hint}</p>}
        </>
      )}
    </>
  );
  return u && onClick
    // oxlint-disable-next-line local/no-raw-button -- the whole badge tile is the control
    ? <button type="button" onClick={onClick} aria-label={t("shareCard.badge.openNamed", { label: badge.label })}
        className={tile + " w-full hover:bg-accent/15 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg"}>{body}</button>
    : <div className={tile}>{body}</div>;
}
