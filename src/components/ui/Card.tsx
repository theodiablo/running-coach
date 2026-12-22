import type { HTMLAttributes } from "react";
import { cx } from "./cx";

export type CardVariant = "default" | "bordered" | "highlight" | "inset";
export type CardPadding = "none" | "sm" | "md" | "lg";

const VARIANT: Record<CardVariant, string> = {
  default: "bg-surface rounded-2xl",
  bordered: "bg-surface border border-line rounded-2xl",
  highlight: "bg-surface border border-accent/40 rounded-2xl",
  inset: "bg-page/50 rounded-xl",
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
