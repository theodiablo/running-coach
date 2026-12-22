import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";

type Option<T extends string | number> = { value: T; label: ReactNode };

export type SegmentedVariant = "cells" | "track" | "track-inset";

const GROUP: Record<SegmentedVariant, string> = {
  cells: "gap-2",
  track: "gap-1 p-1 rounded-xl bg-surface",
  "track-inset": "gap-1 p-1 rounded-xl bg-page",
};
const TEXT = { sm: "px-1 text-xs", md: "text-sm" };
const cellCls = (variant: SegmentedVariant, on: boolean) => variant === "cells"
  ? "py-2 rounded-xl " + (on ? "bg-accent text-fg" : "bg-raised hover:bg-raised-hover text-fg-soft")
  : "py-1.5 rounded-lg " + (on ? "bg-accent text-fg" : "text-fg-muted hover:text-fg-soft");

type SegmentedProps<T extends string | number> = {
  /** Accessible name of the group. */
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  /** `cells`: separate buttons, for a choice in a card. `track`: one strip on the page, for switching what the screen shows; `track-inset` is that strip inside a card. */
  variant?: SegmentedVariant;
  /** The options are views of the screen, not a setting: announced as tabs. */
  tabs?: boolean;
  /** `sm` for four or more options in a narrow sheet. */
  size?: keyof typeof TEXT;
  /** The whole group is unavailable; say why next to it. */
  disabled?: boolean;
  /** Layout only. */
  className?: string;
};

const STEP = new Map([["ArrowRight", 1], ["ArrowDown", 1], ["ArrowLeft", -1], ["ArrowUp", -1]]);

/** One-of-N picker as equal cells. A radiogroup (or a tablist) with one tab stop; arrows move focus, Space/Enter picks (a pick can be costly: language). */
export function Segmented<T extends string | number>({ label, options, value, onChange, variant = "cells", tabs, size = "md", disabled, className }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const tabStop = options.some(o => o.value === value) ? value : options[0]?.value;
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const step = STEP.get(e.key);
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    refs.current[(i + step + options.length) % options.length]?.focus();
  };
  return (
    <div role={tabs ? "tablist" : "radiogroup"} aria-label={label} className={cx("grid", GROUP[variant], disabled && "opacity-50", className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o, i) => (
        <button key={o.value} ref={el => { refs.current[i] = el; }} type="button"
          {...(tabs ? { role: "tab", "aria-selected": o.value === value } : { role: "radio", "aria-checked": o.value === value })} tabIndex={o.value === tabStop ? 0 : -1}
          disabled={disabled} onClick={() => onChange(o.value)} onKeyDown={e => onKeyDown(e, i)}
          className={cx(TEXT[size], "font-semibold transition-colors "
            + "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg",
          cellCls(variant, o.value === value))}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
