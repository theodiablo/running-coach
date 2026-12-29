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

export type WidgetSize = "small" | "medium" | "large";

// An on-screen approximation of the widget; the native layouts are what ships.
export function WidgetPreview({ entry, size }: { entry: WidgetEntry; size: WidgetSize }) {
  const tint = TINT[entry.tint];
  const wide = size !== "small";
  const stats = wide ? entry.stats : entry.stats?.slice(0, 1);
  return (
    <div className={"rounded-3xl p-3.5 flex flex-col gap-1 text-white overflow-hidden " + (wide ? "w-full max-w-xs" : "w-40")}
      style={{ backgroundColor: tint.ground }}>
      <p className="text-xs font-semibold" style={{ color: entry.amber ? AMBER : tint.label }}>{entry.label}</p>
      <p className={"font-bold leading-tight " + (entry.stats ? "text-2xl" : "text-base")}>{entry.title}</p>
      {entry.kind && <p className="text-xs leading-snug">{entry.kind}</p>}
      {stats?.map(s => (
        <p key={s.value} className="text-xs leading-snug">
          <span className="font-semibold">{s.value}</span>
          {s.caption && <span className="opacity-70">{" · " + s.caption}</span>}
        </p>
      ))}
      {!!entry.effort && (
        <span aria-hidden className="flex gap-1">
          {[1, 2, 3, 4, 5].map(n => <span key={n} className={"w-1.5 h-1.5 rounded-full bg-current " + (n <= entry.effort! ? "" : "opacity-30")}/>)}
        </span>
      )}
      {wide && entry.phrase && <p className="text-xs leading-snug opacity-80">{entry.phrase}</p>}
      {wide && entry.cta && (
        <span className="self-start mt-1 rounded-full px-3 py-1 text-xs font-semibold" style={{ backgroundColor: tint.label, color: tint.ground }}>{entry.cta}</span>
      )}
      {size === "large" && entry.upcoming?.map(u => (
        <p key={u.day + u.text} className="text-xs leading-snug">
          <span className="font-semibold" style={{ color: TINT[u.tint].label }}>{u.day}</span>{" " + u.text}
        </p>
      ))}
      {size === "large" && entry.footer && <p className="text-xs opacity-70">{entry.footer}</p>}
    </div>
  );
}
