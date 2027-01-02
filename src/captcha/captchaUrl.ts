import { WEB_APP_ORIGIN } from "../constants";
import { isNative } from "../native";

// The shells frame the live site: Turnstile needs a real https page, and it can be fixed without a store release.
export const captchaUrl = () =>
  isNative ? `${WEB_APP_ORIGIN}/captcha.html` : new URL(`${import.meta.env.BASE_URL}captcha.html`, window.location.origin).href;

const CANCELLED = "captcha_cancelled";

/** The runner called the check off: nothing to report. */
export const captchaCancelled = () => Object.assign(new Error("captcha: cancelled"), { code: CANCELLED });
export const isCaptchaCancelled = (err: unknown) => (err as { code?: unknown } | null)?.code === CANCELLED;

export const captchaError = (reason: string) => Object.assign(new Error(`captcha: ${reason}`), { code: "captcha_failed" });
