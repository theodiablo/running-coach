import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export type ChipVariant = "tint" | "solid" | "info" | "stretch";

const BASE = "[&_svg]:shrink-0 inline-flex items-center justify-center gap-1.5 border font-semibold transition-colors "
  + "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg "
  + "disabled:opacity-50 disabled:pointer-events-none";

const ON: Record<ChipVariant, string> = {
  tint: "bg-accent/15 border-accent/50 text-accent-fg-soft",
  solid: "bg-accent border-accent text-fg",
  info: "bg-info/20 border-info-bright text-info-fg-pale",
  stretch: "bg-stretch/10 border-stretch/40 text-stretch-fg",
};
const OFF = "bg-surface border-line text-fg-subtle hover:border-line-hover";

const SUGGESTED = "bg-transparent border-dashed border-accent/70 text-accent-fg-soft hover:bg-accent/10";

const SIZE = { cell: "px-0.5 py-2 rounded-lg text-xs", pill: "px-3 py-1 rounded-full text-xs", sm: "px-2.5 py-1.5 rounded-lg text-xs", md: "px-3 min-h-11 rounded-xl text-sm" };

type ChipProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children" | "aria-pressed"> & {
  /** Shown in colour, not only in the label (CLAUDE.md, on/off controls). */
  on: boolean;
  variant?: ChipVariant;
  /** Not picked, but recommended: a dashed accent outline. */
  suggested?: boolean | undefined;
  /** `cell` fills a grid cell (days, durations). */
  size?: keyof typeof SIZE;
  /** The chip does something rather than toggles (removes a filter, opens a panel): `on` is its look, not a pressed state. */
  action?: boolean;
  /** The announced state, when it differs from the look (lit because a value is set, pressed only while picking). */
  pressed?: boolean;
  /** Layout only. */
  className?: string;
  children: ReactNode;
};

/** A toggle or filter pill. Announces its state through aria-pressed, unless it is an `action`. */
export function Chip({ on, variant = "tint", suggested, size = "sm", action, pressed = on, className, type = "button", ...rest }: ChipProps) {
  return <button type={type} {...(!action && { "aria-pressed": pressed })} {...rest} className={cx(BASE, on ? ON[variant] : suggested ? SUGGESTED : OFF, SIZE[size], className)} />;
}
