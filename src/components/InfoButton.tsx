import { useState } from "react";
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { PanelSheet } from "./ui/PanelSheet";
import { track } from "../telemetry";

export type ExplainerTopic = "plan" | "predictions" | "hrZones" | "stretching";
type InfoButtonProps = { title: string; label?: string; topic?: ExplainerTopic; children: ReactNode };
type InfoSectionProps = { title: string; accent?: string; children: ReactNode };

// A small "ⓘ info" label that opens an explanatory modal; callers pass a title and children.
export function InfoButton({title, label = "info", topic, children}: InfoButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); if (topic) track("explainer_opened", { topic, from: "inline" }); }}
        className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-accent-fg transition-colors">
        <Info size={13}/>{label}
      </button>

      {open && (
        <PanelSheet title={title} align="center" onClose={() => setOpen(false)}>
          <div className="space-y-4 text-sm text-fg-subtle leading-relaxed">{children}</div>
        </PanelSheet>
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
