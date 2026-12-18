// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHEER_BATCH_MS, createCheers, sendCheer, type SendResult } from "./cheers";

// The batcher behind the public page's Cheer button: taps gather and leave in one POST, one request in flight per
// runner, a failure hands the taps back and never reads as sent. Nothing touches device storage.

const A = "a".repeat(22), B = "b".repeat(22);
let send: ReturnType<typeof vi.fn<(t: string, n: number) => Promise<SendResult>>>;
beforeEach(() => {
  vi.useFakeTimers();
  send = vi.fn(async () => "ok" as SendResult);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("cheer batching", () => {
  it("sends the taps in one POST, 1.2 s after the last one", async () => {
    const c = createCheers(send);
    c.tap(A); c.tap(A);
    await vi.advanceTimersByTimeAsync(CHEER_BATCH_MS - 100);
    c.tap(A); // restarts the quiet time
    await vi.advanceTimersByTimeAsync(CHEER_BATCH_MS - 100);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(send).toHaveBeenCalledExactlyOnceWith(A, 3);
    expect(c.stateFor(A)).toMatchObject({ sent: 3, pending: 0, failed: false });
  });

  it("leaves at once at five, and keeps one request in flight", async () => {
    let release!: (r: SendResult) => void;
    send.mockImplementationOnce(() => new Promise(res => { release = res; }));
    const c = createCheers(send);
    for (let i = 0; i < 5; i++) c.tap(A);
    expect(send).toHaveBeenCalledExactlyOnceWith(A, 5);
    c.tap(A); c.tap(A);
    await vi.advanceTimersByTimeAsync(5000);
    expect(send).toHaveBeenCalledTimes(1);
    release("ok");
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenLastCalledWith(A, 2);
    expect(c.stateFor(A).sent).toBe(7);
  });

  it("stops at ten per runner per load, and keeps runners apart", async () => {
    const c = createCheers(send);
    for (let i = 0; i < 14; i++) { c.tap(A); await vi.advanceTimersByTimeAsync(10); }
    await vi.advanceTimersByTimeAsync(CHEER_BATCH_MS);
    expect(send.mock.calls.reduce((n, call) => n + call[1], 0)).toBe(10);
    expect(c.stateFor(A).atLimit).toBe(true);
    expect(c.stateFor(B).atLimit).toBe(false);
    c.tap(B);
    await vi.advanceTimersByTimeAsync(CHEER_BATCH_MS);
    expect(send).toHaveBeenLastCalledWith(B, 1);
  });

  it("hands the taps back on a failure and retries on the next tap, never counting them sent", async () => {
    send.mockResolvedValueOnce("error");
    const c = createCheers(send);
    c.tap(A); c.tap(A);
    await vi.advanceTimersByTimeAsync(CHEER_BATCH_MS);
    expect(c.stateFor(A)).toMatchObject({ sent: 0, pending: 2, failed: true });
    c.tap(A);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenLastCalledWith(A, 3);
    expect(c.stateFor(A)).toMatchObject({ sent: 3, pending: 0, failed: false });
  });

  it("sends nothing once disposed", async () => {
    const c = createCheers(send);
    c.tap(A);
    c.dispose();
    await vi.advanceTimersByTimeAsync(CHEER_BATCH_MS * 2);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("sendCheer", () => {
  it("posts the token and count in the body and counts only a 202 as sent", async () => {
    const fetchMock = vi.fn(async () => ({ status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendCheer(A, 3)).toBe("ok");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/functions\/v1\/live-cheer$/);
    expect(JSON.parse(String(init.body))).toEqual({ t: A, n: 3 });
    for (const status of [429, 400, 503, 500]) {
      fetchMock.mockResolvedValueOnce({ status });
      expect(await sendCheer(A, 1)).toBe("error");
    }
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await sendCheer(A, 1)).toBe("error");
  });

  it("touches no device storage", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ status: 202 })));
    const spies = [Storage.prototype.setItem, Storage.prototype.getItem].map(f => vi.spyOn(Storage.prototype, f.name as "setItem"));
    await sendCheer(A, 1);
    spies.forEach(s => expect(s).not.toHaveBeenCalled());
  });
});
