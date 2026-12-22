import { describe, expect, it } from "vitest";
import {
  ADMIN_ORIGIN, MAX_CODE_AGE_SEC, adminIds, allowedOrigin, checkAdmin, parseCrawlKey, parseEditionFix, parseRaceFix, parseRange, parseSeen,
} from "../../supabase/functions/_shared/adminPanel.ts";

const b64url = (obj: unknown) => btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (claims: Record<string, unknown>) => `${b64url({ alg: "ES256" })}.${b64url(claims)}.sig`;

const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const NOW = 1_800_000_000;
const totp = (ago: number) => [{ method: "password", timestamp: NOW - 90000 }, { method: "totp", timestamp: NOW - ago }];
const gate = (claims: Record<string, unknown>, userId: string | null = ADMIN, ids = [ADMIN]) =>
  checkAdmin({ userId, jwt: jwt(claims), ids, nowSec: NOW });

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
  it("admits an admin whose session carries a recent authenticator code", () => {
    expect(gate({ sub: ADMIN, aal: "aal2", amr: totp(60), session_id: "s1" })).toEqual({ ok: true, sessionId: "s1" });
  });

  it("gives everyone else the same refusal, MFA or not", () => {
    expect(gate({ sub: OTHER, aal: "aal2", amr: totp(60) }, OTHER)).toEqual({ ok: false, reason: "forbidden" });
    expect(gate({ sub: OTHER, aal: "aal1" }, OTHER)).toEqual({ ok: false, reason: "forbidden" });
    expect(gate({ sub: ADMIN, aal: "aal2", amr: totp(60) }, ADMIN, [])).toEqual({ ok: false, reason: "forbidden" });
    expect(gate({ sub: ADMIN, aal: "aal2", amr: totp(60) }, null)).toEqual({ ok: false, reason: "forbidden" });
    expect(checkAdmin({ userId: ADMIN, jwt: "garbage", ids: [ADMIN], nowSec: NOW })).toEqual({ ok: false, reason: "forbidden" });
  });

  it("refuses a token that belongs to another user than the verified one", () => {
    expect(gate({ sub: OTHER, aal: "aal2", amr: totp(60) }, ADMIN)).toEqual({ ok: false, reason: "forbidden" });
  });

  it("refuses the admin's password-only session, which is what the app holds", () => {
    expect(gate({ sub: ADMIN, aal: "aal1", amr: [{ method: "password", timestamp: NOW }] })).toEqual({ ok: false, reason: "mfa_required" });
  });

  it("refuses an aal2 session whose code is old, missing, or dated in the future", () => {
    expect(gate({ sub: ADMIN, aal: "aal2", amr: totp(MAX_CODE_AGE_SEC + 1) })).toEqual({ ok: false, reason: "mfa_stale" });
    expect(gate({ sub: ADMIN, aal: "aal2", amr: totp(MAX_CODE_AGE_SEC) }).ok).toBe(true);
    expect(gate({ sub: ADMIN, aal: "aal2" })).toEqual({ ok: false, reason: "mfa_stale" });
    expect(gate({ sub: ADMIN, aal: "aal2", amr: [{ method: "password", timestamp: NOW }] })).toEqual({ ok: false, reason: "mfa_stale" });
    expect(gate({ sub: ADMIN, aal: "aal2", amr: totp(-3600) })).toEqual({ ok: false, reason: "mfa_stale" });
    expect(gate({ sub: ADMIN, aal: "aal2", amr: [{ method: "totp", timestamp: "now" }] })).toEqual({ ok: false, reason: "mfa_stale" });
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
    expect(parseSeen({ race: { name: "A", city: null, country: "ES", url: null, terrain: "road", verified: true } }))
      .toEqual({ race: { name: "A", city: null, country: "ES", url: null, terrain: "road" } });
    expect(parseSeen({ edition: { date: "2027-03-14", distance_km: 10, elevation: 0 } }))
      .toEqual({ edition: { date: "2027-03-14", distance_km: 10, elevation: 0 } });
    expect(parseSeen(undefined)).toEqual({});
    expect(parseSeen({ race: { name: { $ne: 1 }, city: null, country: null, url: null, terrain: null } })).toBeNull();
    expect(parseSeen({ race: { name: "A" } })).toBeNull();
    expect(parseSeen("race")).toBeNull();
  });
});
