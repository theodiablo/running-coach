import { useTranslation } from "react-i18next";
import { ConfirmButtons } from "../ModalPrimitives";
import { Modal } from "../ui/Modal";

// Taking the training target off the list leaves the plan training for it, so it is asked first.
export function RemoveTargetConfirm({ label, onConfirm, onCancel }: { label: string; onConfirm: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal onClose={onCancel} label={t("races.removeTarget.title")} padding="lg">
      <h3 className="text-base font-bold text-fg">{t("races.removeTarget.title")}</h3>
      <p className="text-sm text-fg-subtle leading-relaxed">{t("races.removeTarget.body", { label })}</p>
      <ConfirmButtons onCancel={onCancel} onAccept={onConfirm}
        cancelLabel={t("races.removeTarget.keep")} acceptLabel={t("races.removeTarget.remove")}/>
    </Modal>
  );
}
