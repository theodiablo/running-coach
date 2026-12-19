// The news email unsubscribe link (docs/email.md): the token shape and the two request forms email-unsubscribe accepts.
export const UNSUB_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUnsubToken(value) {
  return typeof value === "string" && UNSUB_TOKEN_RE.test(value);
}

export const UNSUB_MAX_BODY = 512;
const ACTIONS = ["status", "unsubscribe", "resubscribe"];

// Either the page's JSON POST { t, action }, or a mail client's RFC 8058 one-click POST to `?t=<token>` with the form
// body `List-Unsubscribe=One-Click`. Null = a bad request (400). A GET never reaches here: link scanners prefetch it.
export function unsubRequest(contentType, raw, url) {
  const type = String(contentType || "").toLowerCase();
  if (type.includes("application/json")) {
    let body;
    try { body = JSON.parse(raw); } catch { return null; }
    if (!body || typeof body !== "object" || typeof body.t !== "string" || body.t.length > 64) return null;
    if (!ACTIONS.includes(body.action)) return null;
    return { token: body.t.toLowerCase(), action: body.action };
  }
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    const text = String(raw || "");
    const form = /(^|&)List-Unsubscribe=One-Click(&|$)/.test(text.trim());
    const multipart = /name="List-Unsubscribe"\r?\n\r?\nOne-Click/.test(text);
    if (!form && !multipart) return null;
    let token;
    try { token = new URL(url).searchParams.get("t"); } catch { return null; }
    if (!token || token.length > 64) return null;
    return { token: token.toLowerCase(), action: "unsubscribe" };
  }
  return null;
}

// The RPC's answer as the page sees it: anything else is the one `gone` shape.
export function unsubResponse(data) {
  return data === "subscribed" || data === "unsubscribed" ? { state: data } : { state: "gone" };
}

// The link an email carries for one account. `base` is the site origin (+ deploy base path).
export function unsubscribeUrl(base, token) {
  return `${String(base).replace(/\/+$/, "")}/unsubscribe/${token}`;
}
