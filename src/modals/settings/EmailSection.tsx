import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Mail, Loader } from "lucide-react";
import { supabase, authRedirectTo } from "../../supabase";
import { authErrorMessage, authNoticeTone } from "../../utils/authErrors";
import { INPUT_CLS } from "../../constants";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import type { User } from "@supabase/supabase-js";

// Change the account email: one link to the new address only (double_confirm_changes is off),
// the old address gets a notification. `user.new_email` marks it pending server-side. The link
// opens in the NEW inbox, often another device, so re-read on mount (the cached `user` would
// keep the note up forever). Google accounts work: the identity matches on provider `sub`.
export function EmailSection({ user, showToast }: { user: User; showToast?: ((msg: string, type?: string) => void) | undefined }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  // Amber, not red, when nothing actually failed: a mailer cooldown means the
  // link is already on its way.
  const [error, setError] = useState<{ text: string; tone: "error" | "info" } | null>(null);
  const [sent, setSent] = useState(false);
  const [checking, setChecking] = useState(false);

  // refreshSession re-reads the user and emits an auth event, so the session App
  // holds updates and `user.new_email` here clears itself once the link is open.
  const recheck = async () => {
    setChecking(true);
    try { await supabase.auth.refreshSession(); } catch { /* offline — the note just stays */ }
    setChecking(false);
  };
  const rechecked = useRef(false);
  useEffect(() => {
    if (!user.new_email || rechecked.current) return;
    rechecked.current = true;
    void recheck();
  }, [user.new_email]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = email.trim();
    if (!next || next === user.email) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser(
      { email: next }, { emailRedirectTo: authRedirectTo() });
    setBusy(false);
    if (err) {
      // The default mailer allows a couple of emails an hour; that limit is by
      // far the likeliest failure here, so name it (and the wait it gives us)
      // instead of showing the raw "email rate limit exceeded".
      const mapped = authErrorMessage(err);
      setError(mapped
        ? { text: t(mapped.key, mapped.vars ?? {}), tone: mapped.tone }
        : { text: err.message || t("settings.account.emailError"), tone: "error" });
      return;
    }
    setSent(true);
    setOpen(false);
    setEmail("");
    showToast?.(t("settings.account.emailSentToast"));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Mail size={16} className="text-accent-fg shrink-0"/>
          <div className="min-w-0">
            <p className="text-sm text-fg-soft">{t("settings.account.emailLabel")}</p>
            <p className="text-xs text-fg-faint truncate">{user.email}</p>
          </div>
        </div>
        {/* The visible word alone ("Change") repeats on the password row below,
            so the accessible name spells out which one this is. */}
        <button type="button" onClick={() => { setOpen(o => !o); setError(null); setSent(false); }}
          aria-label={open ? t("settings.account.emailCancelAria") : t("settings.account.emailChangeAria")}
          className="text-xs text-fg-muted hover:text-fg-soft shrink-0">
          {open ? t("common.cancel") : t("settings.account.emailChange")}
        </button>
      </div>

      {user.new_email && (
        <Notice tone="warn">
          <div className="space-y-1.5">
            <p>{t("settings.account.emailPending", { email: user.new_email })}</p>
            <button type="button" onClick={() => { void recheck(); }} disabled={checking}
              className="flex items-center gap-1.5 text-warn-fg hover:text-warn-fg-pale disabled:opacity-50">
              {checking && <Loader size={12} className="animate-spin"/>}
              {t("settings.account.emailPendingCheck")}
            </button>
          </div>
        </Notice>
      )}

      {sent && !user.new_email && (
        <Notice tone="success">{t("settings.account.emailSent")}</Notice>
      )}

      {open && (
        <form onSubmit={submit} className="space-y-2">
          <input type="email" required value={email} autoComplete="email"
            placeholder={t("settings.account.emailNew")} aria-label={t("settings.account.emailNew")}
            onChange={e => setEmail(e.target.value)} className={INPUT_CLS}/>
          {error && <Notice tone={authNoticeTone(error.tone)}>{error.text}</Notice>}
          <Button type="submit" variant="secondary" fullWidth disabled={busy}>
            {busy && <Loader size={15} className="animate-spin"/>}
            {t("settings.account.emailSubmit")}
          </Button>
          <p className="text-xs text-fg-faint">{t("settings.account.emailConfirmNote")}</p>
        </form>
      )}
    </div>
  );
}
