import { useEffect, useRef, useState } from "react";
import { captchaRequest, readCaptchaReply } from "../captcha/protocol";
import { WEB_APP_ORIGIN } from "../constants";

// The app site's check page, framed (docs/admin-panel.md): Cloudflare's script never runs in the panel.
const CAPTCHA_ORIGIN = import.meta.env.DEV ? "http://localhost:5173" : WEB_APP_ORIGIN;

const SILENT_MS = 20_000;

/** Runs one check as soon as it is shown. A token works once: remount (a new `key`) for another. */
export function Captcha({ onToken, onError }: { onToken: (token: string) => void; onError: () => void }) {
  const [status, setStatus] = useState("Security check…");
  const frame = useRef<HTMLIFrameElement>(null);
  const silence = useRef<ReturnType<typeof setTimeout>>(undefined);
  const handlers = useRef({ onToken, onError });
  useEffect(() => { handlers.current = { onToken, onError }; });

  useEffect(() => {
    silence.current = setTimeout(() => handlers.current.onError(), SILENT_MS);
    return () => clearTimeout(silence.current);
  }, []);

  const ask = () => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => {
      const reply = readCaptchaReply(e.data);
      if (!reply) return;
      clearTimeout(silence.current);
      if (reply.type === "token") { setStatus("Security check passed."); handlers.current.onToken(reply.token); }
      else if (reply.type === "interactive") setStatus("Tap the box to continue.");
      else handlers.current.onError();
    };
    frame.current?.contentWindow?.postMessage(captchaRequest("en"), CAPTCHA_ORIGIN, [channel.port2]);
  };

  return (
    <div className="text-center">
      <p role="status" className="mb-2 text-sm text-fg-muted">{status}</p>
      {/* Turnstile's compact size. Never hidden: a browser throttles a frame it doesn't draw. */}
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- our own page; Turnstile's nested frame would inherit the limits */}
      <iframe ref={frame} src={`${CAPTCHA_ORIGIN}/captcha.html`} title="Security check" width={150} height={140} onLoad={ask}
        className="mx-auto block border-0" />
    </div>
  );
}
