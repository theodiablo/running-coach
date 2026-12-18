// The /c/<token> route, parsed before <App/> mounts. A leaf with no imports so main.tsx stays lean;
// the pattern is pinned to the server's SHARE_CARD_TOKEN_RE by a test.
export const CARD_PATH_PREFIX = "/c/";
export const CARD_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

// Case-sensitive (base64url: lowercasing would name another card); one optional trailing slash.
export function parseCardToken(pathname: string): string | null {
  if (!pathname.startsWith(CARD_PATH_PREFIX)) return null;
  const token = pathname.slice(CARD_PATH_PREFIX.length).replace(/\/$/, "");
  return CARD_TOKEN_RE.test(token) ? token : null;
}
