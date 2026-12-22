import { useCallback, useEffect, useState } from "react";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Notice } from "../components/ui/Notice";
import { cx } from "../components/ui/cx";
import { dismissTop } from "../utils/backDismiss";
import { call, type ApiError } from "./api";
import { supabase } from "./client";
import { Mfa } from "./Mfa";
import { SignIn } from "./SignIn";
import { AuthFailure, toApiError } from "./useLoad";
import { Analytics } from "./views/Analytics";
import { Audit } from "./views/Audit";
import { Links } from "./views/Links";
import { Races } from "./views/Races";
import { Reports } from "./views/Reports";
import { Today } from "./views/Today";

type Stage = "loading" | "signedOut" | "mfa" | "ready" | "denied" | "error";

const TABS = [
  { id: "today", label: "Today" },
  { id: "stats", label: "Stats" },
  { id: "races", label: "Races" },
  { id: "reports", label: "Reports" },
  { id: "links", label: "Logs and jobs" },
  { id: "audit", label: "Audit" },
] as const;
export type TabId = (typeof TABS)[number]["id"];

const tabFromHash = (): TabId => TABS.find((t) => `#${t.id}` === window.location.hash)?.id ?? "today";

export function AdminApp() {
  const [stage, setStage] = useState<Stage>("loading");
  const [tab, setTab] = useState<TabId>(tabFromHash);

  // Where a session stands: no authenticator code yet, refused by the server, or in.
  const evaluate = useCallback(async () => {
    const { data: s } = await supabase.auth.getSession();
    if (!s.session) { setStage("signedOut"); return; }
    // The server decides first: only an account it knows as an admin is offered the authenticator step.
    try {
      await call("session");
      setStage("ready");
    } catch (err) {
      const code = toApiError(err).code;
      setStage(code === "mfa_required" || code === "mfa_stale" ? "mfa" : code === "forbidden" ? "denied" : "error");
    }
  }, []);

  useEffect(() => {
    // Deferred: supabase-js deadlocks when its own methods are called inside this callback.
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "SIGNED_OUT") setTimeout(() => { void evaluate(); }, 0);
    });
    return () => data.subscription.unsubscribe();
  }, [evaluate]);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && dismissTop()) e.preventDefault(); };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("hashchange", onHash); window.removeEventListener("keydown", onKey); };
  }, []);

  // This device only: a global sign-out would also end the app's sessions on the phone.
  const signOut = useCallback(() => { void supabase.auth.signOut({ scope: "local" }); }, []);

  const onAuthFailure = useCallback((err: ApiError) => {
    setStage(err.code === "forbidden" ? "denied" : err.code === "signed_out" ? "signedOut" : "mfa");
  }, []);

  if (stage !== "ready") {
    return (
      <main className="min-h-screen bg-page text-fg flex items-center justify-center p-4">
        {stage === "loading" && <p className="text-sm text-fg-muted" role="status">Loading…</p>}
        {stage === "signedOut" && <SignIn />}
        {stage === "mfa" && <Mfa onDone={() => { setStage("loading"); void evaluate(); }} onSignOut={signOut} />}
        {(stage === "denied" || stage === "error") && (
          <Card variant="bordered" padding="lg" className="w-full max-w-sm space-y-4">
            <Notice tone={stage === "denied" ? "error" : "warn"} live>
              {stage === "denied" ? "This account cannot open the admin panel." : "The server could not be reached."}
            </Notice>
            {stage === "error" && <Button fullWidth onClick={() => { setStage("loading"); void evaluate(); }}>Try again</Button>}
            <Button variant="ghost" fullWidth onClick={signOut}>Sign out</Button>
          </Card>
        )}
      </main>
    );
  }

  return (
    <AuthFailure.Provider value={onAuthFailure}>
      <div className="min-h-screen bg-page text-fg">
        <header className="border-b border-line bg-surface">
          <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <span className="font-semibold">Running Coach admin</span>
            <Button variant="ghost" size="sm" onClick={signOut}>Sign out</Button>
          </div>
          <nav aria-label="Sections" className="max-w-5xl mx-auto px-2 flex gap-1 overflow-x-auto">
            {TABS.map((t) => (
              <a key={t.id} href={`#${t.id}`} aria-current={t.id === tab ? "page" : undefined}
                className={cx("px-3 py-2 text-sm whitespace-nowrap border-b-2 transition-colors",
                  t.id === tab ? "border-accent text-fg font-semibold" : "border-transparent text-fg-muted hover:text-fg")}>
                {t.label}
              </a>
            ))}
          </nav>
        </header>
        <main className="max-w-5xl mx-auto px-4 py-6 space-y-6">
          {tab === "today" && <Today />}
          {tab === "stats" && <Analytics />}
          {tab === "races" && <Races />}
          {tab === "reports" && <Reports />}
          {tab === "links" && <Links />}
          {tab === "audit" && <Audit />}
        </main>
      </div>
    </AuthFailure.Provider>
  );
}
