import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export type TextButtonTone = "muted" | "faint" | "soft" | "accent" | "accent-soft" | "info" | "stretch" | "inherit";

const BASE = "[&_svg]:shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg "
  + "disabled:opacity-50 disabled:pointer-events-none disabled:no-underline";

const TONE: Record<TextButtonTone, string> = {
  muted: "text-fg-muted hover:text-fg-soft",
  faint: "text-fg-faint hover:text-fg-subtle",
  soft: "text-fg-soft hover:text-fg",
  accent: "text-accent-fg hover:text-accent-fg-soft",
  "accent-soft": "text-accent-fg-soft hover:text-accent-fg-pale",
  info: "text-info-fg hover:text-info-fg-pale",
  stretch: "text-stretch-fg hover:text-stretch-fg-pale",
  inherit: "hover:opacity-80",
};

type TextButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children"> & {
  tone?: TextButtonTone;
  /** Off where the colour and position already say it can be tapped. */
  underline?: boolean;
  strong?: boolean;
  /** Left out, the text takes the size of the line it sits in. */
  size?: "xs" | "sm";
  /** Layout only (margin, padding around the text, flex, alignment). */
  className?: string;
  /** Left out only as a `Trans` component, which fills it. */
  children?: ReactNode;
};

/** A button that reads as a link or a quiet word in a line of text: no fill, no border. */
export function TextButton({ tone = "muted", underline = true, strong, size, className, type = "button", ...rest }: TextButtonProps) {
  return (
    <button type={type} {...rest}
      className={cx(BASE, TONE[tone], underline && "underline underline-offset-2", strong && "font-semibold",
        size === "xs" ? "text-xs" : size === "sm" && "text-sm", className)} />
  );
}
