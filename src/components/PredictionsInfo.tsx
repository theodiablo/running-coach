import { useTranslation, Trans } from "react-i18next";
import { InfoButton, InfoSection } from "./InfoButton";

// "ⓘ info" affordance + panel explaining how race predictions are computed.
// Mirrors the maths in utils/predictions.js. Its body is
// also shown in Settings → Help & FAQ.
export function PredictionsInfoBody() {
  const { t } = useTranslation();
  return (
    <>
      <p className="text-fg-subtle text-sm">
        {t("progress.predictions.info.intro")}
      </p>

      <InfoSection title={t("progress.predictions.info.riegelTitle")}>
        <p>
          {t("progress.predictions.info.riegelP1")}
        </p>
        <p className="font-mono text-fg-subtle text-2xs bg-page/60 rounded-lg p-2">
          <Trans i18nKey="progress.predictions.info.riegelFormula" components={[<sup/>]}/>
        </p>
        <p>
          <Trans i18nKey="progress.predictions.info.riegelP2" components={[<span className="text-fg-subtle"/>]}/>
        </p>
      </InfoSection>

      <InfoSection title={t("progress.predictions.info.bestTitle")} accent="text-accent-fg">
        <p>
          <Trans i18nKey="progress.predictions.info.bestBody" components={[<span className="text-accent-fg-soft"/>]}/>
        </p>
      </InfoSection>

      <InfoSection title={t("progress.predictions.info.hrTitle")} accent="text-info-bright">
        <p>
          <Trans i18nKey="progress.predictions.info.hrP1" components={[<span className="text-info-fg"/>]}/>
        </p>
        <p>
          {t("progress.predictions.info.hrP2")}
        </p>
      </InfoSection>

      <InfoSection title={t("progress.predictions.info.elevTitle")} accent="text-ok-bright">
        <p>
          <Trans i18nKey="progress.predictions.info.elevBody" components={[<span className="text-accent-fg-soft"/>]}/>
        </p>
      </InfoSection>

      <p className="text-fg-faint text-xs">
        {t("progress.predictions.info.footer")}
      </p>
    </>
  );
}

export function PredictionsInfo() {
  const { t } = useTranslation();
  return (
    <InfoButton topic="predictions" title={t("progress.predictions.info.title")} label={t("progress.predictions.info.label")}>
      <PredictionsInfoBody/>
    </InfoButton>
  );
}
