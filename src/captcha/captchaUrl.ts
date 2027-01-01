import { WEB_APP_ORIGIN } from "../constants";
import { isNative } from "../native";

// The shells frame the live site: Turnstile needs a real https page, and it can be fixed without a store release.
export const captchaUrl = () =>
  isNative ? `${WEB_APP_ORIGIN}/captcha.html` : new URL(`${import.meta.env.BASE_URL}captcha.html`, window.location.origin).href;

export const captchaError = (reason: string) => Object.assign(new Error(`captcha: ${reason}`), { code: "captcha_failed" });
