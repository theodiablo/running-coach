import { describe, it, expect } from "vitest";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import { isUnsubToken, unsubRequest, unsubResponse, unsubscribeUrl } from "../../supabase/functions/_shared/emailPrefs.mjs";

const TOKEN = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const FN = "https://x.supabase.co/functions/v1/email-unsubscribe";
const JSON_TYPE = "application/json";
const FORM = "application/x-www-form-urlencoded";

describe("isUnsubToken", () => {
  it("takes a lowercase UUID only", () => {
    expect(isUnsubToken(TOKEN)).toBe(true);
    for (const v of [TOKEN.toUpperCase(), TOKEN.replace(/-/g, ""), "", null, 5, `${TOKEN}x`, "' or 1=1 --"]) expect(isUnsubToken(v)).toBe(false);
  });
});

describe("unsubRequest", () => {
  it("reads the page's JSON with one of three actions", () => {
    for (const action of ["status", "unsubscribe", "resubscribe"]) {
      expect(unsubRequest(JSON_TYPE, JSON.stringify({ t: TOKEN, action }), FN)).toEqual({ token: TOKEN, action });
    }
    expect(unsubRequest("application/json; charset=utf-8", JSON.stringify({ t: TOKEN.toUpperCase(), action: "status" }), FN))
      .toEqual({ token: TOKEN, action: "status" });
  });

  it("refuses a JSON body without a known action or token", () => {
    for (const raw of ["", "nope", "null", JSON.stringify({ t: TOKEN }), JSON.stringify({ t: TOKEN, action: "delete" }),
      JSON.stringify({ action: "unsubscribe" }), JSON.stringify({ t: "x".repeat(65), action: "status" })]) {
      expect(unsubRequest(JSON_TYPE, raw, FN)).toBeNull();
    }
  });

  it("reads an RFC 8058 one-click POST, form or multipart, as an unsubscribe of the URL's token", () => {
    expect(unsubRequest(FORM, "List-Unsubscribe=One-Click", `${FN}?t=${TOKEN}`)).toEqual({ token: TOKEN, action: "unsubscribe" });
    const multipart = `--b\r\nContent-Disposition: form-data; name="List-Unsubscribe"\r\n\r\nOne-Click\r\n--b--\r\n`;
    expect(unsubRequest("multipart/form-data; boundary=b", multipart, `${FN}?t=${TOKEN}`)).toEqual({ token: TOKEN, action: "unsubscribe" });
  });

  it("never turns anything else into an unsubscribe", () => {
    expect(unsubRequest(FORM, "", `${FN}?t=${TOKEN}`)).toBeNull();
    expect(unsubRequest(FORM, "List-Unsubscribe=Other", `${FN}?t=${TOKEN}`)).toBeNull();
    expect(unsubRequest(FORM, "List-Unsubscribe=One-Click", FN)).toBeNull();
    expect(unsubRequest("text/plain", "List-Unsubscribe=One-Click", `${FN}?t=${TOKEN}`)).toBeNull();
    expect(unsubRequest(null, "", `${FN}?t=${TOKEN}`)).toBeNull();
  });
});

describe("unsubResponse", () => {
  it("whitelists the two states; anything else is gone", () => {
    expect(unsubResponse("subscribed")).toEqual({ state: "subscribed" });
    expect(unsubResponse("unsubscribed")).toEqual({ state: "unsubscribed" });
    for (const v of ["gone", null, undefined, { state: "subscribed" }, "SUBSCRIBED"]) expect(unsubResponse(v)).toEqual({ state: "gone" });
  });
});

describe("unsubscribeUrl", () => {
  it("joins the site base and the token", () => {
    expect(unsubscribeUrl("https://run.example/", TOKEN)).toBe(`https://run.example/unsubscribe/${TOKEN}`);
  });
});
