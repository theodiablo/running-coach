// Shared pieces for the full-screen overlay sheets (prominent disclosures, confirm-style
// nudges): backdrop/positioning and the accept/cancel button pair, so styling and
// z-index fixes land in one place.
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isIos } from "../native";
import { Button } from "./ui/Button";

type ModalOverlayProps = { children: ReactNode };
type ConfirmButtonsProps = {
  onCancel: () => void;
  onAccept: () => void;
  cancelLabel: string;
  acceptLabel: string;
};

// Full-screen dim backdrop, centered content, consistent stacking above the
// live tracker (z-50) and other in-app sheets.
export function ModalOverlay({ children }: ModalOverlayProps) {
  return (
    <div className="fixed inset-0 bg-black/70 z-[2000] flex items-center justify-center p-4 animate-overlay-fade"
      style={{ paddingTop: "calc(1rem + var(--safe-top))", paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
      <div className="w-full flex justify-center animate-scale-in">{children}</div>
    </div>
  );
}

// The cancel/accept button pair shared by every disclosure and confirm sheet.
export function ConfirmButtons({ onCancel, onAccept, cancelLabel, acceptLabel }: ConfirmButtonsProps) {
  return (
    <div className="grid grid-cols-2 gap-2 pt-1">
      <Button variant="secondary" onClick={onCancel}>{cancelLabel}</Button>
      <Button onClick={onAccept}>{acceptLabel}</Button>
    </div>
  );
}

// The buttons under a screen that explains a permission before the OS prompt. iOS gets one
// "Continue" that always leads to the prompt (App Review 5.1.1(iv): no "Allow", no way to defer);
// Android keeps the accept/decline pair Google Play's prominent disclosure needs. docs/release.md.
export function PermissionPrimerButtons({ onCancel, onAccept, cancelLabel, acceptLabel }: ConfirmButtonsProps) {
  const { t } = useTranslation();
  if (!isIos) return <ConfirmButtons onCancel={onCancel} onAccept={onAccept} cancelLabel={cancelLabel} acceptLabel={acceptLabel} />;
  return (
    <div className="pt-1">
      <Button fullWidth onClick={onAccept}>{t("common.continue")}</Button>
    </div>
  );
}
