import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { captchaError, captchaUrl } from "./captchaUrl";
import { captchaRequest, readCaptchaReply } from "./protocol";

export type PendingCaptcha = { resolve: (token: string) => void; reject: (err: Error) => void };

// How long a check may stay silent. Once it asks the runner something, it has its own timeout.
const SILENT_MS = 20_000;

export function CaptchaFrame({ pending }: { pending: PendingCaptcha }) {
  const { t, i18n } = useTranslation();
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
      else if (reply?.type === "interactive") clearTimeout(silence.current);
    };
    frame.current?.contentWindow?.postMessage(captchaRequest(i18n.language), new URL(captchaUrl()).origin, [channel.port2]);
  };

  return (
    <div className="mt-4 text-center">
      <p role="status" className="text-sm text-fg-subtle mb-2">{t("login.captcha.checking")}</p>
      {/* Turnstile's compact size. Never hidden: a browser throttles a frame it doesn't draw. */}
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- our own page; Turnstile's nested frame would inherit the limits */}
      <iframe ref={frame} src={captchaUrl()} title={t("login.captcha.title")} width={150} height={140} onLoad={ask}
        className="mx-auto block border-0" />
    </div>
  );
}
