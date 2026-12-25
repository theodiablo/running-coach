import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export type EyebrowTone = "accent" | "ok" | "muted";

const TONE: Record<EyebrowTone, string> = { accent: "text-accent-fg-soft", ok: "text-ok-fg", muted: "text-fg-faint" };

type EyebrowProps = Omit<HTMLAttributes<HTMLParagraphElement>, "className" | "children"> & {
  tone?: EyebrowTone;
  /** Layout only. */
  className?: string;
  children: ReactNode;
};

/** The small capitals line naming a card or a section ("Up next"). Never a session type or a phase. */
export function Eyebrow({ tone = "accent", className, ...rest }: EyebrowProps) {
  return <p {...rest} className={cx("text-xs font-semibold uppercase tracking-widest", TONE[tone], className)} />;
}
