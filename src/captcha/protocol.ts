// What the login screen and the framed captcha page say to each other (docs/captcha.md). Installed apps frame the
// live page, so an old app meets a new page: only ever add to this, never rename.
export type CaptchaReply =
  | { type: "token"; token: string }
  | { type: "interactive" }
  | { type: "error"; code: string };

const REQUEST = "rc-captcha";

export const captchaRequest = (lang: string) => ({ type: REQUEST, lang });

/** The language asked for, or null when the message isn't ours. */
export function readCaptchaRequest(data: unknown): string | null {
  const m = data as { type?: unknown; lang?: unknown } | null;
  return m?.type === REQUEST && typeof m.lang === "string" ? m.lang : null;
}

export function readCaptchaReply(data: unknown): CaptchaReply | null {
  const m = data as { type?: unknown; token?: unknown; code?: unknown } | null;
  if (m?.type === "token" && typeof m.token === "string" && m.token) return { type: "token", token: m.token };
  if (m?.type === "interactive") return { type: "interactive" };
  if (m?.type === "error") return { type: "error", code: String(m.code ?? "unknown") };
  return null;
}
