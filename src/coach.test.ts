import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the network + side-effect seams so we can drive coach.ts's error mapping
// deterministically. The real ./supabase would build a client from env config.
const invokeMock = vi.fn();
vi.mock("./supabase", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invokeMock(...a) } } }));
vi.mock("./db", () => ({ flushNow: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./telemetry", () => ({ track: vi.fn() }));

import { coachPropose, coachUsage, coachDebrief, CoachServerError } from "./coach";

describe("coach server-error mapping (regression: primary invoke path)", () => {
  beforeEach(() => invokeMock.mockReset());

  it("throws a CoachServerError carrying code + usage on a server-error body", async () => {
    invokeMock.mockResolvedValue({ data: { error: "rate", code: "RATE_LIMIT", usage: { used: 5, limit: 5 } }, error: null });
    // The whole absorbServerError mechanism (refresh ring, drop stale trajectory)
    // depends on the primary invoke() path preserving code/usage — not a bare Error.
    await expect(coachPropose("hi")).rejects.toBeInstanceOf(CoachServerError);
    await expect(coachPropose("hi")).rejects.toMatchObject({ code: "RATE_LIMIT", usage: { used: 5, limit: 5 } });
  });

  it("propagates TRAJECTORY_CLOSED with its code", async () => {
    invokeMock.mockResolvedValue({ data: { error: "closed", code: "TRAJECTORY_CLOSED" }, error: null });
    await expect(coachPropose("hi")).rejects.toMatchObject({ code: "TRAJECTORY_CLOSED", usage: undefined });
  });
});

describe("coachUsage (best-effort, hides ring on failure)", () => {
  beforeEach(() => invokeMock.mockReset());

  it("returns {used,limit} on success", async () => {
    invokeMock.mockResolvedValue({ data: { used: 2, limit: 5 }, error: null });
    expect(await coachUsage()).toEqual({ used: 2, limit: 5 });
  });

  it("returns null when an old function rejects the usage action", async () => {
    invokeMock.mockResolvedValue({ data: { error: "action must be propose | critique | confirm | result" }, error: null });
    expect(await coachUsage()).toBeNull();
  });

  it("returns null on a transport error", async () => {
    invokeMock.mockResolvedValue({ data: null, error: new Error("offline") });
    expect(await coachUsage()).toBeNull();
  });
});

describe("weekly allowance (server-flagged)", () => {
  beforeEach(() => invokeMock.mockReset());
  const allowance = { used: 2, limit: 2, resetsAt: "2026-12-21T00:00:00.000Z" };

  it("carries reason and allowance on the exhausted rate-limit error, localized apart from the daily cap", async () => {
    invokeMock.mockResolvedValue({ data: { error: "x", code: "RATE_LIMIT", reason: "weekly_allowance", allowance }, error: null });
    await expect(coachPropose("hi")).rejects.toMatchObject({
      code: "RATE_LIMIT", reason: "weekly_allowance", allowance, message: expect.stringMatching(/this week/i),
    });
  });

  it("coachUsage passes the allowance through, and omits it when the server sends none", async () => {
    invokeMock.mockResolvedValue({ data: { used: 0, limit: 15, allowance }, error: null });
    expect(await coachUsage()).toEqual({ used: 0, limit: 15, allowance });
    invokeMock.mockResolvedValue({ data: { used: 0, limit: 5 }, error: null });
    expect(await coachUsage()).toEqual({ used: 0, limit: 5 });
  });
});

describe("coachDebrief (silent on every failure)", () => {
  beforeEach(() => { invokeMock.mockReset(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());
  const run = async (p: Promise<unknown>) => { await vi.runAllTimersAsync(); return p; };

  it("returns the text and asks for the debrief action of that run", async () => {
    invokeMock.mockResolvedValue({ data: { text: " Steady run. " }, error: null });
    expect(await run(coachDebrief("r1"))).toBe("Steady run.");
    expect(invokeMock.mock.calls[0]![1].body).toEqual({ action: "debrief", runId: "r1" });
  });
  it("a server refusal (not premium, limit, not eligible) is null, with no retry", async () => {
    invokeMock.mockResolvedValue({ data: { error: "x", code: "PREMIUM_REQUIRED" }, error: null });
    expect(await run(coachDebrief("r1"))).toBeNull();
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });
  it("an empty debrief is null", async () => {
    invokeMock.mockResolvedValue({ data: { text: null }, error: null });
    expect(await run(coachDebrief("r1"))).toBeNull();
  });
  it("a transport failure retries once, then is null; never throws", async () => {
    invokeMock.mockResolvedValue({ data: null, error: new Error("offline") });
    expect(await run(coachDebrief("r1"))).toBeNull();
    expect(invokeMock).toHaveBeenCalledTimes(2);
    invokeMock.mockReset();
    invokeMock.mockRejectedValue(new Error("boom"));
    expect(await run(coachDebrief("r1"))).toBeNull();
  });
});
