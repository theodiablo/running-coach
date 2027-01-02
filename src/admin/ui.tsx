import type { ReactNode } from "react";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { cx } from "../components/ui/cx";
import type { ApiError } from "./api";

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-lg font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function LoadState({ loading, error, onRetry }: { loading: boolean; error: ApiError | undefined; onRetry: () => void }) {
  if (error) {
    return (
      <Notice tone="error" live>
        <div className="flex items-center justify-between gap-3">
          <span>Could not load: {error.message}</span>
          <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>
        </div>
      </Notice>
    );
  }
  return loading ? <p className="text-sm text-fg-muted" role="status">Loading…</p> : null;
}

const TONE = {
  ok: "bg-ok/15 text-ok-fg",
  warn: "bg-warn/15 text-warn-fg",
  bad: "bg-danger/15 text-danger-fg",
  plain: "bg-raised text-fg-subtle",
  accent: "bg-accent/15 text-accent-fg-soft",
};
export type Tone = keyof typeof TONE;

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cx("inline-block rounded-full px-2 py-0.5 text-2xs font-semibold whitespace-nowrap", TONE[tone])}>{children}</span>;
}

// Opens in a new tab and tells the destination nothing about where the click came from.
export function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent-fg hover:underline">{children}</a>;
}
