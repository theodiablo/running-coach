import type { ReactNode, Ref } from "react";
import { cx } from "./cx";
import { Card } from "./Card";

export type PromptTone = "accent" | "ok" | "info" | "warn";

const TILE: Record<PromptTone, string> = {
  accent: "bg-accent/15 text-accent-fg-soft",
  ok: "bg-ok/15 text-ok-fg",
  info: "bg-info/15 text-info-fg",
  warn: "bg-warn/15 text-warn-bright",
};

type PromptCardProps = {
  /** Colours the icon tile only: the card itself stays quiet. */
  tone?: PromptTone;
  icon: ReactNode;
  title: ReactNode;
  /** The body: a string, or several paragraphs. */
  body?: ReactNode;
  /** The answers, main one first: Button size sm, "Not now" as ghost. */
  actions?: ReactNode;
  /** Announce the card when it appears. */
  live?: boolean;
  /** For useSeenOnScreen. */
  ref?: Ref<HTMLDivElement>;
  /** Anything under the answers (a follow-up line, a sheet). */
  children?: ReactNode;
};

/** The app has something to say or ask: icon, title, body, answers. Home's attention slot shows one at a time. */
export function PromptCard({ tone = "accent", icon, title, body, actions, live, ref, children }: PromptCardProps) {
  return (
    <div ref={ref} role={live ? "status" : undefined}>
      <Card variant="bordered" className="space-y-3 text-left">
        <div className="flex items-start gap-3">
          <span aria-hidden className={cx("w-9 h-9 shrink-0 rounded-full grid place-items-center", TILE[tone])}>{icon}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-fg-strong">{title}</p>
            {body && <div className="mt-0.5 space-y-1 text-xs text-fg-muted leading-snug">{body}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        {children}
      </Card>
    </div>
  );
}
