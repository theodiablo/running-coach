import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Upload, Trash2, Shield, Link2, RefreshCw, Loader, Copy, Check, ChevronRight, Users } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Field } from "../../components/ui/Field";
import { Segmented } from "../../components/ui/Segmented";
import { LANGS, setLocale, currentLang, isLangId, type LangId } from "../../i18n";
import { INPUT_CLS, LABEL_CLS, PRIVACY_URL, DISCLAIMER_URL } from "../../constants";
import { getConsent, setConsent, getCrashConsent, setCrashConsent, track } from "../../telemetry";
import { ToggleSwitch } from "../../components/ToggleSwitch";
import { ShareLinkConfirm } from "../../components/ShareLinkConfirm";
import { watchUrl } from "../../live/shareLink";
import { fetchShareLink, readCachedShareLink, rotateShareLink } from "../../live/shareLinkStore";
import { currentUserId } from "../../db";
import { emitLinkSent } from "../../live/linkSent";
import { EmailSection } from "./EmailSection";
import { PasswordSection } from "./PasswordSection";
import type { User } from "@supabase/supabase-js";
import type { SettingsState } from "../../types";

// Account: who you are and how you get in, plus the admin actions that don't
// belong anywhere else. Destructive last, as ever.
type AccountPageProps = {
  settings: SettingsState;
  saveSettings: (settings: SettingsState) => void;
  user?: User | undefined;
  onBackup: () => void;
  onRestore: () => void;
  onDeleteAccount?: (() => void) | undefined;
  showToast?: ((msg: string, type?: string) => void) | undefined;
  // The race field's public name (docs/race-field.md): its own sub-page.
  publicName?: string | null | undefined;
  onOpenPublicName?: (() => void) | undefined;
  // Level B (docs/share-link.md): the public card pages; undefined hides the row.
  onOpenSharedCards?: (() => void) | undefined;
  sharedCount?: number | null | undefined;
};

export function AccountPage({ settings, saveSettings, user, onBackup, onRestore, onDeleteAccount, showToast, publicName, onOpenPublicName, onOpenSharedCards, sharedCount }: AccountPageProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(settings.name || "");
  // Language: synced preference, falling back to whatever the UI is showing
  // (device-detected) when unset. Picking persists to the blob AND the
  // per-device rc_lang key (inside setLocale) so pre-auth screens match.
  const lang: LangId = isLangId(settings.language) ? settings.language : currentLang();
  const pickLang = (id: LangId) => {
    if (id !== settings.language) saveSettings({...settings, language: id});
    void setLocale(id);
  };
  // Auto-save on blur/Enter — no Save button.
  const commitName = () => {
    const n = name.trim();
    if (n !== (settings.name || "")) saveSettings({...settings, name: n});
  };

  // Telemetry consent (opt-in), two independent channels. The source of truth is
  // the telemetry module's per-device localStorage flags, answered first on the
  // first-run consent screen; these toggles just let the user change their mind.
  // Local state mirrors them so the switches re-render on tap.
  const [analyticsOn, setAnalyticsOn] = useState(getConsent());
  const [crashOn, setCrashOn] = useState(getCrashConsent());
  const toggleAnalytics = () => {
    const next = !analyticsOn;
    setConsent(next);
    setAnalyticsOn(next);
    if (showToast) showToast(next ? t("settings.privacy.sharingOn") : t("settings.privacy.sharingOff"));
  };
  const toggleCrash = () => {
    const next = !crashOn;
    setCrashConsent(next);
    setCrashOn(next);
    if (showToast) showToast(next ? t("settings.privacy.crashOn") : t("settings.privacy.crashOff"));
  };

  // The standing live-run share link. Read-only here except for Replace: this
  // is the surface for cutting someone off, which is rarely something you do
  // while standing at the start of a run (docs/live-sharing.md).
  const [shareToken, setShareToken] = useState<string | null>(() => readCachedShareLink(currentUserId()));
  const [replacing, setReplacing] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  useEffect(() => {
    let alive = true;
    void fetchShareLink().then((token) => { if (alive && token) setShareToken(token); });
    return () => { alive = false; };
  }, []);
  const replaceLink = async () => {
    setConfirmReplace(false);
    setReplacing(true);
    const { token, limit } = await rotateShareLink();
    setReplacing(false);
    if (token) { setShareToken(token); emitLinkSent(false); showToast?.(t("liveShare.link.replaced")); return; }
    showToast?.(t(limit ? "liveShare.link.limit" : "liveShare.link.failed"), "err");
  };
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current); }, []);
  const copyLink = async () => {
    if (!shareToken) return;
    const url = watchUrl(shareToken);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // No clipboard in this WebView: surface the raw URL rather than nothing.
      showToast?.(url);
      return;
    }
    emitLinkSent(true);
    track("live_share_link_sent", { method: "copy", from: "settings" });
    setCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopied(false), 2500);
  };

  return (
    <>
      {/* Identity */}
      <Card className="space-y-4">
        <Field id="settings-name" label={t("settings.profile.name")}>
          <input id="settings-name" type="text" maxLength={40} value={name} placeholder={t("settings.profile.name")}
            onChange={e => setName(e.target.value)} onBlur={commitName}
            onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} className={INPUT_CLS}/>
        </Field>
        {onOpenPublicName && (
          <button type="button" onClick={onOpenPublicName}
            className="w-full flex items-center gap-3 rounded-xl bg-page/50 hover:bg-page px-3 py-2.5 text-left transition-colors">
            <Users size={16} className="text-accent-fg shrink-0"/>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-fg-soft">{t("settings.publicName.title")}</span>
              <span className="block text-xs text-fg-muted truncate">{publicName === undefined ? "" : publicName || t("settings.publicName.off")}</span>
            </span>
            <ChevronRight size={16} className="text-fg-faint shrink-0"/>
          </button>
        )}
        {onOpenSharedCards && (
          <button type="button" onClick={onOpenSharedCards}
            className="w-full flex items-center gap-3 rounded-xl bg-page/50 hover:bg-page px-3 py-2.5 text-left transition-colors">
            <Link2 size={16} className="text-accent-fg shrink-0"/>
            <span className="min-w-0 flex-1 text-sm font-semibold text-fg-soft">
              {sharedCount == null ? t("settings.sharedCards.title") : t("settings.sharedCards.row", { count: sharedCount })}
            </span>
            <ChevronRight size={16} className="text-fg-faint shrink-0"/>
          </button>
        )}
        <div>
          <p className={LABEL_CLS} aria-hidden="true">{t("settings.language.label")}</p>
          <Segmented label={t("settings.language.label")} value={lang} onChange={pickLang}
            options={LANGS.map(l => ({ value: l.id, label: l.label }))}/>
        </div>
      </Card>

      {/* Sign-in credentials. Hidden entirely when the session hasn't reached us
          (defensive — App only renders the app with one). */}
      {user && (
        <Card className="space-y-3">
          <p className="text-sm font-semibold text-fg-soft">{t("settings.account.signInTitle")}</p>
          <EmailSection user={user} showToast={showToast}/>
          <PasswordSection user={user} showToast={showToast}/>
        </Card>
      )}

      {/* Privacy */}
      <Card className="space-y-3">
        <div className="flex items-center gap-2">
          <Shield size={15} className="text-accent-fg"/>
          <p className="text-sm font-semibold text-fg-soft">{t("settings.privacy.title")}</p>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-fg-soft">{t("settings.privacy.crashLabel")}</p>
            <p className="text-xs text-fg-muted">{t("settings.privacy.crashDesc")}</p>
          </div>
          <ToggleSwitch on={crashOn} onToggle={toggleCrash} label={t("settings.privacy.crashLabel")}/>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-fg-soft">{t("settings.privacy.shareLabel")}</p>
            <p className="text-xs text-fg-muted">{t("settings.privacy.shareDesc")}</p>
          </div>
          <ToggleSwitch on={analyticsOn} onToggle={toggleAnalytics} label={t("settings.privacy.shareAria")}/>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer"
            className="text-accent-fg hover:text-accent-fg-soft">
            {t("settings.privacy.policyLink")}
          </a>
          <span className="text-fg-dim">·</span>
          <a href={DISCLAIMER_URL} target="_blank" rel="noopener noreferrer"
            className="text-accent-fg hover:text-accent-fg-soft">
            {t("settings.privacy.disclaimerLink")}
          </a>
        </div>
      </Card>

      {/* Live-run share link */}
      {shareToken && (
        <Card className="space-y-3">
          <div className="flex items-center gap-2">
            <Link2 size={15} className="text-accent-fg"/>
            <p className="text-sm font-semibold text-fg-soft">{t("liveShare.link.settingsTitle")}</p>
          </div>
          <p className="font-mono text-xs text-info-fg-pale break-all">{watchUrl(shareToken).replace(/^https?:\/\//, "")}</p>
          <p className="text-xs text-fg-muted leading-snug">{t("liveShare.link.settingsDesc")}</p>
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => { void copyLink(); }}>
              {copied ? <Check size={15}/> : <Copy size={15}/>}
              {t(copied ? "liveShare.link.copied" : "liveShare.link.copy")}
            </Button>
            <Button variant="secondary" className="flex-1" onClick={() => setConfirmReplace(true)} disabled={replacing}>
              {replacing ? <Loader size={15} className="animate-spin"/> : <RefreshCw size={15}/>}
              {t("liveShare.link.replace")}
            </Button>
          </div>
        </Card>
      )}
      {confirmReplace && (
        <ShareLinkConfirm title={t("liveShare.link.replaceTitle")} body={t("liveShare.link.replaceBody")}
          acceptLabel={t("liveShare.link.replaceAccept")}
          onCancel={() => setConfirmReplace(false)} onAccept={() => { void replaceLink(); }} />
      )}

      {/* Backup & restore */}
      <Card className="space-y-3">
        <p className="text-sm font-semibold text-fg-soft">{t("settings.backup.title")}</p>
        <p className="text-xs text-fg-muted">{t("settings.backup.desc")}</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onBackup}>
            <Download size={15}/>{t("settings.backup.backupBtn")}
          </Button>
          <Button variant="secondary" onClick={onRestore}>
            <Upload size={15}/>{t("settings.backup.restoreBtn")}
          </Button>
        </div>
      </Card>

      {/* Deletion */}
      {onDeleteAccount && (
        <Card className="space-y-2">
          {/* In-app account deletion must be reachable on every platform:
              the App Store REQUIRES it for apps with account creation, and
              Play's data-deletion policy is happiest with it too. The flow
              is a plain Supabase RPC — nothing web-only about it. */}
          <Button variant="quiet-danger" fullWidth onClick={onDeleteAccount}>
            <Trash2 size={15}/>{t("settings.deleteAccount.title")}
          </Button>
        </Card>
      )}
    </>
  );
}
