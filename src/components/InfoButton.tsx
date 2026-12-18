import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { useDismissable } from "../hooks/useDismissable";
import { track } from "../telemetry";

export type ExplainerTopic = "plan" | "predictions" | "hrZones" | "stretching";
type InfoButtonProps = { title: string; label?: string; topic?: ExplainerTopic; children: ReactNode };
type InfoSectionProps = { title: string; accent?: string; children: ReactNode };

// A small "ⓘ info" label that opens an explanatory modal. Chrome (overlay, header, scroll,
// close) lives here; callers pass a title and children. One centred card scrolls internally,
// no full-screen takeover.
export function InfoButton({title, label = "info", topic, children}: InfoButtonProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useDismissable(open, () => setOpen(false));

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); if (topic) track("explainer_opened", { topic, from: "inline" }); }}
        className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-accent-fg transition-colors">
        <Info size={13}/>{label}
      </button>

      {open && (
        <div className="fixed inset-0 bg-scrim/70 z-50 flex items-center justify-center p-4 animate-overlay-fade" onClick={() => setOpen(false)}
          style={{ paddingTop: "calc(1rem + var(--safe-top))", paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
          <div className="bg-surface rounded-2xl w-full max-w-lg border border-line flex flex-col max-h-[85vh] overflow-hidden animate-scale-in" onClick={e => e.stopPropagation()}>
            <header className="flex items-center justify-between px-4 py-3 border-b border-line shrink-0">
              <span className="text-sm font-semibold">{title}</span>
              <button onClick={() => setOpen(false)} aria-label={t("common.close")} className="text-fg-muted hover:text-fg text-lg leading-none px-1">x</button>
            </header>
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-sm text-fg-subtle leading-relaxed">
              {children}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// Reusable section block inside an info panel: a coloured heading + body.
export function InfoSection({title, accent = "text-accent-fg", children}: InfoSectionProps) {
  return (
    <div className="bg-page/50 rounded-2xl p-4 space-y-2">
      <p className={"text-sm font-semibold " + accent}>{title}</p>
      <div className="space-y-2 text-fg-muted text-xs leading-relaxed">{children}</div>
    </div>
  );
}
