import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, cleanup, waitFor } from "@testing-library/react";

const { LEAVE_MS } = vi.hoisted(() => ({ LEAVE_MS: 50 }));

// Every open session's channel is a Realtime connection the plan caps; these pin when one is held.
const rt = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  opened: 0,
  removed: 0,
  reads: 0,
  topics: [] as { topic: string; private: boolean; event: string }[],
  // The live_runs trigger's ping: content-free, on the owner's topic.
  ping: null as unknown as (topic?: string) => void,
  failJoin: false,
  throwOnChannel: false,
  // Each read takes the next gate (if any) and answers with the row as it was when asked.
  gates: [] as Promise<void>[],
}));

vi.mock("../supabase", () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: () => {
      rt.reads++;
      const data = rt.row;
      return (rt.gates.shift() ?? Promise.resolve()).then(() => ({ data, error: null }));
    },
  };
  // Modelled on realtime-js: channel(topic) hands back a same-topic channel until its leave is
  // acknowledged (removeChannel resolves then), a repeated binding is dropped, and subscribe()
  // on a leaving channel does nothing. A private join without the topic policy errors.
  type Ch = {
    topic: string; leaving: boolean; status?: (s: string) => void; binding?: () => void;
    on: (t: string, f: { event: string }, cb: () => void) => Ch; subscribe: (cb: (s: string) => void) => Ch;
  };
  const byTopic = new Map<string, Ch>();
  rt.ping = (topic = "live_runs:u1") => byTopic.forEach((ch, k) => { if (k === topic && !ch.leaving) ch.binding?.(); });
  const channel = (topic: string, opts?: { config?: { private?: boolean } }): Ch => {
    if (rt.throwOnChannel) throw new Error("no realtime");
    const existing = byTopic.get(topic);
    if (existing) return existing;
    const ch: Ch = {
      topic: `realtime:${topic}`,
      leaving: false,
      on: (t, f, cb) => {
        if (!ch.binding) rt.topics.push({ topic, private: !!opts?.config?.private, event: `${t}:${f.event}` });
        ch.binding ??= cb; return ch;
      },
      subscribe: cb => {
        if (ch.leaving) return ch;
        ch.status = cb; rt.opened++;
        queueMicrotask(() => cb(rt.failJoin ? "CHANNEL_ERROR" : "SUBSCRIBED"));
        return ch;
      },
    };
    byTopic.set(topic, ch);
    return ch;
  };
  return {
    supabase: {
      from: () => query,
      channel,
      getChannels: () => [...byTopic.values()],
      realtime: { setAuth: () => Promise.resolve() },
      removeChannel: (ch: Ch) => {
        rt.removed++; ch.leaving = true;
        // The server's leave reply lands a round trip later.
        return new Promise(resolve => setTimeout(() => {
          ch.status?.("CLOSED");
          byTopic.forEach((c, k) => { if (c === ch) byTopic.delete(k); });
          resolve("ok");
        }, LEAVE_MS));
      },
    },
  };
});

import { useLiveRun } from "./useLiveRun";

const liveRow = () => ({
  user_id: "u1", status: "live", started_at: new Date().toISOString(),
  updated_at: new Date().toISOString(), points: [], stats: {},
});

let hidden = false;
beforeEach(() => {
  rt.row = null; rt.opened = 0; rt.removed = 0; rt.reads = 0; rt.topics = []; rt.failJoin = false; hidden = false;
  rt.throwOnChannel = false; rt.gates = [];
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
});
afterEach(async () => {
  cleanup();
  // Let the unmount's leave land so the next test starts with no channel mid-leave.
  await new Promise(r => setTimeout(r, LEAVE_MS + 10));
});

const setHidden = (h: boolean) => act(() => {
  hidden = h;
  document.dispatchEvent(new Event("visibilitychange"));
});

describe("useLiveRun channel", () => {
  it("holds no channel for an account that has never gone on air, but still reads once", async () => {
    const { result } = renderHook(() => useLiveRun("u1", false));
    await waitFor(() => expect(result.current.row).toBeNull());
    expect(rt.opened).toBe(0);
  });

  it("opens one when that read finds a run live, so its updates still arrive", async () => {
    rt.row = liveRow();
    const { result } = renderHook(() => useLiveRun("u1", false));
    await waitFor(() => expect(result.current.active).toBe(true));
    expect(rt.opened).toBe(1);
  });

  it("subscribes for an account that has shared, and drops the channel while hidden", async () => {
    renderHook(() => useLiveRun("u1", true));
    await waitFor(() => expect(rt.opened).toBe(1));
    setHidden(true);
    await waitFor(() => expect(rt.removed).toBe(1));
    setHidden(false);
    await waitFor(() => expect(rt.opened).toBe(2), { timeout: 3000 });
  });

  it("reads a run that started while hidden on return", async () => {
    const { result } = renderHook(() => useLiveRun("u1", false));
    await waitFor(() => expect(result.current.row).toBeNull());
    setHidden(true);
    rt.row = liveRow();
    setHidden(false);
    await waitFor(() => expect(result.current.active).toBe(true));
  });

  it("does not read a deliberate teardown as Realtime failing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderHook(() => useLiveRun("u1", true));
      await waitFor(() => expect(rt.opened).toBe(1));
      setHidden(true);
      setHidden(false);
      await act(async () => { vi.advanceTimersByTime(LEAVE_MS + 10); });
      await waitFor(() => expect(rt.opened).toBe(2));
      await act(async () => { vi.advanceTimersByTime(2000); });
      const before = rt.reads;
      // A fallback poll would read every 2 min; none may run once the new channel is up.
      await act(async () => { vi.advanceTimersByTime(250000); });
      expect(rt.reads).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gets a working channel back after a quick hide-and-show", async () => {
    const { result } = renderHook(() => useLiveRun("u1", true));
    await waitFor(() => expect(rt.opened).toBe(1));
    setHidden(true);
    setHidden(false);
    await waitFor(() => expect(rt.opened).toBe(2), { timeout: 3000 });
    rt.row = liveRow();
    act(() => rt.ping());
    await waitFor(() => expect(result.current.active).toBe(true));
  });

  it("keeps following an account it saw live after that run's row is deleted", async () => {
    rt.row = liveRow();
    const { result } = renderHook(() => useLiveRun("u1", false));
    await waitFor(() => expect(result.current.active).toBe(true));
    rt.row = null;
    act(() => rt.ping());
    await waitFor(() => expect(result.current.row).toBeNull());
    expect(rt.removed).toBe(0);
    rt.row = liveRow();
    act(() => rt.ping());
    await waitFor(() => expect(result.current.active).toBe(true));
  });

  it("joins only the owner's private topic, listening for the content-free ping", async () => {
    renderHook(() => useLiveRun("u1", true));
    await waitFor(() => expect(rt.opened).toBe(1));
    expect(rt.topics).toEqual([{ topic: "live_runs:u1", private: true, event: "broadcast:changed" }]);
  });

  it("reads the row back on a ping, and ignores another account's topic", async () => {
    const { result } = renderHook(() => useLiveRun("u1", true));
    await waitFor(() => expect(rt.opened).toBe(1));
    await waitFor(() => expect(rt.reads).toBeGreaterThanOrEqual(2));
    const before = rt.reads;
    act(() => rt.ping("live_runs:u2"));
    expect(rt.reads).toBe(before);
    rt.row = liveRow();
    act(() => rt.ping());
    await waitFor(() => expect(result.current.active).toBe(true));
  });

  it("falls back to polling when the private join is refused (topic policy not landed yet)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      rt.failJoin = true;
      const { result } = renderHook(() => useLiveRun("u1", true));
      await waitFor(() => expect(rt.opened).toBe(1));
      await act(async () => { vi.advanceTimersByTime(10); });
      const before = rt.reads;
      rt.row = liveRow();
      await act(async () => { vi.advanceTimersByTime(120000); });
      expect(rt.reads).toBe(before + 1);
      expect(result.current.active).toBe(true);
      // Live now: the poll follows the publisher's 30s.
      await act(async () => { vi.advanceTimersByTime(30000); });
      expect(rt.reads).toBe(before + 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the newest read when an older one lands after it", async () => {
    rt.row = liveRow();
    const { result } = renderHook(() => useLiveRun("u1", true));
    await waitFor(() => expect(result.current.active).toBe(true));
    await waitFor(() => expect(rt.opened).toBe(1));
    await act(async () => { await new Promise(r => setTimeout(r, 10)); });
    let release = () => {};
    rt.gates.push(new Promise<void>(r => { release = r; }));
    act(() => rt.ping()); // slow read of the live row
    rt.row = null;
    act(() => rt.ping()); // the delete's read, answered first
    await waitFor(() => expect(result.current.row).toBeNull());
    await act(async () => { release(); await Promise.resolve(); });
    expect(result.current.row).toBeNull();
  });

  it("falls back to polling when the subscription cannot even start", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      rt.throwOnChannel = true;
      const { result } = renderHook(() => useLiveRun("u1", true));
      await act(async () => { vi.advanceTimersByTime(10); });
      rt.row = liveRow();
      await act(async () => { vi.advanceTimersByTime(120000); });
      expect(result.current.active).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes its channel on unmount", async () => {
    const { unmount } = renderHook(() => useLiveRun("u1", true));
    await waitFor(() => expect(rt.opened).toBe(1));
    unmount();
    await waitFor(() => expect(rt.removed).toBe(1));
  });
});
