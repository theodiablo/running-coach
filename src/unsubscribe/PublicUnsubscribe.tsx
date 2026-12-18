// The public /unsubscribe/<token> page a news email links to. A standalone leaf like src/join/PublicInvite.tsx: no
// auth, no store, nothing stored. Reading the page changes nothing (mail scanners open links); only the button does.
// main.tsx branches here BEFORE <App/> mounts. Detail: docs/email.md.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader, MailCheck, MailX } from "lucide-react";
import { BrandLogo } from "../components/BrandLogo";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { useUnlistedPage } from "../watch/unlisted";
import { postUnsubscribe, type UnsubAction, type UnsubState } from "./unsubscribeLink";

export default function PublicUnsubscribe({ token }: { token: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<UnsubState | null>(null);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useUnlistedPage(t("unsubscribe.docTitle"));

  useEffect(() => {
    let live = true;
    void postUnsubscribe(token, "status").then(s => { if (live) setState(s); });
    return () => { live = false; };
  }, [token, attempt]);

  const act = async (action: UnsubAction) => {
    setBusy(true);
    const next = await postUnsubscribe(token, action);
    setBusy(false);
    setChanged(next !== "error");
    setState(next);
  };
  const retry = () => { setState(null); setAttempt(n => n + 1); };

  return (
    <div className="fixed inset-0 bg-page text-fg-strong flex flex-col">
      <header className="flex items-center gap-2 px-4 border-b border-line-subtle text-accent"
        style={{ height: "calc(52px + var(--safe-top))", paddingTop: "var(--safe-top)" }}>
        <BrandLogo size={16} />
        <span translate="no" className="text-base font-bold text-fg-strong truncate">Running Coach</span>
      </header>
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-md mx-auto px-4 py-6 md:py-16">
          {!state ? (
            <div className="grid place-items-center py-24" role="status" aria-label={t("unsubscribe.loading")}>
              <Loader className="text-accent-fg animate-spin" size={28} />
            </div>
          ) : state === "subscribed" ? (
            <Message icon="on" title={t(changed ? "unsubscribe.resubscribed.title" : "unsubscribe.subscribed.title")}
              body={t("unsubscribe.subscribed.body")}>
              <Button fullWidth size="lg" disabled={busy} onClick={() => void act("unsubscribe")}>{t("unsubscribe.subscribed.action")}</Button>
            </Message>
          ) : state === "unsubscribed" ? (
            <Message icon="off" title={t("unsubscribe.unsubscribed.title")} body={t("unsubscribe.unsubscribed.body")}>
              <Button fullWidth variant="outline" disabled={busy} onClick={() => void act("resubscribe")}>{t("unsubscribe.unsubscribed.action")}</Button>
            </Message>
          ) : state === "gone" ? (
            <Message icon="off" title={t("unsubscribe.gone.title")} body={t("unsubscribe.gone.body")} />
          ) : (
            <Message icon="off" title={t("unsubscribe.error.title")} body={t("unsubscribe.error.body")}>
              <Button fullWidth variant="secondary" onClick={retry}>{t("unsubscribe.error.retry")}</Button>
            </Message>
          )}
        </div>
      </main>
    </div>
  );
}

function Message({ icon, title, body, children }: { icon: "on" | "off"; title: string; body: string; children?: React.ReactNode }) {
  const Icon = icon === "on" ? MailCheck : MailX;
  return (
    <Card variant="bordered" padding="lg" className="flex flex-col items-center gap-3 text-center">
      <div className="grid place-items-center w-14 h-14 rounded-full bg-raised text-fg-muted"><Icon size={26} aria-hidden /></div>
      <h1 className="text-xl font-extrabold tracking-tight">{title}</h1>
      <p className="text-sm leading-relaxed text-fg-subtle">{body}</p>
      {children && <div className="w-full mt-2">{children}</div>}
    </Card>
  );
}
