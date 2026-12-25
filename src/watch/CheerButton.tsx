// The public page's Cheer button: one tap, one anonymous cheer, shown to the runner only after the run. It never
// claims a cheer went out before the server said so, and never shows a total. docs/cheers.md.

import { useTranslation } from "react-i18next";
import { HandHeart } from "lucide-react";
import { Button } from "../components/ui/Button";
import type { Cheers } from "../live/cheers";

// `compact` is the pill for places already holding a call to action (the finished recap, the follow list's panel);
// `finish` words it for a run that is over.
export function CheerButton({ token, cheers, compact = false, finish = false }: { token: string; cheers: Cheers; compact?: boolean; finish?: boolean }) {
  const { t } = useTranslation();
  const s = cheers.stateFor(token);
  const label = t(finish ? "liveShare.public.cheer.finish" : "liveShare.public.cheer.button");
  const icon = <span key={s.taps} className="inline-flex animate-pop text-ok-fg"><HandHeart size={compact ? 15 : 18} aria-hidden /></span>;
  const line = s.failed
    ? t("liveShare.public.cheer.error")
    : s.atLimit ? t(finish ? "liveShare.public.cheer.limitEnded" : "liveShare.public.cheer.limit", { count: s.sent })
      : s.sent > 0 ? t(finish ? "liveShare.public.cheer.sentEnded" : "liveShare.public.cheer.sent", { count: s.sent }) : "";
  return (
    <div className={compact ? "flex flex-col items-center gap-1" : "space-y-1.5"}>
      {compact ? (
        // oxlint-disable-next-line local/no-raw-button -- cheer pill, the watch page's own control
        <button type="button" onClick={() => cheers.tap(token)} disabled={s.atLimit}
          className="inline-flex items-center gap-1.5 min-h-9 px-3.5 rounded-full border border-ok/40 bg-ok/10 text-ok-fg text-sm font-bold disabled:opacity-50 active:scale-95 transition-transform">
          {icon}{label}
        </button>
      ) : (
        <Button variant="secondary" fullWidth onClick={() => cheers.tap(token)} disabled={s.atLimit}>
          {icon}{label}
        </Button>
      )}
      <p aria-live="polite" className={"min-h-4 text-2xs leading-snug text-center " + (s.failed ? "text-warn-fg" : "text-fg-muted")}>{line}</p>
    </div>
  );
}
