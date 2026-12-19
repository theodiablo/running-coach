// Live-run share links: the one thing both ends must agree on. Imported by Deno (live-watch
// function) and Vitest/the browser (src/live/shareLink.ts re-exports it) both import it. The
// token shape is a SECURITY parameter: the minting client, the CHECK constraint and the resolving
// function must not drift apart.

// base64url, 22 chars = the exact encoding of 16 random bytes (128 bits) with
// no padding. The upper bound leaves room to lengthen the token later without
// another migration; the lower bound is the floor that keeps guessing hopeless.
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;

// Bytes of entropy per minted token. 16 bytes -> 2^128 possible links: at a
// million guesses a second, finding any one live run takes longer than the
// universe has existed. That is the whole anti-crawling story — rate limiting
// on top of it is defence in depth, not the defence.
export const SHARE_TOKEN_BYTES = 16;

export function isValidShareToken(value: unknown): boolean {
  return typeof value === "string" && SHARE_TOKEN_RE.test(value);
}

// Encode random bytes as base64url. Shared so the client's minting and any
// server-side minting can never produce different alphabets — a token that
// round-trips through a URL path segment must contain no +, / or =.
export function toBase64Url(bytes: Iterable<number>): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
