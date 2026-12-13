// In-DOM confirm for the share-link decisions (never window.confirm). A Modal, so
// Android back / Escape close it and go-Home can clear it. Shared by the
// recorder and Settings → Account: replacing a link is the same act in both.
import { useTranslation } from "react-i18next";
import { ConfirmButtons } from "./ModalPrimitives";
import { Modal } from "./ui/Modal";

export function ShareLinkConfirm({ title, body, acceptLabel, onCancel, onAccept }: {
  title: string; body: string; acceptLabel: string; onCancel: () => void; onAccept: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal onClose={onCancel} label={title}>
      <p className="text-sm font-semibold text-slate-100">{title}</p>
      <p className="text-xs text-fg-muted leading-snug">{body}</p>
      <ConfirmButtons cancelLabel={t("common.cancel")} acceptLabel={acceptLabel}
        onCancel={onCancel} onAccept={onAccept} />
    </Modal>
  );
}
