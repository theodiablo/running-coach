import { useRef, type KeyboardEvent, type ReactNode } from "react";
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

const STEP = new Map([["ArrowRight", 1], ["ArrowDown", 1], ["ArrowLeft", -1], ["ArrowUp", -1]]);

/** One-of-N picker as equal cells. A radiogroup with one tab stop; arrows move focus, Space/Enter picks (a pick can be costly: language). */
export function Segmented<T extends string>({ label, options, value, onChange, className }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const tabStop = options.some(o => o.value === value) ? value : options[0]?.value;
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const step = STEP.get(e.key);
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    refs.current[(i + step + options.length) % options.length]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={cx("grid gap-2", className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o, i) => (
        <button key={o.value} ref={el => { refs.current[i] = el; }} type="button" role="radio"
          aria-checked={o.value === value} tabIndex={o.value === tabStop ? 0 : -1}
          onClick={() => onChange(o.value)} onKeyDown={e => onKeyDown(e, i)}
          className={cx("py-2 rounded-xl text-sm font-semibold transition-colors "
            + "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg",
          o.value === value ? "bg-accent text-fg" : "bg-raised hover:bg-raised-hover text-fg-soft")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
