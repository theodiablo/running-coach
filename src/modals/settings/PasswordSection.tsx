import { useState } from "react";
import { useTranslation } from "react-i18next";
import { KeyRound, Loader } from "lucide-react";
import { supabase } from "../../supabase";
import { INPUT_CLS } from "../../constants";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { authErrorMessage, authNoticeTone } from "../../utils/authErrors";
import { passwordProblem, hasEmailIdentity, socialProviderName } from "../../utils/account";
import type { User } from "@supabase/supabase-js";
import { TextButton } from "../../components/ui/TextButton";

export function PasswordSection({ user, showToast }: { user: User; showToast?: ((msg: string, type?: string) => void) | undefined }) {
  const { t } = useTranslation();
  const hasPassword = hasEmailIdentity(user);
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; tone: "warn" | "error" } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(pw, confirm);
    if (problem) {
      setError({ text: t(problem === "mismatch" ? "settings.account.passwordMismatch" : "settings.account.passwordRules"), tone: "error" });
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (err) {
      const mapped = authErrorMessage(err);
      setError(mapped
        ? { text: t(mapped.key, mapped.vars ?? {}), tone: authNoticeTone(mapped.tone) }
        : { text: err.message || t("settings.account.passwordError"), tone: "error" });
      return;
    }
    setOpen(false);
    setPw("");
    setConfirm("");
    showToast?.(t("settings.account.passwordUpdated"));
  };

  return (
    <div className="space-y-2 pt-3 border-t border-line/60">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <KeyRound size={16} className="text-accent-fg shrink-0"/>
          <div className="min-w-0">
            <p className="text-sm text-fg-soft">{t("settings.account.passwordLabel")}</p>
            {!hasPassword && <p className="text-xs text-fg-faint">{t("settings.account.passwordSetDesc", { provider: socialProviderName(user) })}</p>}
          </div>
        </div>
        {/* See the matching note in EmailSection: "Change" appears twice on
            this page, so the accessible name says which. */}
        <TextButton size="xs" underline={false} className="shrink-0" onClick={() => { setOpen(o => !o); setError(null); }}
          aria-label={open ? t("settings.account.passwordCancelAria") : (hasPassword ? t("settings.account.passwordChangeAria") : t("settings.account.passwordSet"))}
          >
          {open ? t("common.cancel") : (hasPassword ? t("settings.account.passwordChange") : t("settings.account.passwordSet"))}
        </TextButton>
      </div>

      {open && (
        <form onSubmit={submit} className="space-y-2">
          <input type="password" required value={pw} autoComplete="new-password"
            placeholder={t("settings.account.passwordNew")} aria-label={t("settings.account.passwordNew")}
            onChange={e => setPw(e.target.value)} className={INPUT_CLS}/>
          <input type="password" required value={confirm} autoComplete="new-password"
            placeholder={t("settings.account.passwordConfirm")} aria-label={t("settings.account.passwordConfirm")}
            onChange={e => setConfirm(e.target.value)} className={INPUT_CLS}/>
          {/* The rules double as the error for a weak password, so show them
              once: as quiet helper text, or as the error pill. */}
          {error
            ? <Notice tone={error.tone}>{error.text}</Notice>
            : <p className="text-xs text-fg-faint">{t("settings.account.passwordRules")}</p>}
          <Button type="submit" variant="secondary" fullWidth disabled={busy}>
            {busy && <Loader size={15} className="animate-spin"/>}
            {hasPassword ? t("settings.account.passwordChange") : t("settings.account.passwordSet")}
          </Button>
        </form>
      )}
    </div>
  );
}
