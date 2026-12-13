import type { ReactNode } from "react";
import { cx } from "./cx";

type Option<T extends string> = { value: T; label: ReactNode };

type SegmentedProps<T extends string> = {
  /** Accessible name of the group. */
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Layout only. */
  className?: string;
};

/** One-of-N picker laid out as equal cells (language, units, period). A radiogroup for assistive tech. */
export function Segmented<T extends string>({ label, options, value, onChange, className }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("grid gap-2", className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={cx("py-2 rounded-xl text-sm font-semibold transition-colors "
            + "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg",
          o.value === value ? "bg-accent text-fg" : "bg-raised hover:bg-raised-hover text-fg-soft")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
