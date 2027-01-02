import { readCaptchaRequest, type CaptchaReply } from "./protocol";

type Turnstile = { render: (el: HTMLElement, opts: Record<string, unknown>) => unknown };

export const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

// The shells' own origins (Android, iOS) and the admin panel (src/admin/Captcha.tsx). The page carries no framing header, so this list is what keeps
// another site from collecting tokens with it.
const PARENT_ORIGINS = [
  "https://localhost", "capacitor://localhost", "https://admin.run.camboulive.solutions",
  ...(import.meta.env.DEV && import.meta.env.MODE !== "test" ? ["http://localhost:5174"] : []),
];

export const isAllowedParent = (origin: string, self: string) => origin === self || PARENT_ORIGINS.includes(origin);

function loadTurnstile(win: Window): Promise<Turnstile> {
  return new Promise((resolve, reject) => {
    const script = win.document.createElement("script");
    script.src = TURNSTILE_SRC;
    script.onload = () => {
      const api = (win as Window & { turnstile?: Turnstile }).turnstile;
      if (api) resolve(api);
      else reject(new Error("no_api"));
    };
    script.onerror = () => reject(new Error("script_blocked"));
    win.document.head.append(script);
  });
}

/** Waits for the login screen's request, runs one check and answers on the port it sent. */
export function serveCaptcha(win: Window, siteKey: string | undefined, container: HTMLElement) {
  let started = false;
  win.addEventListener("message", (e: MessageEvent) => {
    const lang = readCaptchaRequest(e.data);
    const port = e.ports[0];
    if (started || lang === null || !port || !isAllowedParent(e.origin, win.location.origin)) return;
    started = true;
    const reply = (r: CaptchaReply) => port.postMessage(r);
    const fail = (code: string) => reply({ type: "error", code });
    if (!siteKey) return fail("no_site_key");
    loadTurnstile(win).then(api => {
      api.render(container, {
        sitekey: siteKey,
        language: lang,
        theme: "dark",
        // The form is narrower than the normal widget's 300px on a small phone.
        size: "compact",
        // One answer per request: the runner's next press starts a fresh check.
        retry: "never",
        callback: (token: string) => reply({ type: "token", token }),
        "before-interactive-callback": () => reply({ type: "interactive" }),
        "error-callback": (code: unknown) => { fail(String(code)); return true; },
        "timeout-callback": () => fail("timeout"),
        "unsupported-callback": () => fail("unsupported"),
      });
    }).catch((err: unknown) => fail(err instanceof Error ? err.message : "unknown"));
  });
}
