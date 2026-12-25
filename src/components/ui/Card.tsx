import type { HTMLAttributes } from "react";
import { cx } from "./cx";

export type CardVariant = "default" | "bordered" | "highlight" | "inset" | "hero" | "hero-ok" | "hero-live" | "warn";
export type CardPadding = "none" | "sm" | "md" | "lg";

const VARIANT: Record<CardVariant, string> = {
  default: "bg-surface rounded-2xl",
  bordered: "bg-surface border border-line rounded-2xl",
  highlight: "bg-surface border border-accent/40 rounded-2xl",
  inset: "bg-page/50 rounded-xl",
  hero: "bg-linear-135/srgb from-accent/13 to-danger-strong/13 border border-accent/30 rounded-2xl",
  "hero-ok": "bg-ok/5 border border-ok/30 rounded-2xl",
  "hero-live": "bg-linear-135/srgb from-accent/13 to-ok/8 border border-accent/30 rounded-2xl",
  warn: "bg-warn/5 border border-warn/30 rounded-2xl",
};

const PADDING: Record<CardPadding, string> = { none: "", sm: "p-3", md: "p-4", lg: "p-5" };

type CardProps = Omit<HTMLAttributes<HTMLDivElement>, "className"> & {
  variant?: CardVariant;
  /** Defaults to md for page-level cards, sm for an inset well. */
  padding?: CardPadding;
  /** Floats over the page (banners, standalone screens). */
  elevated?: boolean;
  /** Layout and spacing between children only. */
  className?: string;
};

export function Card({ variant = "default", padding, elevated, className, ...rest }: CardProps) {
  const pad = padding ?? (variant === "inset" ? "sm" : "md");
  return <div {...rest} className={cx(VARIANT[variant], PADDING[pad], elevated && "shadow-xl", className)} />;
}
