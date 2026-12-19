import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { KeyRound, Loader } from "lucide-react";
import { BrandLogo } from "./components/BrandLogo";
import { supabase } from "./supabase";
import { authErrorMessage, authNoticeTone } from "./utils/authErrors";
import { passwordProblem } from "./utils/account";
import { parkAuthNotice } from "./utils/authNotice";
import { INPUT_CLS } from "./constants";
import { Button } from "./components/ui/Button";
import { Card } from "./components/ui/Card";
import { Notice } from "./components/ui/Notice";

// The other end of a password-reset link, rendered by App over everything once a recovery
// callback lands (CLAUDE.md "Auth callbacks"); the link already signed the user in. Its own
// screen: nothing here is a login, and setting a password must not wait on the store
// (app_state may still be loading or failing).
export default function ResetPasswordScreen({ email, onDone }: { email?: string | null | undefined; onDone: () => void }) {
  const { t } = useTranslation();
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; tone: "warn" | "error" } | null>(null);

  const submit = async (e: FormEvent) => {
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
        : { text: err.message || t("login.newPassword.error"), tone: "error" });
      return;
    }
    // Parked, not emitted: RunningCoach owns the only toast and mounts as this
    // screen goes away, so a live dispatch would have nowhere to land.
    parkAuthNotice("settings.account.passwordUpdated");
    onDone();
  };

  // A recovery link signs in whichever account minted it, so a crafted one can
  // land someone in an account that isn't theirs: give them a way straight out.
  const notMine = async () => {
    setBusy(true);
    await supabase.auth.signOut({ scope: "local" });
    onDone();
  };

  return (
    <div className="min-h-screen bg-page flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center justify-center gap-2 mb-6">
          <BrandLogo className="text-accent-fg" size={26} />
          <h1 className="text-xl font-bold text-fg">{t("login.brand")}</h1>
        </div>

        <Card variant="bordered" padding="lg" elevated>
          <div className="text-center space-y-3 mb-4">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-accent/15 flex items-center justify-center">
              <KeyRound className="text-accent-fg" size={24} />
            </div>
            <h2 className="text-lg font-bold text-fg">{t("login.newPassword.title")}</h2>
            {email && (
              <p className="text-sm text-fg-muted">
                {t("login.newPassword.signedInAs", { email })}{" "}
                <button type="button" onClick={notMine} disabled={busy}
                  className="text-accent-fg hover:text-accent-fg-soft underline disabled:opacity-60">
                  {t("login.newPassword.notYou")}
                </button>
              </p>
            )}
          </div>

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
            <Button type="submit" fullWidth disabled={busy}>
              {busy && <Loader size={16} className="animate-spin"/>}
              {t("login.newPassword.save")}
            </Button>
          </form>

          {/* The link already signed them in, so this screen must never be a
              trap — on the web there is no back button to escape it with. */}
          <button type="button" onClick={onDone}
            className="mt-3 w-full text-sm text-fg-muted hover:text-fg-soft underline">
            {t("login.newPassword.skip")}
          </button>
        </Card>
      </div>
    </div>
  );
}
