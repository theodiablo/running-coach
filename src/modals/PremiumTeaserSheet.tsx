// The "premium feature" sheet a free user gets instead of a premium entry point. No payment words (no purchase flow,
// App Store 3.1.1) and never asserts the viewer's tier. Reached only where `premiumOpen`. docs/monetization.md.

import { Lock } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../components/ui/Button";
import { Modal } from "../components/ui/Modal";
import { track } from "../telemetry";

type PremiumTeaserSheetProps = {
  // Which premium feature was tapped — an enum-ish slug, for the demand signal.
  feature: string;
  onClose: () => void;
  // Opens Settings › Premium; without it the sheet is information only.
  onOpenPremium?: (() => void) | undefined;
};

export function PremiumTeaserSheet({ feature, onClose, onOpenPremium }: PremiumTeaserSheetProps) {
  const { t } = useTranslation();
  // Demand signal: how many people reach for a premium feature before there is
  // anything to sell. Consent-gated inside track(); the slug is a fixed enum,
  // no free text.
  useEffect(() => { track("premium_teaser_shown", { feature }); }, [feature]);

  return (
    <Modal onClose={onClose} label={t("premium.teaser.title")} padding="lg" className="text-center">
      <div className="mx-auto w-11 h-11 rounded-full bg-accent/15 border border-accent/40 flex items-center justify-center">
        <Lock size={20} className="text-accent-fg-soft" />
      </div>
      <h3 className="text-lg font-bold text-fg">{t("premium.teaser.title")}</h3>
      {/* Per-feature copy where we have it, generic otherwise — one sheet now
          stands in for more than one entry point. */}
      <p className="text-sm text-fg-subtle leading-relaxed">
        {onOpenPremium
          ? t("premium.teaser.bodiesOpen." + feature, { defaultValue: t("premium.teaser.bodyOpen") })
          : t("premium.teaser.bodies." + feature, { defaultValue: t("premium.teaser.body") })}
      </p>
      {onOpenPremium && <Button fullWidth onClick={onOpenPremium}>{t("premium.teaser.see")}</Button>}
      <Button variant={onOpenPremium ? "ghost" : "primary"} fullWidth onClick={onClose}>{t("premium.teaser.ok")}</Button>
    </Modal>
  );
}
