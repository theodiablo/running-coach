import type { ReactNode } from "react";
import { useBackdropClose } from "../../hooks/useBackdropClose";
import { useDismissable } from "../../hooks/useDismissable";
import { cx } from "./cx";

type SheetProps = {
  /** Closes on backdrop tap, Android back, Escape and the header's go-Home reset. */
  onClose: () => void;
  /** Accessible name of the dialog; usually the same string as `title`. */
  label: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  /** Vertical rhythm between children. */
  spacing?: "tight" | "loose" | "roomy";
  width?: "full" | "lg";
  maxHeight?: "full" | "85vh" | "90vh";
  /** Gap under the grab handle: the default, pulled in, or none. */
  handle?: "default" | "pull" | "none";
  children: ReactNode;
};

/** A bottom action sheet. Registers its own dismiss handler, so callers never forget it. */
export function Sheet({ onClose, label, title, subtitle, spacing = "tight", width = "full", maxHeight = "full", handle = "default", children }: SheetProps) {
  useDismissable(true, onClose);
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="fixed inset-0 bg-scrim/70 z-[2000] flex items-end animate-overlay-fade" {...backdrop}>
      <div role="dialog" aria-modal="true" aria-label={label}
        className={cx("w-full overflow-y-auto bg-surface border-t border-line rounded-t-2xl p-4 animate-slide-up",
          width === "lg" && "max-w-lg mx-auto",
          maxHeight === "full" ? "max-h-full" : maxHeight === "85vh" ? "max-h-[85vh]" : "max-h-[90vh]",
          spacing === "roomy" ? "space-y-4" : spacing === "loose" ? "space-y-3" : "space-y-2.5")}
        style={{ paddingBottom: "calc(1.5rem + var(--safe-bottom))" }}
        onClick={e => e.stopPropagation()}>
        <div className={cx("w-9 h-1 rounded-full bg-raised-hover mx-auto", handle === "default" ? "mb-1" : handle === "pull" && "-mb-1")}/>
        {(title || subtitle) && (
          <div>
            {title && <h3 className="text-base font-bold text-fg">{title}</h3>}
            {subtitle && <p className="text-xs text-fg-muted mt-0.5 truncate">{subtitle}</p>}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
