// The public /join/:token page: what a runner sees opening a group invite, with or without an
// account. A standalone leaf like src/watch/PublicWatch.tsx: no src/supabase.ts, no auth, no store,
// and nothing stored on the device until a button is tapped. The token IS the capability; main.tsx
// branches here BEFORE <App/> mounts. Detail: docs/race-group.md.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Loader, Users } from "lucide-react";
import { BrandLogo } from "../components/BrandLogo";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { fetchInvitePreview, type InvitePreview, type InviteResult } from "../raceGroupInvite";
import { captureJoinIntent, type LandingAuth } from "../utils/landingIntent";
import { fmt } from "../utils/format";
import { useUnlistedPage } from "../watch/unlisted";

const goToApp = () => window.location.assign(import.meta.env.BASE_URL);

// Only the first read asks to be counted as an open (the weekly counter, docs/race-group.md).
function useInvite(token: string) {
  const [result, setResult] = useState<InviteResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void fetchInvitePreview(token, { open: attempt === 0 }).then(r => { if (live) setResult(r); });
    return () => { live = false; };
  }, [token, attempt]);
  const retry = () => { setResult(null); setAttempt(n => n + 1); };
  return { result, retry };
}

export default function PublicInvite({ token }: { token: string }) {
  const { t } = useTranslation();
  const { result, retry } = useInvite(token);
  useUnlistedPage(t("groupInvite.docTitle"));

  return (
    <div className="fixed inset-0 bg-page text-fg-strong flex flex-col">
      <header className="flex items-center gap-2 px-4 border-b border-line-subtle text-accent"
        style={{ height: "calc(52px + var(--safe-top))", paddingTop: "var(--safe-top)" }}>
        <BrandLogo size={16} />
        <span translate="no" className="text-base font-bold text-fg-strong truncate">Running Coach</span>
      </header>
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-md mx-auto px-4 py-6 md:py-16">
          {!result ? (
            <div className="grid place-items-center py-24" role="status" aria-label={t("groupInvite.loading")}>
              <Loader className="text-accent-fg animate-spin" size={28} />
            </div>
          ) : result.kind === "preview" ? (
            <Invite token={token} preview={result.preview} />
          ) : result.kind === "gone" ? (
            <Message title={t("groupInvite.goneTitle")} body={t("groupInvite.gone")}>
              <Button fullWidth variant="secondary" onClick={goToApp}>{t("groupInvite.open")}</Button>
            </Message>
          ) : (
            <Message title={t("groupInvite.error.title")} body={t("groupInvite.error.hint")}>
              <Button fullWidth variant="secondary" onClick={retry}>{t("groupInvite.retry")}</Button>
            </Message>
          )}
        </div>
      </main>
    </div>
  );
}

function Message({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <Card variant="bordered" padding="lg" className="flex flex-col items-center gap-3 text-center">
      <div className="grid place-items-center w-14 h-14 rounded-full bg-raised text-fg-muted"><Users size={26} aria-hidden /></div>
      <h1 className="text-xl font-extrabold tracking-tight">{title}</h1>
      <p className="text-sm leading-relaxed text-fg-subtle">{body}</p>
      <div className="w-full mt-2">{children}</div>
    </Card>
  );
}

function Invite({ token, preview }: { token: string; preview: InvitePreview }) {
  const { t } = useTranslation();
  const { race, inviter, count, state } = preview;
  const [unsaved, setUnsaved] = useState(false);
  const others = count - 1;
  const facts = [fmt.date(race.date), race.distanceKm ? `${fmt.km(race.distanceKm)} km` : "", race.city ?? ""].filter(Boolean).join(" · ");

  if (state === "full") {
    return (
      <Message title={t("groupInvite.full.title")} body={t("groupInvite.full.body", { name: inviter, race: race.name })}>
        <Button fullWidth variant="secondary" onClick={goToApp}>{t("groupInvite.open")}</Button>
      </Message>
    );
  }

  // Storage is written here, on the tap, and nowhere else (docs/race-group.md).
  const choose = (auth: LandingAuth) => {
    if (captureJoinIntent({ token, editionId: preview.editionId, auth })) goToApp();
    else setUnsaved(true);
  };

  if (unsaved) {
    return (
      <Message title={t("groupInvite.title", { name: inviter })} body={t("groupInvite.storageBlocked")}>
        <Button fullWidth onClick={goToApp}>{t("groupInvite.storageContinue")}</Button>
      </Message>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card variant="bordered" padding="lg" className="flex flex-col items-center gap-3 text-center">
        <div className="grid place-items-center w-14 h-14 rounded-full bg-accent/15 text-accent-fg"><Users size={26} aria-hidden /></div>
        <h1 className="text-xl font-extrabold leading-tight tracking-tight">{t("groupInvite.title", { name: inviter })}</h1>
        <div className="w-full rounded-xl bg-page/50 px-4 py-3">
          <p className="text-lg font-bold leading-snug break-words">{race.name}</p>
          {facts && <p className="mt-0.5 text-sm text-fg-muted">{facts}</p>}
        </div>
        <p className="text-sm text-fg-subtle">
          {others > 0 ? t("groupInvite.count", { count: others, name: inviter }) : t("groupInvite.solo", { name: inviter })}
        </p>
        <ul className="w-full flex flex-col gap-2 text-left text-sm text-fg-soft">
          {(["plan", "group", "live"] as const).map(k => (
            <li key={k} className="flex items-start gap-2.5">
              <Check size={16} className="mt-0.5 shrink-0 text-accent-fg" aria-hidden />
              <span>{t(`groupInvite.benefits.${k}`)}</span>
            </li>
          ))}
        </ul>
        <div className="w-full mt-1 flex flex-col gap-2">
          <Button fullWidth size="lg" onClick={() => choose("signup")}>{t("groupInvite.createAccount")}</Button>
          <Button fullWidth size="lg" variant="outline" onClick={() => choose("signin")}>{t("groupInvite.haveAccount")}</Button>
        </div>
      </Card>
      <p className="px-2 text-xs leading-relaxed text-fg-muted text-center">{t("groupInvite.foot")}</p>
    </div>
  );
}
