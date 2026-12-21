import { useState } from "react";
import { useTranslation, Trans } from "react-i18next";
import { useDismissable } from "../hooks/useDismissable";
import { Trash2, AlertTriangle } from "lucide-react";
import { supabase } from "../supabase";
import { revokeAppleGrants } from "../auth/appleSignIn";
import { deregisterGarmin } from "../imports/providers/garmin";
import { deregisterPolar } from "../imports/providers/polar";
import { deregisterSuunto } from "../imports/providers/suunto";
import { deregisterCoros } from "../imports/providers/coros";
import { clearLandingIntent } from "../utils/landingIntent";
import { forgetUnsyncedSnapshot } from "../db";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || "";

type DeleteAccountModalProps = { onSignOut: () => void; onClose: () => void };

export function DeleteAccountModal({ onSignOut, onClose }: DeleteAccountModalProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cancel is non-destructive, so back/Escape may dismiss — but never mid-delete.
  useDismissable(true, () => { if (!busy) onClose(); });

  const handleDelete = async () => {
    setBusy(true);
    setError(null);
    // Before the delete: the stored grants cascade away with the user row.
    const session = (await supabase.auth.getSession()).data.session;
    await Promise.all([revokeAppleGrants(session), deregisterGarmin(), deregisterPolar(), deregisterSuunto(), deregisterCoros()]);
    const { error: rpcError } = await supabase.rpc("delete_my_account");
    if (rpcError) {
      setError(SUPPORT_EMAIL ? t("settings.deleteAccount.errorWithEmail", { email: SUPPORT_EMAIL }) : t("settings.deleteAccount.error"));
      setBusy(false);
      return;
    }
    clearLandingIntent();
    forgetUnsyncedSnapshot();
    await supabase.auth.signOut();
    onSignOut();
  };

  return (
    <div className="fixed inset-0 bg-scrim/70 z-50 flex items-center justify-center p-4 animate-overlay-fade"
      style={{ paddingTop: "calc(1rem + var(--safe-top))", paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
      <div className="bg-surface rounded-2xl p-5 w-full max-w-sm space-y-4 animate-scale-in">
        <div className="flex items-center gap-3">
          <div className="bg-danger/20 rounded-full p-2 shrink-0">
            <AlertTriangle size={20} className="text-danger-fg"/>
          </div>
          <p className="text-base font-semibold text-fg-strong">{t("settings.deleteAccount.title")}</p>
        </div>

        <p className="text-sm text-fg-subtle">
          <Trans i18nKey="settings.deleteAccount.body" components={{ bold: <strong className="text-fg-strong" /> }} />
        </p>

        {error && <Notice tone="error">{error}</Notice>}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" onClick={handleDelete} disabled={busy}>
            {busy ? (
              <span className="animate-spin inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full"/>
            ) : (
              <><Trash2 size={14}/>{t("common.delete")}</>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
