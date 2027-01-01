import { useRef, useState } from "react";
import { isCaptchaFailed } from "../utils/authErrors";
import { CaptchaFrame, type PendingCaptcha } from "./CaptchaFrame";

/**
 * Sends an auth request, and only when the server asks for a captcha runs one and sends it again. Supabase's own
 * switch is therefore the only one (docs/captcha.md). Render `challenge` where the check should appear.
 */
export function useCaptcha() {
  const [pending, setPending] = useState<PendingCaptcha | null>(null);
  // Once asked, later requests bring a token straight away.
  const required = useRef(false);

  const solve = async () => {
    try {
      return await new Promise<string>((resolve, reject) => setPending({ resolve, reject }));
    } finally {
      setPending(null);
    }
  };

  async function withCaptcha<T extends { error: unknown }>(send: (captchaToken?: string) => Promise<T>): Promise<T> {
    if (!required.current) {
      const res = await send();
      if (!isCaptchaFailed(res.error)) return res;
      required.current = true;
    }
    try {
      return await send(await solve());
    } catch (err) {
      // The switch may be off again by the next press: ask the server rather than a check that doesn't load.
      required.current = false;
      throw err;
    }
  }

  return { withCaptcha, challenge: pending && <CaptchaFrame pending={pending} /> };
}
