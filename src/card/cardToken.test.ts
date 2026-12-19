import { describe, it, expect } from "vitest";
import { parseCardToken } from "./cardToken";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as shared from "../../supabase/functions/_shared/shareCard.mjs";

const T = "AbC123_-xAbC123_-xAbC1";

describe("parseCardToken", () => {
  it("reads a well-formed token, case kept, one trailing slash tolerated", () => {
    expect(parseCardToken(`/c/${T}`)).toBe(T);
    expect(parseCardToken(`/c/${T}/`)).toBe(T);
    expect(parseCardToken(`/c/${T.toUpperCase()}`)).toBe(T.toUpperCase());
  });

  it.each(["/c/", "/c", `/c/${T.slice(1)}`, `/c/${T}x`, `/c/${T}.png`, `/c/${T}/x`, `/c//${T}`, `/watch/${T}`, `/pr/1/c/${T}`, `/c/${T.slice(1)}!`])(
    "is not a card page: %s", p => expect(parseCardToken(p)).toBeNull());

  it("matches the server's pattern", () => {
    for (const v of [T, T.slice(1), `${T}x`, "a".repeat(22), "!".repeat(22)]) {
      expect(parseCardToken(`/c/${v}`) !== null).toBe((shared as { isCardToken: (v: string) => boolean }).isCardToken(v));
    }
  });
});
