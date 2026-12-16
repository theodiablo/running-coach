import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CloudOff, Loader } from "lucide-react";

// Shown when the user's app_state row could not be read (offline cold start, aborted
// request, PostgREST error). Falling through with an empty store would read as a new
// account, push onboarding, and the first write would replace the stored blob. The store
// stays read-only until a load succeeds (`loaded` in db.ts), so the only way forward is retry.
export function StoreLoadError({ onRetry, onSignOut }: { onRetry: () => void; onSignOut: () => void }) {
  const { t } = useTranslation();
  const [retrying, setRetrying] = useState(false);

  const retry = () => {
    setRetrying(true);
    onRetry();
  };

  return (
    <div className="fixed inset-0 z-[3000] bg-page flex items-center justify-center p-6"
      style={{ paddingTop: "calc(1.5rem + var(--safe-top))", paddingBottom: "calc(1.5rem + var(--safe-bottom))" }}>
      <div className="max-w-sm text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-accent/15 flex items-center justify-center">
          <CloudOff className="text-accent-fg" size={24} />
        </div>
        <h1 className="text-xl font-bold text-fg">{t("app.storeError.title")}</h1>
        <p className="text-sm text-fg-muted">{t("app.storeError.body")}</p>
        <button onClick={retry} disabled={retrying}
          className="w-full bg-accent hover:bg-accent-strong disabled:opacity-60 text-fg font-semibold py-3 rounded-xl transition-colors flex items-center justify-center gap-2">
          {retrying && <Loader className="animate-spin" size={16} />}
          {t("app.storeError.retry")}
        </button>
        <button onClick={onSignOut} className="text-sm text-fg-muted hover:text-fg-soft underline">
          {t("app.storeError.signOut")}
        </button>
      </div>
    </div>
  );
}
