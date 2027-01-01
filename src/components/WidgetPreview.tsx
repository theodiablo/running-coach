import type { ReactNode } from "react";
import type { WidgetEntry, WidgetTint } from "../utils/homeWidgetTypes";

// Fixed palette (docs/home-widget.md); mirrors android/app/src/main/res.
const TINT: Record<WidgetTint, { ground: string; label: string }> = {
  easy: { ground: "#073b2e", label: "#6ee7b7" },
  long: { ground: "#0b2b47", label: "#7dd3fc" },
  tempo: { ground: "#3a2c05", label: "#fde047" },
  intervals: { ground: "#4a1d0b", label: "#fdba74" },
  race: { ground: "#4c0f14", label: "#fca5a5" },
  walk: { ground: "#073a44", label: "#67e8f9" },
  other: { ground: "#2a1a52", label: "#c4b5fd" },
  rest: { ground: "#1e293b", label: "#cbd5e1" },
  plum: { ground: "#45123a", label: "#f9a8d4" },
};
const AMBER = "#fde047";

// The preview on a backdrop in the run's own colour, like a widget on a wallpaper.
export function WidgetBackdrop({ entry, children }: { entry: WidgetEntry; children: ReactNode }) {
  const { ground, label } = TINT[entry.tint];
  const background = `radial-gradient(120% 90% at 0% 0%, ${label}55, transparent 60%), radial-gradient(90% 80% at 100% 100%, ${label}33, transparent 65%), linear-gradient(135deg, ${ground}, #0b1220)`;
  return <div aria-hidden className="rounded-3xl px-5 py-6 min-h-36 flex items-center justify-center" style={{ background }}>{children}</div>;
}

export type WidgetSize = "small" | "medium" | "large";

// Roughly what each size shows when first placed on a tall-cell grid (one row, one row, two rows).
// The native fit (HomeWidgetFit.kt) decides for real, and shows less on shorter cells.
export function WidgetPreview({ entry, size }: { entry: WidgetEntry; size: WidgetSize }) {
  const tint = TINT[entry.tint];
  const large = size === "large";
  const medium = size === "medium";
  // A one-row widget has room for one stat line: the first.
  const stats = large ? entry.stats : entry.stats?.slice(0, 1);
  const bare = !entry.stats;
  const under = large || (bare && !entry.kind);
  const side = medium && !!entry.cta && !under;
  // The native widget keeps the button's width clear of the label, title and kind.
  const clear = side ? " pr-24" : "";
  const cta = "rounded-full px-3 py-1.5 text-xs font-semibold text-center bg-accent text-on-accent ";
  const dots = !!entry.effort && (
    <span aria-hidden className="flex gap-1 shrink-0">
      {[1, 2, 3, 4, 5].map(n => <span key={n} className={"w-1.5 h-1.5 rounded-full bg-current " + (n <= entry.effort! ? "" : "opacity-30")}/>)}
    </span>
  );
  return (
    <div className={"relative rounded-3xl flex flex-col text-white overflow-hidden shadow-xl ring-1 ring-white/10 " + (large ? "w-full max-w-xs px-4 py-3 gap-0.5" : medium ? "w-full max-w-xs px-4 py-3 gap-0.5" : "w-36 px-4 py-3 gap-0.5")}
      style={{ backgroundColor: tint.ground }}>
      <p className={"text-xs font-semibold" + clear} style={{ color: entry.amber ? AMBER : tint.label }}>{entry.label}</p>
      <p className={"font-bold leading-tight " + (bare ? (large ? "text-2xl" : medium ? "text-xl" : "text-sm") : "text-2xl") + clear}>{entry.title}</p>
      {entry.kind && <p className={"text-xs leading-snug" + clear}>{entry.kind}</p>}
      {stats?.map(s => (
        <p key={s.value} className="text-xs leading-snug truncate">
          <span className="font-semibold">{s.value}</span>
          {s.caption && (size !== "small" || (s.value + s.caption).length <= 14) && <span className="opacity-70">{" " + s.caption}</span>}
        </p>
      ))}
      {dots}
      {(large || (medium && !stats)) && entry.phrase && <p className="text-xs leading-snug opacity-80">{entry.phrase}</p>}
      {entry.cta && (large || (medium && under)) && <span className={cta + "mt-1 " + (large ? "" : "self-end")}>{entry.cta}</span>}
      {side && <span className={cta + "absolute top-3 right-4"}>{entry.cta}</span>}
      {large && entry.upcoming?.slice(0, entry.cta ? 1 : 2).map((u, n) => (
        <p key={n + u.day + u.text} className="text-xs leading-snug mt-1">
          <span className="font-semibold" style={{ color: TINT[u.tint].label }}>{u.day}</span>{" " + u.text}
        </p>
      ))}
      {large && !entry.cta && entry.footer && <p className="text-xs opacity-70">{entry.footer}</p>}
    </div>
  );
}
