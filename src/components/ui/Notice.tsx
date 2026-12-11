import type { ReactNode } from "react";
import { cx } from "./cx";

export type NoticeTone = "info" | "accent" | "warn" | "error" | "success";

const TONE: Record<NoticeTone, string> = {
  info: "bg-info/10 border-info/30 text-info-fg",
  accent: "bg-accent/10 border-accent/25 text-accent-fg-soft",
  warn: "bg-warn/10 border-warn/30 text-warn-fg",
  error: "bg-danger/10 border-danger/30 text-danger-fg",
  success: "bg-ok/10 border-ok/30 text-ok-fg",
};

type NoticeProps = {
  tone: NoticeTone;
  icon?: ReactNode;
  /** Announce changes to screen readers: errors as alerts, everything else politely. */
  live?: boolean;
  className?: string;
  children: ReactNode;
};

/** An inline tinted box. Missed-session copy stays `warn` (amber), never `error`: see CLAUDE.md. */
export function Notice({ tone, icon, live, className, children }: NoticeProps) {
  const role = live ? (tone === "error" ? "alert" : "status") : undefined;
  return (
    <div role={role} className={cx("flex gap-2 rounded-xl border px-3 py-2.5 text-xs leading-relaxed", TONE[tone], className)}>
      {icon && <span className="shrink-0 mt-px">{icon}</span>}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
