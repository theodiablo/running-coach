import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { useBackdropClose } from "../../hooks/useBackdropClose";
import { useDismissable } from "../../hooks/useDismissable";
import { cx } from "./cx";

type PanelSheetProps = {
  /** Backdrop tap, the close button, Android back, Escape and the header's go-Home reset. */
  onClose: () => void;
  /** Also the dialog's accessible name. */
  title: string;
  subtitle?: ReactNode;
  /** `bottom` for a form or tool; `center` for something to read. */
  align?: "bottom" | "center";
  spacing?: "loose" | "roomy";
  children: ReactNode;
};

/** A floating panel with a pinned title bar and a scrolling body: forms, tools, explainers. */
export function PanelSheet({ onClose, title, subtitle, align = "bottom", spacing = "roomy", children }: PanelSheetProps) {
  const { t } = useTranslation();
  useDismissable(true, onClose);
  const backdrop = useBackdropClose(onClose);
  return (
    <div className={cx("fixed inset-0 bg-scrim/70 z-50 flex justify-center p-4 animate-overlay-fade", align === "bottom" ? "items-end" : "items-center")}
      style={{ paddingTop: "calc(1rem + var(--safe-top))", paddingBottom: "calc(1rem + var(--safe-bottom))" }} {...backdrop}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}
        className={cx("bg-surface rounded-2xl w-full max-w-lg border border-line flex flex-col max-h-full overflow-hidden",
          align === "bottom" ? "animate-slide-up" : "animate-scale-in")}>
        <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-line shrink-0">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-fg">{title}</p>
            {subtitle && <p className="text-xs text-fg-muted">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label={t("common.close")}
            className="-m-1.5 p-1.5 rounded-lg shrink-0 text-fg-muted hover:text-fg transition-colors focus-visible:outline-2 focus-visible:outline-accent-fg">
            <X size={18} />
          </button>
        </header>
        <div className={cx("p-4 overflow-y-auto", spacing === "roomy" ? "space-y-4" : "space-y-3")}>{children}</div>
      </div>
    </div>
  );
}
