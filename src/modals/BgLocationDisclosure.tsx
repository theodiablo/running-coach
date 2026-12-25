import { useEffect, useState } from "react";
import { useTranslation, Trans } from "react-i18next";
import { MapPin } from "lucide-react";
import { PRIVACY_URL } from "../constants";
import { isBackgroundLocationAvailable } from "../geo/background";
import { isIos } from "../native";
import { PermissionPrimerButtons } from "../components/ModalPrimitives";
import { Modal } from "../components/ui/Modal";

type BgLocationDisclosureProps = { onAccept: () => void; onCancel: () => void };

// Prominent disclosure for background location, shown BEFORE the OS prompt (Google Play
// requirement); see LiveRunTracker for once-per-install gating. The explicit step block
// (`bgSteps`, Android's three-prompt sequence) shows only where
// isBackgroundLocationAvailable(); else the "While using the app" wording.
export function BgLocationDisclosure({ onAccept, onCancel }: BgLocationDisclosureProps) {
  const { t } = useTranslation();
  const [bgSteps, setBgSteps] = useState(false);
  useEffect(() => {
    let cancelled = false;
    isBackgroundLocationAvailable().then(v => { if (!cancelled) setBgSteps(v); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return (
    <Modal onClose={onCancel} label={t("login.bgLocation.title")} width="lg" padding="none" spacing="none">
      <div className="px-4 py-3 border-b border-line flex items-center gap-2">
        <MapPin size={16} className="text-accent-fg" />
        <p className="font-semibold text-sm">{t("login.bgLocation.title")}</p>
      </div>
      <div className="p-4 space-y-3 text-sm text-fg-subtle">
        <p>
          <Trans i18nKey="login.bgLocation.body" components={{ strong: <strong /> }} />
        </p>
        <ul className="list-disc pl-5 space-y-1 text-sm text-fg-muted">
          <li><Trans i18nKey="login.bgLocation.bulletRecording" components={{ strong: <strong /> }} /></li>
          <li>{t("login.bgLocation.bulletRoute")}</li>
          <li>{t("login.bgLocation.bulletStored")}</li>
        </ul>
        {bgSteps && (
          <div className="rounded-xl bg-page/60 border border-line p-3 space-y-2">
            <p className="text-sm font-semibold text-accent-fg-soft">{t("login.bgLocation.stepsIntro")}</p>
            <ol className="list-decimal pl-5 space-y-1.5 text-sm text-fg-subtle">
              <li><Trans i18nKey="login.bgLocation.step1" components={{ strong: <strong className="text-fg" /> }} /></li>
              <li><Trans i18nKey="login.bgLocation.step2" components={{ strong: <strong className="text-fg" /> }} /></li>
              <li><Trans i18nKey="login.bgLocation.step3" components={{ strong: <strong className="text-fg" /> }} /></li>
            </ol>
          </div>
        )}
        <p className="text-sm text-fg-muted">
          <Trans
            i18nKey={bgSteps ? "login.bgLocation.privacyNoteBg" : isIos ? "login.bgLocation.privacyNoteIos" : "login.bgLocation.privacyNote"}
            components={{
              privacy: (
                <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer"
                  className="text-accent-fg underline" />
              ),
              strong: <strong />,
            }}
          />
        </p>
        <PermissionPrimerButtons cancelLabel={t("common.notNow")} acceptLabel={t("login.bgLocation.allowContinue")}
          onCancel={onCancel} onAccept={onAccept} />
      </div>
    </Modal>
  );
}
