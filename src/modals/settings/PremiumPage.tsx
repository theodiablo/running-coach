import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { CalendarCheck, ChartColumn, Loader, MessagesSquare, Route, Sparkles, Timer, type LucideIcon } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Notice } from "../../components/ui/Notice";
import { RadioTile } from "../../components/ui/RadioTile";
import { Tag } from "../../components/ui/Tag";
import { APPLE_EULA_URL, DISCLAIMER_URL, PRIVACY_URL } from "../../constants";
import { billingAvailable, getPlans, openManage, purchase, restore, type BillingErrorKind, type BillingPlan, type PlanId } from "../../billing";
import { isIos, isNative } from "../../native";
import { isPremiumActive, requestPremiumSync } from "../../premium";
import { track } from "../../telemetry";
import { fmt, ymd } from "../../utils/format";
import { tidyPrice, yearlySavingPct } from "../../utils/planSaving";
import { TextButton } from "../../components/ui/TextButton";

// Settings › Premium: the one door of the no-nag contract (docs/monetization.md). The page never
// grants premium: after a purchase it asks the server to re-read the store (premium-sync) and polls profiles.premium_until.
export const ACTIVATE_POLL_MS = 3000;
export const ACTIVATE_TRIES = 20;

const FEATURES: readonly { key: string; Icon: LucideIcon }[] = [
  { key: "review", Icon: CalendarCheck }, { key: "coach", Icon: MessagesSquare }, { key: "compare", Icon: ChartColumn },
  { key: "pacing", Icon: Timer }, { key: "routes", Icon: Route },
];
const riseAfter = (i: number) => ({ "--rise-delay": `${i * 70}ms` }) as CSSProperties;
const LINK = "text-accent-fg hover:text-accent-fg-soft";

type PremiumPageProps = {
  premiumUntil: string | null;
  /** Re-reads premium_until and resolves with the fresh value (App.tsx owns the fetch). */
  onRefreshPremium: () => Promise<string | null>;
  /** Where the runner came from, for the one analytics event. */
  source: "hub" | "teaser";
};

type Phase = "idle" | "buying" | "activating" | "slow";

export function PremiumPage({ premiumUntil, onRefreshPremium, source }: PremiumPageProps) {
  const { t } = useTranslation();
  const available = billingAvailable();
  const [freshUntil, setFreshUntil] = useState<string | null>(null);
  const premium = isPremiumActive(premiumUntil) || isPremiumActive(freshUntil);
  const until = isPremiumActive(freshUntil) ? freshUntil : premiumUntil;

  const [plans, setPlans] = useState<BillingPlan[] | null>(null);
  const [plansFailed, setPlansFailed] = useState<BillingErrorKind | null>(null);
  const [loadNonce, setLoadNonce] = useState(0);
  const [plan, setPlan] = useState<PlanId>("annual");
  const [phase, setPhase] = useState<Phase>("idle");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<BillingErrorKind | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<"none" | "found" | null>(null);
  const alive = useRef(true);
  const refresh = useRef(onRefreshPremium);
  useEffect(() => { refresh.current = onRefreshPremium; });
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { track("premium_page_opened", { source }); }, [source]);
  // A runner who bought and backed out mid-activation reopens to the fresh entitlement.
  useEffect(() => { void refresh.current(); }, []);

  useEffect(() => {
    if (!available || premium) return;
    let live = true;
    void getPlans().then(res => {
      if (!live) return;
      if (Array.isArray(res)) { setPlans(res); setPlansFailed(null); if (!res.some(p => p.id === "annual")) setPlan("monthly"); }
      else setPlansFailed(res.error);
    });
    return () => { live = false; };
  }, [available, premium, loadNonce]);

  // Polls the entitlement for ~60 s: the store webhook lags the purchase.
  const waitForActivation = async (planId: PlanId | "none") => {
    setPhase("activating");
    for (let i = 0; i < ACTIVATE_TRIES; i++) {
      // Ask for a server re-read at the start and halfway: the webhook may be late or lost.
      if (i === 0 || i === ACTIVATE_TRIES / 2) await requestPremiumSync();
      if (!alive.current) return;
      const v = await refresh.current();
      if (!alive.current) return;
      if (isPremiumActive(v)) {
        setFreshUntil(v); setPhase("idle");
        if (planId !== "none") track("purchase_completed", { plan: planId });
        return;
      }
      await new Promise(r => setTimeout(r, ACTIVATE_POLL_MS));
      if (!alive.current) return;
    }
    setPhase("slow");
    track("purchase_failed", { plan: planId, stage: "activation" });
  };

  const subscribe = async () => {
    if (phase !== "idle") return;
    setError(null); setPending(false); setRestoreMsg(null); setPhase("buying");
    track("purchase_started", { plan });
    const res = await purchase(plan);
    if (!alive.current) return;
    if (res === "purchased") { await waitForActivation(plan); return; }
    setPhase("idle");
    if (res === "cancelled") track("purchase_cancelled", { plan });
    else if (res === "pending") setPending(true);
    else { setError(res.error); track("purchase_failed", { plan, stage: "purchase" }); }
  };

  const doRestore = async () => {
    if (restoring || phase !== "idle") return;
    setRestoring(true); setError(null); setPending(false); setRestoreMsg(null);
    const res = await restore();
    if (!alive.current) return;
    setRestoring(false);
    if ("error" in res) { setError(res.error); track("purchase_failed", { plan: "none", stage: "restore" }); return; }
    track("purchase_restored", { found: res.found });
    if (res.found) { setRestoreMsg("found"); await waitForActivation("none"); } else setRestoreMsg("none");
  };

  const manage = async () => {
    if (!(await openManage())) setError("unavailable");
  };

  const store = isIos ? t("premium.page.storeApple") : t("premium.page.storeGoogle");
  const features = (
    <>
      <Card variant="hero" padding="lg" className="flex items-center gap-4 animate-rise">
        <span className="shrink-0 size-12 rounded-2xl bg-accent/15 text-accent-fg flex items-center justify-center">
          <Sparkles size={24} aria-hidden="true" className="animate-twinkle"/>
        </span>
        <div className="min-w-0">
          <p className="text-lg font-bold text-fg">{t("premium.page.hero.title")}</p>
          <p className="text-sm text-fg-subtle mt-0.5">{t("premium.page.hero.body")}</p>
        </div>
      </Card>
      <Card className="space-y-4">
        <p className="text-sm font-semibold text-fg-soft">{t("premium.page.featuresTitle")}</p>
        <ul className="space-y-3.5">
          {FEATURES.map(({ key, Icon }, i) => (
            <li key={key} className="flex gap-3 animate-rise" style={riseAfter(i + 1)}>
              <span className="shrink-0 size-9 rounded-xl bg-accent/10 text-accent-fg flex items-center justify-center">
                <Icon size={18} aria-hidden="true"/>
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-fg">{t(`premium.page.features.${key}.title`)}</p>
                <p className="text-xs text-fg-muted mt-0.5">{t(`premium.page.features.${key}.body`)}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-fg-muted border-t border-line pt-3">{t("premium.page.stillFree")}</p>
      </Card>
    </>
  );

  if (premium) {
    const lifetime = !!until && new Date(until).getUTCFullYear() >= 2099; // comps carry no store subscription
    return (
      <div className="space-y-5">
        <Card className="space-y-1.5">
          <p className="text-base font-bold text-fg">{t("premium.page.youArePremium")}</p>
          {until && <p className="text-sm text-fg-subtle">{lifetime ? t("premium.page.activeNoDate") : t("premium.page.until", { date: fmt.date(ymd(new Date(until))) })}</p>}
          {!lifetime && <p className="text-xs text-fg-muted">{available ? t("premium.page.renewsUnlessCancelled", { store }) : t("premium.page.manageInApp")}</p>}
        </Card>
        {error && <Notice tone="error" live>{t("premium.page.errors.manage")}</Notice>}
        {available && <Button variant="secondary" fullWidth onClick={manage}>{t("premium.page.manage")}</Button>}
      </div>
    );
  }

  if (!available) {
    return (
      <div className="space-y-5">
        <Notice tone="info">{t(isNative ? "premium.page.errors.notYet" : "premium.page.appOnly")}</Notice>
        {features}
      </div>
    );
  }

  const chosen = plans?.find(p => p.id === plan);
  const saving = plans ? yearlySavingPct(plans) : null;
  const busy = phase === "buying" || phase === "activating" || restoring;
  const priceLine = (p: BillingPlan) => t(p.period === "year" ? "premium.page.perYear" : "premium.page.perMonth", { price: tidyPrice(p.priceText) });

  return (
    <div className="space-y-5">
      {features}

      {phase === "activating" && (
        <Notice tone="info" live icon={<Loader size={14} className="animate-spin" aria-hidden="true"/>}>
          {t("premium.page.activating")}
        </Notice>
      )}
      {phase === "slow" && (
        <Notice tone="info" live>
          <p>{t("premium.page.slow")}</p>
          <TextButton tone="accent" strong underline={false} className="mt-1.5" onClick={() => void waitForActivation("none")}>
            {t("premium.page.checkAgain")}
          </TextButton>
        </Notice>
      )}
      {pending && <Notice tone="info" live>{t("premium.page.pending")}</Notice>}
      {error && <Notice tone="error" live>{t(`premium.page.errors.${error}`)}</Notice>}
      {restoreMsg === "none" && <Notice tone="info" live>{t("premium.page.restoreNone")}</Notice>}

      {plansFailed === "unavailable" ? (
        <Notice tone="info" live>{t("premium.page.errors.notYet")}</Notice>
      ) : plansFailed ? (
        <Notice tone="warn" live>
          <p>{t("premium.page.errors.plans")}</p>
          <TextButton tone="accent" strong underline={false} className="mt-1.5" onClick={() => { setPlansFailed(null); setLoadNonce(n => n + 1); }}>
            {t("premium.page.retry")}
          </TextButton>
        </Notice>
      ) : !plans ? (
        <p role="status" className="text-sm text-fg-muted">{t("premium.page.loadingPlans")}</p>
      ) : (
        <div className="space-y-3">
          <div role="radiogroup" aria-label={t("premium.page.planLabel")} className="space-y-2">
            {plans.map(p => (
              <RadioTile key={p.id} checked={plan === p.id} onClick={() => setPlan(p.id)} center={false} className="w-full"
                title={(
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="flex items-center gap-2 text-base">
                      {t(`premium.page.plan.${p.id}`)}
                      {p.id === "annual" && saving !== null && <Tag tone="solid" size="md" className="animate-pop-late">{t("premium.page.save", { pct: saving })}</Tag>}
                    </span>
                    <span className="text-fg">{priceLine(p)}</span>
                  </span>
                )}
                {...(p.pricePerMonthText && { description: t("premium.page.perMonthEquivalent", { price: tidyPrice(p.pricePerMonthText) }) })}/>
            ))}
          </div>
          {chosen?.intro && (
            <p className="text-xs text-fg-muted px-1">{chosen.intro.free
              ? t(`premium.page.trial.${chosen.intro.unit}`, { count: chosen.intro.count })
              : t("premium.page.introPrice", { price: tidyPrice(chosen.intro.priceText) })}</p>
          )}
          <Button fullWidth size="lg" onClick={subscribe} disabled={busy || !chosen}>
            {phase === "buying" ? t("premium.page.waitingStore") : t("premium.page.subscribe")}
          </Button>
          <p className="text-2xs text-fg-faint leading-relaxed">
            {chosen ? t("premium.page.autoRenew", { plan: priceLine(chosen), store }) : ""}
            {chosen && isIos ? ` ${t("premium.page.autoRenewApple")}` : ""}
          </p>
        </div>
      )}

      <div className="flex flex-col items-center gap-2 text-xs">
        <Button variant="ghost" size="sm" onClick={doRestore} disabled={busy}>
          {restoring ? t("premium.page.restoring") : t("premium.page.restore")}
        </Button>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <a href={isIos ? APPLE_EULA_URL : DISCLAIMER_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
            {t(isIos ? "premium.page.terms" : "premium.page.disclaimer")}
          </a>
          <span className="text-fg-dim">·</span>
          <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className={LINK}>{t("premium.page.privacy")}</a>
        </div>
      </div>
    </div>
  );
}
