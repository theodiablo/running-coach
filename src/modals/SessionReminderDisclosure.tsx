import { useTranslation, Trans } from "react-i18next";
import { BellRing } from "lucide-react";
import { PermissionPrimerButtons } from "../components/ModalPrimitives";
import { Modal } from "../components/ui/Modal";

type SessionReminderDisclosureProps = { onAccept: () => void; onCancel: () => void; kind?: "session" | "stretch" };

// Prominent disclosure shown before the first notification permission prompt for
// plan-session reminders (native shell). Mirrors HrSensorDisclosure /
// BgLocationDisclosure: the user accepts in-app, then the OS dialog gates the
// actual grant. Shown once per install via SESSION_NOTIF_DISCLOSED_KEY.
export function SessionReminderDisclosure({ onAccept, onCancel, kind = "session" }: SessionReminderDisclosureProps) {
  const { t } = useTranslation();
  const stretch = kind === "stretch";
  const title = t(stretch ? "reminders.disclosure.titleStretch" : "reminders.disclosure.title");
  return (
    <Modal onClose={onCancel} label={title} width="lg" padding="none" spacing="none">
      <div className="px-4 py-3 border-b border-line flex items-center gap-2">
        <BellRing size={16} className="text-accent-fg" />
        <p className="font-semibold text-sm">{title}</p>
      </div>
      <div className="p-4 space-y-3 text-sm text-fg-subtle">
        <p><Trans i18nKey={stretch ? "reminders.disclosure.introStretch" : "reminders.disclosure.intro"} components={{ bold: <strong /> }} /></p>
        <ul className="list-disc pl-5 space-y-1 text-sm text-fg-muted">
          <li><Trans i18nKey="reminders.disclosure.bullet1" components={{ bold: <strong /> }} /></li>
          <li>{t(stretch ? "reminders.disclosure.bullet2Stretch" : "reminders.disclosure.bullet2")}</li>
          <li>{t("reminders.disclosure.bullet3")}</li>
        </ul>
        <PermissionPrimerButtons cancelLabel={t("reminders.disclosure.cancel")} acceptLabel={t("reminders.disclosure.accept")}
          onCancel={onCancel} onAccept={onAccept} />
      </div>
    </Modal>
  );
}
