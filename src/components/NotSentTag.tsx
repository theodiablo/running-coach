import { useTranslation } from "react-i18next";

export function NotSentTag() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center rounded-full border border-warn-bright/40 bg-warn-bright/10 px-2 py-0.5 text-2xs font-semibold text-warn-fg">
      {t("liveShare.link.notSent")}
    </span>
  );
}
