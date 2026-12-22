import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "outline" | "tint" | "ghost" | "danger" | "quiet-danger" | "success" | "ok";
export type ButtonSize = "sm" | "md" | "lg" | "xl";

const BASE = "[&_svg]:shrink-0 inline-flex items-center justify-center gap-2 font-semibold transition-colors "
  + "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg "
  + "disabled:opacity-50 disabled:pointer-events-none";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-accent hover:bg-accent-strong text-fg",
  secondary: "bg-raised hover:bg-raised-hover text-fg-soft",
  outline: "border border-line-strong hover:bg-raised text-fg-soft",
  tint: "border border-accent/50 bg-accent/10 hover:bg-accent/20 text-accent-fg-pale",
  ghost: "text-fg-muted hover:text-fg-soft",
  danger: "bg-danger-strong hover:bg-danger-stronger text-fg",
  "quiet-danger": "bg-raised hover:bg-raised-hover text-danger-fg",
  success: "bg-ok-strong hover:bg-ok text-fg",
  ok: "bg-ok hover:bg-ok-bright text-on-accent",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 rounded-lg text-xs",
  md: "px-4 py-2.5 rounded-xl text-sm",
  lg: "px-5 py-3 rounded-xl text-sm",
  xl: "px-3 py-3.5 rounded-xl text-base",
};

const ICON_SIZE: Record<ButtonSize, string> = {
  sm: "p-1.5 rounded-lg",
  md: "p-2 rounded-xl",
  lg: "p-3 rounded-xl",
  xl: "p-3.5 rounded-xl",
};

type CommonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  /** Layout only (width, margins, flex). Colour, padding and radius belong to the variant. */
  className?: string;
  children: ReactNode;
};

/** An icon-only button has no visible text, so its accessible name is required by type. */
export type ButtonProps = CommonProps & ({ iconOnly?: false } | { iconOnly: true; "aria-label": string });

export function Button({ variant = "primary", size = "md", fullWidth, iconOnly, className, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} {...rest}
      className={cx(BASE, VARIANT[variant], iconOnly ? ICON_SIZE[size] : SIZE[size], fullWidth && "w-full", className)} />
  );
}
