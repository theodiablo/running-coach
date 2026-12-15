import type { ReactNode } from "react";
import { useDismissable } from "../../hooks/useDismissable";
import { ModalOverlay } from "../ModalPrimitives";
import { cx } from "./cx";

type ModalProps = {
  /** Android back / Escape / go-Home. Pass the guarded close where one exists; null for a gate that must be answered. */
  onClose: (() => void) | null;
  /** Accessible name of the dialog. */
  label: string;
  width?: "sm" | "lg";
  /** `none` for a panel with its own header bar and scrolling body. */
  padding?: "md" | "lg" | "none";
  spacing?: "tight" | "loose" | "none";
  /** Layout only (e.g. text-center). */
  className?: string;
  children: ReactNode;
};

const PAD = { md: "p-4", lg: "p-5", none: "" };
const GAP = { tight: "space-y-3", loose: "space-y-4", none: "" };

/** A centered dialog over the dimmed app: confirms, disclosures, small announcements. */
export function Modal({ onClose, label, width = "sm", padding = "md", spacing = "tight", className, children }: ModalProps) {
  useDismissable(onClose !== null, onClose ?? (() => {}));
  return (
    <ModalOverlay>
      <div role="dialog" aria-modal="true" aria-label={label}
        className={cx("w-full bg-surface border border-line rounded-2xl",
          width === "sm" ? "max-w-sm" : "max-w-lg max-h-[85vh] overflow-y-auto", PAD[padding], GAP[spacing], className)}>
        {children}
      </div>
    </ModalOverlay>
  );
}
