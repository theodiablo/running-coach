import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_ORIGIN, MAX_CODE_AGE_SEC, MAX_CODE_TRIES, adminIds, allowedOrigin, captchaPassed, checkAdmin, codeState, matchTotp, parseCrawlKey, parseEditionFix, parseRaceFix, parseRange, parseSeen, takeCodeTry, totpAt, totpKey,
} from "../../supabase/functions/_shared/adminPanel.ts";

const b64url = (obj: unknown) => btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (claims: Record<string, unknown>) => `${b64url({ alg: "ES256" })}.${b64url(claims)}.sig`;

const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const NOW = 1_800_000_000;
const gate = (claims: Record<string, unknown>, userId: string | null = ADMIN, ids = [ADMIN]) =>
  checkAdmin({ userId, jwt: jwt(claims), ids });

describe("adminIds", () => {
  it("reads one id or several, and drops anything that is not an id", () => {
    expect(adminIds(ADMIN)).toEqual([ADMIN]);
    expect(adminIds(`${ADMIN}, ${OTHER}\n`)).toEqual([ADMIN, OTHER]);
    expect(adminIds("")).toEqual([]);
    expect(adminIds(undefined)).toEqual([]);
    expect(adminIds("*, true")).toEqual([]);
  });
});

describe("checkAdmin", () => {
  it("admits a listed account and names its session", () => {
    expect(gate({ sub: ADMIN, session_id: "s1" })).toEqual({ ok: true, sessionId: "s1" });
  });

  it("gives everyone else the same refusal", () => {
    expect(gate({ sub: OTHER, session_id: "s1" }, OTHER)).toEqual({ ok: false, reason: "forbidden" });
    expect(gate({ sub: ADMIN, session_id: "s1" }, ADMIN, [])).toEqual({ ok: false, reason: "forbidden" });
    expect(gate({ sub: ADMIN, session_id: "s1" }, null)).toEqual({ ok: false, reason: "forbidden" });
    expect(checkAdmin({ userId: ADMIN, jwt: "garbage", ids: [ADMIN] })).toEqual({ ok: false, reason: "forbidden" });
  });

  it("refuses a token that belongs to another user than the verified one", () => {
    expect(gate({ sub: OTHER, session_id: "s1" }, ADMIN)).toEqual({ ok: false, reason: "forbidden" });
  });

  it("refuses a token with no session to tie a code to", () => {
    expect(gate({ sub: ADMIN })).toEqual({ ok: false, reason: "forbidden" });
    expect(gate({ sub: ADMIN, session_id: "" })).toEqual({ ok: false, reason: "forbidden" });
    expect(gate({ sub: ADMIN, session_id: 7 })).toEqual({ ok: false, reason: "forbidden" });
  });
});

describe("codeState", () => {
  it("asks for a code until one was given, and again once it is old", () => {
    expect(codeState(null, NOW)).toBe("code_required");
    expect(codeState(Number.NaN, NOW)).toBe("code_required");
    expect(codeState(NOW - 60, NOW)).toBe("ok");
    expect(codeState(NOW - MAX_CODE_AGE_SEC, NOW)).toBe("ok");
    expect(codeState(NOW - MAX_CODE_AGE_SEC - 1, NOW)).toBe("code_stale");
    expect(codeState(NOW + 3600, NOW)).toBe("code_stale");
  });
});

describe("captchaPassed", () => {
  const answer = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));

  it("passes only on Cloudflare's clear yes", async () => {
    const yes = answer({ success: true });
    expect(await captchaPassed("sec", "tok", yes)).toBe(true);
    expect(JSON.parse(yes.mock.calls[0]![1]!.body as string)).toEqual({ secret: "sec", response: "tok" });
    expect(await captchaPassed("sec", "tok", answer({ success: false }))).toBe(false);
    expect(await captchaPassed("sec", "tok", answer({ success: "true" }))).toBe(false);
    expect(await captchaPassed("sec", "tok", answer({ success: true }, 500))).toBe(false);
    expect(await captchaPassed("sec", "tok", vi.fn<typeof fetch>().mockRejectedValue(new Error("down")))).toBe(false);
  });

  it("stays shut without a secret or a token, and asks nobody", async () => {
    const send = answer({ success: true });
    expect(await captchaPassed("", "tok", send)).toBe(false);
    for (const t of [undefined, null, "", 7, "x".repeat(2049)]) expect(await captchaPassed("sec", t, send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("authenticator code", () => {
  // RFC 6238 appendix B, SHA-1: the secret is ASCII "12345678901234567890".
  const RFC = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const key = totpKey(RFC)!;

  it("matches the RFC 6238 test vectors", async () => {
    expect(await totpAt(key, Math.floor(59 / 30))).toBe("287082");
    expect(await totpAt(key, Math.floor(1111111109 / 30))).toBe("081804");
    expect(await totpAt(key, Math.floor(20000000000 / 30))).toBe("353130");
  });

  it("accepts this step and one either side, and names the step", async () => {
    const step = Math.floor(NOW / 30);
    expect(await matchTotp(key, await totpAt(key, step), NOW)).toBe(step);
    expect(await matchTotp(key, await totpAt(key, step - 1), NOW)).toBe(step - 1);
    expect(await matchTotp(key, await totpAt(key, step + 1), NOW)).toBe(step + 1);
    expect(await matchTotp(key, await totpAt(key, step - 2), NOW)).toBeNull();
    expect(await matchTotp(key, await totpAt(key, step + 5), NOW)).toBeNull();
  });

  it("refuses anything that is not six digits", async () => {
    const good = await totpAt(key, Math.floor(NOW / 30));
    for (const bad of [undefined, null, 123456, "", "12345", `${good}0`, ` ${good}`, "abcdef", [good]]) {
      expect(await matchTotp(key, bad, NOW)).toBeNull();
    }
  });

  it("closes the door on a missing, malformed or short secret", () => {
    expect(totpKey(undefined)).toBeNull();
    expect(totpKey("")).toBeNull();
    expect(totpKey("not base32!")).toBeNull();
    expect(totpKey("GEZDGNBVGY3TQOJQ")).toBeNull();
    expect(totpKey("gezd gnbv gy3t qojq gezd gnbv gy3t qojq")).not.toBeNull();
  });
});

describe("allowedOrigin", () => {
  it("names the panel's origin and the one dev origin, never another site", () => {
    expect(allowedOrigin(ADMIN_ORIGIN, "")).toBe(ADMIN_ORIGIN);
    expect(allowedOrigin("http://localhost:5174", "http://localhost:5174")).toBe("http://localhost:5174");
    expect(allowedOrigin("https://run.camboulive.solutions", "")).toBeNull();
    expect(allowedOrigin("https://admin.run.camboulive.solutions.evil.example", "")).toBeNull();
    expect(allowedOrigin(null, "")).toBeNull();
    expect(allowedOrigin("", "")).toBeNull();
  });
});

describe("request parsing", () => {
  it("accepts a real, ordered, bounded range of days", () => {
    expect(parseRange("2026-12-01", "2026-12-22")).toEqual({ from: "2026-12-01", to: "2026-12-22" });
    expect(parseRange("2026-12-22", "2026-12-22")).not.toBeNull();
    expect(parseRange("2026-12-22", "2026-12-01")).toBeNull();
    expect(parseRange("2026-02-30", "2026-03-01")).toBeNull();
    expect(parseRange("2020-01-01", "2026-12-22")).toBeNull();
    expect(parseRange("2026-12-01'; drop table x; --", "2026-12-22")).toBeNull();
    expect(parseRange(undefined, "2026-12-22")).toBeNull();
  });

  it("keeps only the fields a maintainer may correct", () => {
    expect(parseRaceFix({ name: " Course d'Hiver ", country: "fr", lat: 43.6, terrain: "" }))
      .toEqual({ name: "Course d'Hiver", country: "FR", lat: 43.6, terrain: "" });
    expect(parseRaceFix(null)).toEqual({});
    expect(parseRaceFix({ verified: false })).toBeNull();
    expect(parseRaceFix({ created_by: OTHER })).toBeNull();
    expect(parseRaceFix({ lat: 91 })).toBeNull();
    expect(parseRaceFix({ terrain: "track" })).toBeNull();
    expect(parseRaceFix(["name"])).toBeNull();
    expect(parseEditionFix({ date: "2027-03-14", distance_km: 21.1, elevation: 120 }))
      .toEqual({ date: "2027-03-14", distance_km: 21.1, elevation: 120 });
    expect(parseEditionFix({ distance_km: 0 })).toBeNull();
    expect(parseEditionFix({ elevation: 12.5 })).toBeNull();
    expect(parseEditionFix({ race_slug: "other" })).toBeNull();
  });

  it("reads a crawl item's key and nothing else", () => {
    expect(parseCrawlKey({ source: "rts", source_key: "k", date: "2027-03-01", status: "verified" }))
      .toEqual({ source: "rts", source_key: "k", date: "2027-03-01" });
    expect(parseCrawlKey({ source: "rts", source_key: "k", date: "soon" })).toBeNull();
    expect(parseCrawlKey("rts")).toBeNull();
  });

  it("keeps only the displayed fields of what was seen", () => {
    const race = { name: "A", city: null, country: "ES", url: null, terrain: "road", lat: 41.6, lng: -0.9, distances: [10, 21.1] };
    expect(parseSeen({ race: { ...race, verified: true } })).toEqual({ race });
    expect(parseSeen({ race: { ...race, distances: [{ a: 1 }] } })).toBeNull();
    expect(parseSeen({ edition: { date: "2027-03-14", distance_km: 10, elevation: 0 } }))
      .toEqual({ edition: { date: "2027-03-14", distance_km: 10, elevation: 0 } });
    expect(parseSeen(undefined)).toEqual({});
    expect(parseSeen({ race: { ...race, name: { $ne: 1 } } })).toBeNull();
    expect(parseSeen({ race: { name: "A" } })).toBeNull();
    expect(parseSeen("race")).toBeNull();
  });
});

describe("takeCodeTry", () => {
  const log = () => {
    const rows: number[] = [];
    return { rows, count: async () => rows.length, record: async () => { await Promise.resolve(); rows.push(1); } };
  };

  it("lets the limit through, then refuses without recording", async () => {
    const { rows, count, record } = log();
    for (let i = 0; i < MAX_CODE_TRIES; i++) expect(await takeCodeTry(count, record)).toBe(true);
    expect(await takeCodeTry(count, record)).toBe(false);
    expect(rows).toHaveLength(MAX_CODE_TRIES);
  });

  it("holds the limit when every guess arrives at once", async () => {
    const { count, record } = log();
    const taken = await Promise.all(Array.from({ length: 200 }, () => takeCodeTry(count, record)));
    expect(taken.filter(Boolean).length).toBeLessThanOrEqual(MAX_CODE_TRIES);
  });
});
