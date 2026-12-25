import { describe, it, expect, vi, afterEach } from "vitest";
import { WEB_APP_ORIGIN } from "./constants";
import { fetchInvitePreview, inviteUrl, parseJoinToken } from "./raceGroupInvite";

const TOKEN = "0123456789abcdef0123456789abcdef";
const reply = (body: unknown, init: { status?: number; type?: string; headers?: Record<string, string> } = {}) => {
  const headers: Record<string, string> = { "Content-Type": init.type ?? "application/json", ...init.headers };
  return { ok: (init.status ?? 200) < 400, status: init.status ?? 200, headers: { get: (k: string) => headers[k] ?? null }, json: async () => body } as unknown as Response;
};
const okBody = { state: "ok", editionId: "e-1", race: { name: "R", date: "2027-04-11", distanceKm: 10, city: null }, inviter: "Marta G.", count: 2 };
afterEach(() => vi.unstubAllGlobals());

describe("join URLs", () => {
  it("round-trips a token through inviteUrl and parseJoinToken", () => {
    expect(inviteUrl(TOKEN, WEB_APP_ORIGIN)).toBe(`${WEB_APP_ORIGIN}/join/${TOKEN}`);
    expect(parseJoinToken(`/join/${TOKEN}`)).toBe(TOKEN);
  });
  it("tolerates a trailing slash and an upper-cased token (a link retyped or shouted by a chat app)", () => {
    expect(parseJoinToken(`/join/${TOKEN}/`)).toBe(TOKEN);
    expect(parseJoinToken(`/join/${TOKEN.toUpperCase()}`)).toBe(TOKEN);
  });
  it("rejects every other path shape", () => {
    for (const p of ["/", "/join/", "/join/short", `/join/${TOKEN}//`, `/join/${TOKEN}x`, `/watch/${TOKEN}`]) {
      expect(parseJoinToken(p)).toBeNull();
    }
  });
});

describe("fetchInvitePreview", () => {
  const stub = (res: Response | Error) => {
    const f = vi.fn(async () => { if (res instanceof Error) throw res; return res; });
    vi.stubGlobal("fetch", f);
    return f;
  };

  it("POSTs the token in the body, never the URL, and flags open only when asked", async () => {
    const f = stub(reply(okBody));
    await fetchInvitePreview(TOKEN, { open: true });
    await fetchInvitePreview(TOKEN);
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).not.toContain(TOKEN);
    expect(calls[0]![1].method).toBe("POST");
    expect(JSON.parse(String(calls[0]![1].body))).toEqual({ t: TOKEN, open: true });
    expect(JSON.parse(String(calls[1]![1].body))).toEqual({ t: TOKEN });
  });

  it("reads ok, full and gone", async () => {
    stub(reply(okBody));
    expect(await fetchInvitePreview(TOKEN)).toMatchObject({ kind: "preview", preview: { state: "ok", inviter: "Marta G.", count: 2, race: { city: null } } });
    stub(reply({ ...okBody, state: "full", count: 12 }));
    expect(await fetchInvitePreview(TOKEN)).toMatchObject({ kind: "preview", preview: { state: "full" } });
    stub(reply({ state: "gone" }));
    expect(await fetchInvitePreview(TOKEN)).toEqual({ kind: "gone" });
  });

  it("never reads a failure as a dead link", async () => {
    stub(new Error("offline"));
    expect(await fetchInvitePreview(TOKEN)).toEqual({ kind: "error" });
    stub(reply({}, { status: 503 }));
    expect(await fetchInvitePreview(TOKEN)).toEqual({ kind: "error" });
    stub(reply("<html>", { type: "text/html" }));
    expect(await fetchInvitePreview(TOKEN)).toEqual({ kind: "error" });
    stub(reply({ state: "ok" }));
    expect(await fetchInvitePreview(TOKEN)).toEqual({ kind: "error" });
    stub(reply({}, { status: 429, headers: { "Retry-After": "60" } }));
    expect(await fetchInvitePreview(TOKEN)).toEqual({ kind: "error", retryAfterMs: 60000 });
  });
});
