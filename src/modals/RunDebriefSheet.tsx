import { useTranslation } from "react-i18next";
import { CoachAvatar } from "../components/CoachAvatar";
import { Modal } from "../components/ui/Modal";
import { Button } from "../components/ui/Button";

// The premium coach's few sentences on the run just saved. Mounted only once the text has arrived, so a
// failed request leaves nothing behind (docs/coach-agent.md, "Post-run debrief").
export function RunDebriefSheet({ text, onClose }: { text: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal onClose={onClose} label={t("coach.debrief.title")} padding="lg" spacing="loose">
      <div className="flex items-center gap-3">
        <CoachAvatar chip className="w-8 h-8" size={16}/>
        <h3 className="text-base font-semibold text-fg">{t("coach.debrief.title")}</h3>
      </div>
      <p className="text-sm text-fg leading-relaxed">{text}</p>
      <Button className="w-full" onClick={onClose}>{t("coach.debrief.close")}</Button>
    </Modal>
  );
}
