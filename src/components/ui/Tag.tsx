import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export type TagTone = "neutral" | "accent" | "ok" | "warn" | "solid" | "info" | "danger" | "stretch" | "build";

const TONE: Record<TagTone, string> = {
  neutral: "bg-raised/70 text-fg-soft",
  accent: "bg-accent/15 text-accent-fg-soft",
  ok: "bg-ok/10 text-ok-fg",
  warn: "bg-warn/10 text-warn-fg",
  solid: "bg-accent text-fg",
  info: "bg-info/15 text-info-bright",
  danger: "bg-danger/15 text-danger-fg",
  stretch: "bg-stretch/15 text-stretch-bright",
  build: "bg-phase-build-tint/15 text-phase-build",
};

const SIZE = { sm: "gap-0.5 px-1.5 py-px text-2xs font-bold", md: "gap-1 px-2 py-0.5 text-xs font-semibold" };

type TagProps = Omit<HTMLAttributes<HTMLSpanElement>, "className" | "children"> & {
  tone?: TagTone;
  size?: keyof typeof SIZE;
  /** Layout only. */
  className?: string;
  children: ReactNode;
};

/** A static label stating a fact about the thing beside it. Not tappable: that is a Chip. */
export function Tag({ tone = "neutral", size = "sm", className, ...rest }: TagProps) {
  return <span {...rest} className={cx("inline-flex items-center rounded-md", TONE[tone], SIZE[size], className)} />;
}
