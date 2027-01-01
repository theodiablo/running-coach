import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../components/ui/Button";
import { captchaCancelled, captchaError, captchaUrl } from "./captchaUrl";
import { captchaRequest, readCaptchaReply } from "./protocol";

export type PendingCaptcha = { resolve: (token: string) => void; reject: (err: Error) => void };

// How long a check may stay silent. Once it asks the runner something, they take their time or cancel.
const SILENT_MS = 20_000;

export function CaptchaFrame({ pending }: { pending: PendingCaptcha }) {
  const { t, i18n } = useTranslation();
  const [needsTap, setNeedsTap] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const silence = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    silence.current = setTimeout(() => pending.reject(captchaError("timeout")), SILENT_MS);
    frame.current?.scrollIntoView?.({ block: "nearest" });
    return () => clearTimeout(silence.current);
  }, [pending]);

  const ask = () => {
    const channel = new MessageChannel();
    channel.port1.onmessage = e => {
      const reply = readCaptchaReply(e.data);
      if (reply?.type === "token") pending.resolve(reply.token);
      else if (reply?.type === "error") pending.reject(captchaError(reply.code));
      else if (reply?.type === "interactive") { clearTimeout(silence.current); setNeedsTap(true); }
    };
    frame.current?.contentWindow?.postMessage(captchaRequest(i18n.language), new URL(captchaUrl()).origin, [channel.port2]);
  };

  return (
    <div className="mt-4 text-center">
      <p role="status" className="text-sm text-fg-subtle mb-2">{needsTap ? t("login.captcha.tap") : t("login.captcha.checking")}</p>
      {/* Turnstile's compact size. Never hidden: a browser throttles a frame it doesn't draw. */}
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- our own page; Turnstile's nested frame would inherit the limits */}
      <iframe ref={frame} src={captchaUrl()} title={t("login.captcha.title")} width={150} height={140} onLoad={ask}
        className="mx-auto block border-0" />
      <Button variant="ghost" fullWidth className="mt-2" onClick={() => pending.reject(captchaCancelled())}>{t("common.cancel")}</Button>
    </div>
  );
}
