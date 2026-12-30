import { useEffect, useState } from "react";
import type { ReminderContext } from "../utils/sessionReminders";
import { useTranslation } from "react-i18next";
import { ChevronRight, LogOut, MessageSquare, Star, X } from "lucide-react";
import { useDismissable } from "../hooks/useDismissable";
import { SettingsHub } from "./settings/SettingsHub";
import { hubKey } from "./settings/hubKey";
import { SubPage } from "./settings/SubPage";
import { AccountPage } from "./settings/AccountPage";
import { IntegrationsPage } from "./settings/IntegrationsPage";
import { TrainingProfilePage } from "./settings/TrainingProfilePage";
import { HelpPage } from "./settings/HelpPage";
import { PremiumPage } from "./settings/PremiumPage";
import { PublicNamePage } from "./settings/PublicNamePage";
import { SharedCardsPage } from "./settings/SharedCardsPage";
import { HomeWidgetPage } from "./settings/HomeWidgetPage";
import { widgetSupported, type HomeWidgetInput } from "../widget/homeWidget";
import { prefetchCloudStatus } from "../imports/cloudStatus";
import { track } from "../telemetry";
import { listMyCards, shareLinksOn } from "../share/shareLinkPublish";
import type { User } from "@supabase/supabase-js";
import type { Plan, SettingsPage, SettingsState, UserContextState } from "../types";
import { Button } from "../components/ui/Button";

type SettingsModalProps = {
  canRate?: boolean | undefined;
  onRate?: (() => void) | undefined;
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
  userContext: UserContextState;
  saveUserContext: (context: UserContextState) => void;
  user?: User | undefined;
  onBackup: () => void;
  onRestore: () => void;
  onSignOut?: (() => void) | undefined;
  onDeleteAccount?: (() => void) | undefined;
  onOpenCoach?: (() => void) | undefined;
  onImportFile?: (() => void) | undefined;
  onClose: () => void;
  /** Opens the beta feedback sheet. Settings is where people look for
   *  "how do I contact them", so it is the one door discoverable without
   *  ever having noticed the floating pill. */
  onFeedback: () => void;
  showToast?: ((msg: string, type?: string) => void) | undefined;
  scanImportsNow?: (() => Promise<number>) | undefined;
  plan?: Plan | null | undefined;
  // What the home-screen widget is built from, for its page's previews.
  widgetInput?: HomeWidgetInput | undefined;
  // The reminder scheduler's inputs, for the Notifications card's preview.
  reminderCtx?: ReminderContext | undefined;
  // Open straight onto a sub-page. Every nudge that sends the user here is
  // about one specific setting (the tracker's HR prompt means Integrations,
  // the plan builder's means Training profile), and the hub menu is a dead end
  // for someone who was told to "set up" something in particular.
  initialPage?: SettingsPage | undefined;
  publicName?: string | null | undefined;
  onPublicNameSaved?: ((name: string | null) => void) | undefined;
  clearGroupNews?: ((editionId?: string) => void) | undefined;
  isPremium?: boolean | undefined;
  // Premium affordances may show for this account (feature flag).
  premiumOpen?: boolean | undefined;
  premiumUntil?: string | null | undefined;
  onRefreshPremium?: (() => Promise<string | null>) | undefined;
};

const TRACKED_PAGES = new Set(["account", "integrations", "training", "help"]);
const trackSettingsPage = (page: string, direct: boolean) => { if (TRACKED_PAGES.has(page)) track("settings_page_opened", { page, direct }); };

// Settings is a hub: the root is a menu and every control lives on a sub-page. A sub-page
// mounts on top and registers its OWN dismiss handler, so back/Escape pops one level.
// Flows that replace the whole screen (backup, restore, delete account, coach) close
// settings first; RunningCoach wires their handlers that way.
export function SettingsModal({initialPage, settings, saveSettings, userContext, saveUserContext, user, onBackup, onRestore, onSignOut, onDeleteAccount, onOpenCoach, onImportFile, onClose, onFeedback, showToast, scanImportsNow, plan, widgetInput, reminderCtx, canRate = false, onRate, publicName, onPublicNameSaved, clearGroupNews, isPremium = false, premiumOpen = false, premiumUntil = null, onRefreshPremium = async () => null}: SettingsModalProps) {
  const { t } = useTranslation();
  useDismissable(true, onClose);
  useEffect(() => { prefetchCloudStatus(); }, []);
  useEffect(() => { if (initialPage) trackSettingsPage(initialPage, true); }, [initialPage]);
  const premiumVisible = isPremium || premiumOpen;
  // A deep link to Premium is honoured only where the hub would show it.
  const [page, setPage] = useState<SettingsPage | null>(initialPage === "premium" && !premiumVisible ? null : initialPage ?? null);
  // Account's "Shared run cards (n)": shown once cards exist or the feature is on (a failed list then has no count).
  const [sharedRow, setSharedRow] = useState(false);
  const [sharedCount, setSharedCount] = useState<number | null>(null);
  const onAccount = page === "account";
  useEffect(() => {
    if (!onAccount) return;
    let alive = true;
    void Promise.all([listMyCards(), shareLinksOn()]).then(([cards, on]) => {
      if (!alive) return;
      setSharedRow(on || (cards?.length ?? 0) > 0);
      setSharedCount(cards ? cards.length : null);
    });
    return () => { alive = false; };
  }, [onAccount]);
  // Back out of a deep-linked page and settings closes: the page was reached
  // from somewhere else (a recorder's "connect a sensor"), so back belongs to
  // that caller, not to a hub menu the user never passed through.
  // Public name and Shared run cards sit under Account, so its back returns there unless it was the deep link.
  const leavePage = () => {
    if ((page === "publicName" || page === "sharedCards") && initialPage !== page) setPage("account");
    else if (initialPage) onClose();
    else setPage(null);
  };

  return (
    <div className="fixed inset-0 bg-page z-50 flex flex-col animate-slide-up">
      <header className="flex items-center justify-between px-4 border-b border-line-subtle shrink-0"
        style={{height:"calc(44px + var(--safe-top))", paddingTop:"var(--safe-top)"}}>
        <span className="text-sm font-semibold">{t("settings.title")}</span>
        <Button variant="ghost" iconOnly onClick={onClose} aria-label={t("common.close")}><X size={18}/></Button>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-lg mx-auto p-4 space-y-5" style={{paddingBottom:"calc(1rem + var(--safe-bottom))"}}>
          <SettingsHub onOpen={p => { setPage(p); trackSettingsPage(p, false); }} showPremium={premiumVisible}/>

          {/* An action, not a fourth destination — hence the rule above it and
              the hint below, rather than another chevron row. */}
          <div className="border-t border-line-subtle pt-4 space-y-1.5">
            {/* oxlint-disable-next-line local/no-raw-button -- accent-bordered feedback row */}
            <button onClick={onFeedback}
              className="w-full flex items-center gap-2 px-3.5 py-3 rounded-xl bg-surface border border-accent/40 hover:border-accent/70 transition-colors text-sm font-medium text-accent-fg-soft">
              <MessageSquare size={15}/>{t("feedback.settingsRow")}
            </button>
            <p className="text-2xs text-fg-faint px-1">{t("feedback.settingsHint")}</p>
          </div>
          {canRate && onRate && (
            // oxlint-disable-next-line local/no-raw-button -- settings footer row on a card surface
            <button onClick={onRate}
              className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl bg-surface hover:bg-raised text-left transition-colors">
              <Star size={15} className="text-accent-fg flex-shrink-0"/>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-fg-soft">{t("app.review.settingsRow")}</span>
                <span className="block text-2xs text-fg-faint">{t("app.review.settingsHint")}</span>
              </span>
              <ChevronRight size={15} className="text-fg-faint flex-shrink-0"/>
            </button>
          )}
          {onSignOut && (
            // oxlint-disable-next-line local/no-raw-button -- footer button quieter than the secondary variant
            <button onClick={onSignOut}
              className="w-full py-2.5 rounded-xl text-sm font-semibold bg-surface hover:bg-raised text-fg-soft flex items-center justify-center gap-2 transition-colors">
              <LogOut size={15}/>{t("settings.signOut")}
            </button>
          )}
        </div>
      </div>

      {/* key: a fresh mount per page so the slide-up enter animation re-fires. */}
      {page && (
        <SubPage key={page} title={t(page === "publicName" ? "settings.publicName.title" : page === "sharedCards" ? "settings.sharedCards.title" : `settings.hub.${hubKey(page)}.title`)} onBack={leavePage}>
          {page === "account" && (
            <AccountPage settings={settings} saveSettings={saveSettings} user={user}
              onBackup={onBackup} onRestore={onRestore}
              onDeleteAccount={onDeleteAccount} showToast={showToast}
              publicName={publicName} onOpenPublicName={onPublicNameSaved ? () => setPage("publicName") : undefined}
              onOpenSharedCards={sharedRow || initialPage === "sharedCards" ? () => setPage("sharedCards") : undefined} sharedCount={sharedCount}/>
          )}
          {page === "publicName" && onPublicNameSaved && (
            <PublicNamePage publicName={publicName} onSaved={onPublicNameSaved} clearGroupNews={clearGroupNews} showToast={showToast}/>
          )}
          {page === "sharedCards" && <SharedCardsPage showToast={showToast} onCount={setSharedCount}/>}
          {page === "integrations" && (
            <IntegrationsPage settings={settings} saveSettings={saveSettings}
              showToast={showToast} scanImportsNow={scanImportsNow} onImportFile={onImportFile}/>
          )}
          {page === "training" && (
            <TrainingProfilePage settings={settings} saveSettings={saveSettings}
              userContext={userContext} saveUserContext={saveUserContext} onOpenCoach={onOpenCoach} plan={plan} reminderCtx={reminderCtx}/>
          )}
          {page === "premium" && premiumVisible && (
            <PremiumPage premiumUntil={premiumUntil} onRefreshPremium={onRefreshPremium} source={initialPage === "premium" ? "teaser" : "hub"}/>
          )}
          {page === "help" && <HelpPage settings={settings}/>}
          {page === "widget" && widgetSupported && widgetInput && <HomeWidgetPage input={widgetInput}/>}
        </SubPage>
      )}
    </div>
  );
}
