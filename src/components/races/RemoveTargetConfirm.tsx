import { useTranslation } from "react-i18next";
import { useDismissable } from "../../hooks/useDismissable";
import { ConfirmButtons, ModalOverlay } from "../ModalPrimitives";

// Taking the training target off the list leaves the plan training for it, so it is asked first.
export function RemoveTargetConfirm({ label, onConfirm, onCancel }: { label: string; onConfirm: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  useDismissable(true, onCancel);
  return (
    <ModalOverlay>
      <div role="dialog" aria-modal="true" aria-label={t("races.removeTarget.title")}
        className="w-full max-w-sm bg-surface border border-line rounded-2xl p-5 space-y-3">
        <h3 className="text-base font-bold text-fg">{t("races.removeTarget.title")}</h3>
        <p className="text-sm text-fg-subtle leading-relaxed">{t("races.removeTarget.body", { label })}</p>
        <ConfirmButtons onCancel={onCancel} onAccept={onConfirm}
          cancelLabel={t("races.removeTarget.keep")} acceptLabel={t("races.removeTarget.remove")}/>
      </div>
    </ModalOverlay>
  );
}
