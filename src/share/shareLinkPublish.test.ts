// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicCard } from "./publicCard";

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  from: vi.fn(),
  shareText: vi.fn(),
  native: { value: false },
  uid: { value: null as string | null },
}));
vi.mock("../supabase", () => ({ supabase: { functions: { invoke: h.invoke }, from: h.from } }));
vi.mock("../db", () => ({ currentUserId: () => h.uid.value }));
vi.mock("../native", () => ({ get isNative() { return h.native.value; } }));
vi.mock("./shareLinkText", () => ({ shareText: h.shareText }));

import {
  NATIVE_UPLOAD_WAIT_MS, SWEEP_MIN_AGE_MS, cardUrl, listMyCards, orphanedRunIds, publishCard, removeRunCards, removeRunCardsOrQueue,
  resetShareLinksSwitch, shareCardLink, shareLinksOn, sweepOrphanedCards, uploadCardImage,
} from "./shareLinkPublish";
import { readPending, clearPendingCardRemovals } from "./pendingRemovals";
import { resetGlobalFeaturesCache } from "../premium";

const TOKEN = "AAAAAAAAAAAAAAAAAAAAAA";
const card: PublicCard = {
  v: 1, locale: "en", source: null, cheers: null, style: "number", date: "2026-12-01",
  model: { tag: null, label: null, figure: "5.0", unit: "km", context: null, stats: [{ label: { key: "shareCard.stat.time" }, value: "25:00" }] },
} as unknown as PublicCard;
const png = new Blob([new Uint8Array([1])], { type: "image/png" });

beforeEach(() => {
  h.native.value = false;
  h.uid.value = null;
  localStorage.clear();
  resetGlobalFeaturesCache();
  h.invoke.mockReset();
  h.shareText.mockReset().mockResolvedValue("shared");
  resetShareLinksSwitch();
});
afterEach(() => { vi.useRealTimers(); });

const ok = (extra: object = {}) => ({ data: { status: "ok", ...extra }, error: null });
const httpError = (status: number) => ({ data: null, error: { context: { status } } });

describe("publishCard", () => {
  it("maps each status the function answers", async () => {
    h.invoke.mockResolvedValueOnce(ok({ token: TOKEN }));
    expect(await publishCard("r1", card)).toEqual({ status: "ok", token: TOKEN });
    h.invoke.mockResolvedValueOnce({ data: { status: "limit", which: "total" }, error: null });
    expect(await publishCard("r1", card)).toEqual({ status: "limit", which: "total" });
    for (const s of ["invalid", "off"]) {
      h.invoke.mockResolvedValueOnce({ data: { status: s }, error: null });
      expect(await publishCard("r1", card)).toEqual({ status: s });
    }
    h.invoke.mockResolvedValueOnce(httpError(413));
    expect(await publishCard("r1", card)).toEqual({ status: "invalid" });
    h.invoke.mockResolvedValueOnce(httpError(503));
    expect(await publishCard("r1", card)).toEqual({ status: "unavailable" });
    h.invoke.mockRejectedValueOnce(new Error("offline"));
    expect(await publishCard("r1", card)).toEqual({ status: "unavailable" });
  });

  it("refuses an off-shape token and a card the shared validator rejects, without a request", async () => {
    h.invoke.mockResolvedValueOnce(ok({ token: "short" }));
    expect(await publishCard("r1", card)).toEqual({ status: "unavailable" });
    h.invoke.mockClear();
    expect(await publishCard("r1", { ...card, extra: 1 } as unknown as PublicCard)).toEqual({ status: "invalid" });
    expect(h.invoke).not.toHaveBeenCalled();
  });
});

describe("uploadCardImage", () => {
  it("sends the PNG with the token header, and retries once only a failure that may pass", async () => {
    vi.useFakeTimers();
    h.invoke.mockResolvedValueOnce(httpError(503)).mockResolvedValueOnce(ok());
    const p = uploadCardImage(TOKEN, png);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await p).toBe(true);
    expect(h.invoke).toHaveBeenCalledTimes(2);
    expect(h.invoke.mock.calls[0][1]).toMatchObject({ body: png, headers: { "x-card-token": TOKEN } });
    h.invoke.mockReset().mockResolvedValue({ data: { status: "limit", which: "global" }, error: null });
    expect(await uploadCardImage(TOKEN, png)).toBe(false);
    expect(h.invoke).toHaveBeenCalledTimes(1);
    h.invoke.mockReset().mockResolvedValue(httpError(503));
    const q = uploadCardImage(TOKEN, png);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await q).toBe(false);
    expect(h.invoke).toHaveBeenCalledTimes(2);
  });
});

describe("shareCardLink", () => {
  const publishThenHang = () => h.invoke.mockImplementation((_fn: string, opts: { body: unknown }) =>
    opts.body instanceof Blob ? new Promise(() => {}) : Promise.resolve(ok({ token: TOKEN })));

  it("web: shares as soon as the token arrives, never awaiting the upload", async () => {
    publishThenHang();
    const r = await shareCardLink({ runId: "r1", card, image: png });
    expect(r).toEqual({ status: "published", token: TOKEN, url: cardUrl(TOKEN), share: "shared" });
    expect(h.shareText).toHaveBeenCalledWith({ text: cardUrl(TOKEN), url: cardUrl(TOKEN) });
    expect(h.invoke).toHaveBeenCalledTimes(2);
  });

  it("web: a refused share (or copy) after the await asks for a second tap", async () => {
    publishThenHang();
    h.shareText.mockResolvedValueOnce("blocked");
    expect((await shareCardLink({ runId: "r1", card, image: png }) as { share: string }).share).toBe("blocked");
    h.shareText.mockResolvedValueOnce("failed");
    expect((await shareCardLink({ runId: "r1", card, image: png }) as { share: string }).share).toBe("blocked");
  });

  it("native: waits for the upload, but at most NATIVE_UPLOAD_WAIT_MS after the token", async () => {
    vi.useFakeTimers();
    h.native.value = true;
    publishThenHang();
    const p = shareCardLink({ runId: "r1", card, image: png });
    await vi.advanceTimersByTimeAsync(NATIVE_UPLOAD_WAIT_MS - 100);
    expect(h.shareText).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(h.shareText).toHaveBeenCalledTimes(1);
    expect((await p).status).toBe("published");

    h.shareText.mockClear();
    h.invoke.mockReset().mockImplementation((_fn: string, opts: { body: unknown }) => Promise.resolve(opts.body instanceof Blob ? ok() : ok({ token: TOKEN })));
    const fast = shareCardLink({ runId: "r1", card, image: png });
    await vi.advanceTimersByTimeAsync(10);
    expect(h.shareText).toHaveBeenCalledTimes(1);
    await fast;
  });

  it("shares nothing when the publish fails", async () => {
    for (const reply of [{ status: "limit", which: "day" }, { status: "invalid" }, { status: "off" }]) {
      h.invoke.mockResolvedValueOnce({ data: reply, error: null });
      expect((await shareCardLink({ runId: "r1", card, image: png })).status).toBe(reply.status);
    }
    h.invoke.mockResolvedValueOnce(httpError(503));
    expect((await shareCardLink({ runId: "r1", card, image: png })).status).toBe("unavailable");
    expect(h.shareText).not.toHaveBeenCalled();
  });
});

describe("the sweep", () => {
  const NOW = Date.parse("2026-12-18T12:00:00Z");
  const old = new Date(NOW - SWEEP_MIN_AGE_MS - 1000).toISOString();
  const fresh = new Date(NOW - 3600_000).toISOString();
  const cards = [
    { token: "a", runId: "gone", style: "route", createdAt: old },
    { token: "b", runId: "gone", style: "number", createdAt: old },
    { token: "c", runId: "kept", style: "week", createdAt: old },
    { token: "d", runId: "young", style: "week", createdAt: fresh },
    { token: "e", runId: null, style: "week", createdAt: old },
  ];

  it("names only runs missing from the log whose cards are over a day old", () => {
    expect(orphanedRunIds(cards, new Set(["kept"]), NOW)).toEqual(["gone"]);
  });

  it("removes each orphaned run once and reports whether anything is left to retry", async () => {
    const rows = cards.map(c => ({ token: c.token, run_id: c.runId, style: c.style, created_at: c.createdAt }));
    h.from.mockReturnValue({ select: () => ({ is: () => ({ order: () => ({ limit: () => Promise.resolve({ data: rows, error: null }) }) }) }) });
    h.invoke.mockResolvedValue(ok());
    expect(await sweepOrphanedCards(new Set(["kept"]), NOW)).toBe(true);
    expect(h.invoke.mock.calls.map(c => c[1].body)).toEqual([{ action: "remove_run", runId: "gone" }]);
    h.invoke.mockResolvedValue(httpError(503));
    expect(await sweepOrphanedCards(new Set(["kept"]), NOW)).toBe(false);
  });

  it("does nothing when the list can not be read", async () => {
    h.from.mockReturnValue({ select: () => ({ is: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { code: "42501" } }) }) }) }) });
    expect(await listMyCards()).toBeNull();
    h.invoke.mockClear();
    expect(await sweepOrphanedCards(new Set(), NOW)).toBe(false);
    expect(h.invoke).not.toHaveBeenCalled();
  });
});

describe("removeRunCards", () => {
  it("retries on the given delays, then gives up", async () => {
    vi.useFakeTimers();
    h.invoke.mockResolvedValue(httpError(503));
    const p = removeRunCards("r1", [10, 20]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await p).toBe(false);
    expect(h.invoke).toHaveBeenCalledTimes(3);
  });
});

describe("shareLinksOn", () => {
  const read = (result: object) => h.from.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve(result) }) }) });
  const tables = (cfg: object, profile: object, enabled: object = { data: { enabled_features: [] }, error: null }) =>
    h.from.mockImplementation((table: string) => ({ select: (cols: string) => ({ eq: () => ({ maybeSingle: () => Promise.resolve(
      table === "profiles" ? profile : cols === "share_links" ? cfg : enabled) }) }) }));
  it("is on only when the row says true; a failed read (or a missing column) is off and not cached", async () => {
    read({ data: null, error: { code: "42703" } });
    expect(await shareLinksOn()).toBe(false);
    read({ data: { share_links: true }, error: null });
    expect(await shareLinksOn()).toBe(true);
    read({ data: { share_links: false }, error: null });
    expect(await shareLinksOn()).toBe(true);
  });
  it("is on for a flagged account while the global switch is off", async () => {
    h.uid.value = "u1";
    tables({ data: { share_links: false }, error: null }, { data: { premium_until: null, features: ["share_links"] }, error: null });
    expect(await shareLinksOn()).toBe(true);
  });
  it("ignores the global feature list the server never reads; off for an unflagged or signed-out account", async () => {
    h.uid.value = "u1";
    tables({ data: { share_links: false }, error: null }, { data: { premium_until: null, features: ["premium"] }, error: null },
      { data: { enabled_features: ["share_links"] }, error: null });
    expect(await shareLinksOn()).toBe(false);
    resetShareLinksSwitch(); resetGlobalFeaturesCache();
    tables({ data: { share_links: false }, error: null }, { data: { premium_until: null, features: ["premium"] }, error: null });
    expect(await shareLinksOn()).toBe(false);
    resetShareLinksSwitch(); h.uid.value = null;
    expect(await shareLinksOn()).toBe(false);
  });
});

describe("a run's cards", () => {
  it("reads only that run's cards, with the columns named", async () => {
    const calls: [string, ...unknown[]][] = [];
    const q: Record<string, unknown> = {};
    q.select = (c: string) => { calls.push(["select", c]); return q; };
    q.is = (...a: unknown[]) => { calls.push(["is", ...a]); return q; };
    q.eq = (...a: unknown[]) => { calls.push(["eq", ...a]); return q; };
    q.order = () => q;
    q.limit = () => Promise.resolve({ data: [{ token: "a", run_id: "r1", style: "route", created_at: "2026-12-01T00:00:00Z" }], error: null });
    h.from.mockReturnValue(q);
    expect(await listMyCards("r1")).toEqual([{ token: "a", runId: "r1", style: "route", createdAt: "2026-12-01T00:00:00Z" }]);
    expect(calls).toContainEqual(["select", "token, run_id, style, created_at"]);
    expect(calls).toContainEqual(["eq", "run_id", "r1"]);
    calls.length = 0;
    await listMyCards();
    expect(calls.some(c => c[0] === "eq")).toBe(false);
  });
});

describe("removals that failed", () => {
  const rowsOf = (list: { token: string; run_id: string; created_at: string }[]) =>
    h.from.mockReturnValue({ select: () => ({ is: () => ({ order: () => ({ limit: () => Promise.resolve({ data: list, error: null }) }) }) }) });

  it("a deleted run whose removal fails is remembered per user; success remembers nothing", async () => {
    h.invoke.mockResolvedValue(ok());
    await removeRunCardsOrQueue("u1", "r1");
    expect(readPending("u1")).toEqual([]);
    vi.useFakeTimers();
    h.invoke.mockResolvedValue(httpError(503));
    const p = removeRunCardsOrQueue("u1", "r2");
    await vi.advanceTimersByTimeAsync(20_000);
    await p;
    const q = removeRunCardsOrQueue("u1", "r2");
    await vi.advanceTimersByTimeAsync(20_000);
    await q;
    expect(readPending("u1")).toEqual(["r2"]);
    expect(readPending("u2")).toEqual([]);
    clearPendingCardRemovals();
    expect(readPending("u1")).toEqual([]);
  });

  it("the sweep drains them with no age floor, keeps the ones that still fail, and leaves another user's alone", async () => {
    localStorage.setItem("rc_card_removals", JSON.stringify({ userId: "u1", runIds: ["a", "b"] }));
    h.uid.value = "u1";
    rowsOf([{ token: "t", run_id: "a", created_at: new Date().toISOString() }]);
    h.invoke.mockImplementation((_f: string, o: { body: { runId: string } }) => Promise.resolve(o.body.runId === "a" ? ok() : httpError(503)));
    expect(await sweepOrphanedCards(new Set(["a"]))).toBe(false);
    expect(h.invoke.mock.calls.map(c => c[1].body.runId)).toEqual(["a", "b"]);
    expect(readPending("u1")).toEqual(["b"]);
    h.invoke.mockResolvedValue(ok());
    expect(await sweepOrphanedCards(new Set())).toBe(true);
    expect(readPending("u1")).toEqual([]);
    localStorage.setItem("rc_card_removals", JSON.stringify({ userId: "u2", runIds: ["z"] }));
    h.invoke.mockClear();
    await sweepOrphanedCards(new Set());
    expect(h.invoke).not.toHaveBeenCalled();
  });
});
