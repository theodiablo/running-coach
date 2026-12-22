import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export type RadioTileTone = "accent" | "ok" | "danger";

const ON: Record<RadioTileTone, string> = {
  accent: "bg-accent/15 border-accent text-accent-fg-soft",
  ok: "bg-ok/15 border-ok text-ok-fg",
  danger: "bg-danger/15 border-danger text-danger-fg",
};

type RadioTileProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children" | "title" | "role" | "aria-checked"> & {
  checked: boolean;
  title: ReactNode;
  description?: ReactNode;
  /** The colour it takes once picked; ok and danger are for an answer that is itself good or bad news. */
  tone?: RadioTileTone;
  /** Centred, for short options three to a row. */
  center?: boolean;
  /** Layout only. */
  className?: string;
};

/** One option of a radiogroup laid out as a grid of tiles. For a list of longer options, use RadioRow. */
export function RadioTile({ checked, title, description, tone = "accent", center, className, type = "button", ...rest }: RadioTileProps) {
  const centered = center ?? !description;
  return (
    <button type={type} role="radio" aria-checked={checked} {...rest}
      className={cx("rounded-xl border p-3 text-sm transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg",
        centered ? "text-center" : "text-left", checked ? ON[tone] : "bg-surface border-line-strong text-fg-soft hover:border-line-hover", className)}>
      <span className="block font-semibold">{title}</span>
      {description && <span className="block text-xs text-fg-muted mt-0.5">{description}</span>}
    </button>
  );
}
