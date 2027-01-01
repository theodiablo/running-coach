// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// A single per-user jsonb blob with a whole-row upsert is unforgiving: the
// cache IS the next value of `data`. These tests pin the invariant that makes
// that safe — a cache we never successfully loaded is never written.

const h = vi.hoisted(() => {
  // Typed so `upsert.mock.calls[0][0]` is the upserted row, not `never`.
  type Row = { user_id: string; data: unknown; updated_at?: string };
  const upsert = vi.fn<(row: Row) => Promise<{ error: null }>>(async () => ({ error: null }));
  const state: { result: { data: unknown; error: unknown } | Error; sessionUid: string | null } = {
    result: { data: { data: { rc_runs: ["real run"] } }, error: null },
    sessionUid: "*", // "*": a live session for whichever user is asked for
  };
  // A successful upsert becomes the row the next read returns.
  const storeRow = async (row: Row) => {
    state.result = { data: { data: row.data, updated_at: row.updated_at }, error: null };
    return { error: null };
  };
  const authHeaders: string[] = [];
  return { upsert, state, authHeaders, storeRow };
});

vi.mock("./supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => {
        const id = h.state.sessionUid === "*" ? (await import("./db")).currentUserId() : h.state.sessionUid;
        if (id === null) return { data: { session: null } };
        return { data: { session: { access_token: `tok-${id}`, user: { id } } } };
      },
    },
    from: () => ({
      select: () => ({
        eq: () => {
          const q = {
            setHeader: (_name: string, value: string) => { h.authHeaders.push(value); return q; },
            maybeSingle: async () => {
              if (h.state.result instanceof Error) throw h.state.result;
              // RLS: an anonymous read sees no row, and says nothing about why.
              if (h.state.sessionUid === null) return { data: null, error: null };
              return h.state.result;
            },
          };
          return q;
        },
      }),
      upsert: h.upsert,
      // Conditional save: applies (through h.upsert) only while the row still carries the given stamp.
      update: (row: { data: unknown; updated_at: string }) => {
        const where: Record<string, string> = {};
        const q = {
          eq: (k: string, v: string) => { where[k] = v; return q; },
          select: async () => {
            const cur = await Promise.resolve(h.state.result); // a test may park a deferred read here
            if (cur instanceof Error) throw cur;
            const at = (cur.data as { updated_at?: string } | null)?.updated_at;
            if (!at || Date.parse(at) !== Date.parse(where.updated_at ?? "")) return { data: [], error: null };
            const { error } = await h.upsert({ user_id: where.user_id ?? "", ...row });
            return error ? { data: null, error } : { data: [{ updated_at: row.updated_at }], error: null };
          },
        };
        return q;
      },
    }),
  },
}));

import { openStoreWriter } from "./storeWriter";
import { db, storeGeneration, isCached, initStore, clearStore, clearOfflineMirror, forgetUnsyncedSnapshot, flushNow, isStoreLoaded, isStoreReconciled, currentUserId, subscribeStoreRefresh, subscribeStoreReconciled, OFFLINE_BOOT_MAX_AGE_MS, BOOT_READ_BUDGET_MS } from "./db";
import { UNSYNCED_STATE_KEY, OFFLINE_STATE_KEY } from "./constants";

const loadOk = (data: unknown, updatedAt?: string) => {
  h.state.result = { data: { data, ...(updatedAt ? { updated_at: updatedAt } : {}) }, error: null };
};
const loadErrors = () => { h.state.result = { data: null, error: { message: "boom" } }; };
const loadThrows = () => { h.state.result = new Error("network down"); };

// db.set debounces ~600ms; flushNow() only flushes when a write is pending.
const settle = async () => { await vi.advanceTimersByTimeAsync(700); };

describe("db store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    h.upsert.mockClear();
    h.state.sessionUid = "*";
    h.authHeaders.length = 0;
    h.upsert.mockImplementation(h.storeRow);
    vi.spyOn(console, "error").mockImplementation(() => {});
    clearStore();
  });
  afterEach(() => {
    clearStore();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("loads the row and persists writes", async () => {
    loadOk({ rc_runs: ["real run"] });
    expect(await initStore("u1")).toBe("loaded");
    expect(isStoreLoaded()).toBe(true);
    expect(await db.get("rc_runs")).toEqual(["real run"]);

    db.set("rc_plan", { weeks: [] });
    await settle();

    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.upsert.mock.calls[0]![0]).toMatchObject({
      user_id: "u1",
      data: { rc_runs: ["real run"], rc_plan: { weeks: [] } },
    });
  });

  it("isCached: the held value or a defaults-extended copy of it, not one from before an adopted row", async () => {
    const held = { a: 1, nested: { x: 1 } };
    loadOk({ rc_settings: held });
    await initStore("u1");
    expect(isCached("rc_settings", held)).toBe(true);
    expect(isCached("rc_settings", { ...held, extraDefault: false })).toBe(true);
    expect(isCached("rc_settings", { ...held, a: 2 })).toBe(false);
    expect(isCached("rc_settings", { ...held, nested: { x: 1 } })).toBe(false);
    expect(isCached("rc_settings", null)).toBe(false);
    expect(isCached("rc_missing", held)).toBe(false);
  });

  it("treats an absent row as a loaded, writable empty store (new user)", async () => {
    h.state.result = { data: null, error: null };
    expect(await initStore("new-user")).toBe("loaded");
    expect(isStoreLoaded()).toBe(true);

    db.set("rc_settings", { onboarded: true });
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1);
  });

  // The regression. A failed read used to fall back to `cache = {}` while
  // staying writable, so the first write replaced the user's runs and plan
  // with a blank slate.
  it("never writes after a failed read (PostgREST error)", async () => {
    loadErrors();
    expect(await initStore("u1")).toBe("failed");
    expect(isStoreLoaded()).toBe(false);

    db.set("rc_settings", { onboarded: true });
    await settle();
    await flushNow();

    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("never writes after a thrown read (offline / aborted fetch)", async () => {
    loadThrows();
    expect(await initStore("u1")).toBe("failed");

    db.set("rc_runs", []);
    db.set("rc_plan", null);
    await settle();
    await flushNow();

    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("recovers on a successful retry and writes the real blob", async () => {
    loadThrows();
    expect(await initStore("u1")).toBe("failed");
    db.set("rc_settings", { onboarded: true });
    await settle();
    expect(h.upsert).not.toHaveBeenCalled();

    loadOk({ rc_runs: ["real run"], rc_plan: { weeks: [1] } });
    expect(await initStore("u1")).toBe("loaded");
    // The retry's blob wins; the write attempted while unloaded is gone, not
    // merged on top of a phantom empty state.
    expect(await db.get("rc_runs")).toEqual(["real run"]);
    expect(await db.get("rc_settings")).toBeNull();

    db.set("rc_settings", { onboarded: true });
    await settle();
    expect(h.upsert.mock.calls[0]![0]).toMatchObject({
      data: { rc_runs: ["real run"], rc_plan: { weeks: [1] }, rc_settings: { onboarded: true } },
    });
  });

  it("does not carry one account's cache onto another's row", async () => {
    loadOk({ rc_runs: ["user one run"] });
    await initStore("u1");

    // Second user's load fails: the cache must not still hold u1's runs, and
    // nothing may be written under u2.
    loadThrows();
    expect(await initStore("u2")).toBe("failed");
    expect(currentUserId()).toBe("u2");
    expect(await db.get("rc_runs")).toBeNull();

    db.set("rc_settings", { onboarded: true });
    await settle();
    await flushNow();
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("stops writing once the store is cleared on sign-out", async () => {
    loadOk({ rc_runs: [] });
    await initStore("u1");
    clearStore();
    expect(isStoreLoaded()).toBe(false);

    db.set("rc_runs", ["written while signed out"]);
    await settle();
    await flushNow();
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("flushNow persists a pending write immediately", async () => {
    loadOk({});
    await initStore("u1");
    db.set("rc_runs", ["pending"]);
    expect(h.upsert).not.toHaveBeenCalled();

    await flushNow();
    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.upsert.mock.calls[0]![0]).toMatchObject({ data: { rc_runs: ["pending"] } });
  });
});

// Two devices online at once: the one that loaded first must not overwrite what the other saved meanwhile.
describe("db store — another device wrote meanwhile", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    h.upsert.mockClear();
    h.state.sessionUid = "*";
    h.authHeaders.length = 0;
    h.upsert.mockImplementation(h.storeRow);
    vi.spyOn(console, "error").mockImplementation(() => {});
    clearStore();
  });
  afterEach(() => {
    clearStore();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const run = (id: string, date: string) => ({ id, date, km: 5 });
  const at = (ms: number) => new Date(ms).toISOString();

  it("keeps runs imported elsewhere when a stale device saves", async () => {
    loadOk({ rc_runs: [run("june", "2026-06-05")], rc_settings: { a: 1 } }, at(Date.now() - 60_000));
    await initStore("u1");
    const refreshed = vi.fn();
    const unsub = subscribeStoreRefresh(refreshed);

    // The web app imports older runs while this device sits open on the pre-import row.
    loadOk({ rc_runs: [run("june", "2026-06-05"), run("march", "2026-03-21")], rc_settings: { a: 1 } }, at(Date.now() - 1000));
    db.set("rc_settings", { a: 2 });
    await settle();

    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.upsert.mock.calls[0]![0].data).toEqual({
      rc_runs: [run("june", "2026-06-05"), run("march", "2026-03-21")],
      rc_settings: { a: 2 },
    });
    expect(refreshed).toHaveBeenCalledTimes(1);
    unsub();
  });

  it("merges runs by id when both devices changed the log", async () => {
    loadOk({ rc_runs: [run("b", "2026-06-02"), run("a", "2026-06-01")] }, at(Date.now() - 60_000));
    await initStore("u1");
    loadOk({ rc_runs: [run("b", "2026-06-02"), run("a", "2026-06-01"), run("old", "2026-03-01")] }, at(Date.now() - 1000));

    db.set("rc_runs", [run("c", "2026-06-03"), run("b", "2026-06-02")]); // added c, deleted a
    await settle();

    expect(h.upsert.mock.calls[0]![0].data).toEqual({
      rc_runs: [run("c", "2026-06-03"), run("b", "2026-06-02"), run("old", "2026-03-01")],
    });
  });

  it("checks only the timestamp when nothing changed elsewhere, and writes over its own row freely", async () => {
    loadOk({ rc_runs: [] }, at(Date.now() - 60_000));
    await initStore("u1");
    const refreshed = vi.fn();
    const unsub = subscribeStoreRefresh(refreshed);
    db.set("rc_runs", [run("a", "2026-06-01")]);
    await settle();
    db.set("rc_runs", [run("b", "2026-06-02"), run("a", "2026-06-01")]);
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(2);
    expect(h.upsert.mock.calls[1]![0].data).toEqual({ rc_runs: [run("b", "2026-06-02"), run("a", "2026-06-01")] });
    expect(refreshed).not.toHaveBeenCalled();
    unsub();
  });

  it("a foreign write stamped by a slower clock still counts as a foreign write", async () => {
    loadOk({ rc_runs: [] }, at(Date.now() - 1000));
    await initStore("u1");
    loadOk({ rc_runs: [run("x", "2026-01-01")] }, at(Date.now() - 3_600_000));
    db.set("rc_notes", "n");
    await settle();
    expect(h.upsert.mock.calls[0]![0].data).toEqual({ rc_runs: [run("x", "2026-01-01")], rc_notes: "n" });
  });

  it("does not save when the pre-save check cannot reach the server, and retries", async () => {
    loadOk({ rc_runs: [] }, at(Date.now() - 60_000));
    await initStore("u1");
    loadThrows();
    db.set("rc_notes", "n");
    await settle();
    expect(h.upsert).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(UNSYNCED_STATE_KEY)!).data).toEqual({ rc_runs: [], rc_notes: "n" });
    loadOk({ rc_runs: [] }, at(Date.now() - 60_000));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(h.upsert).toHaveBeenCalledTimes(1);
  });
});

// A run saved offline used to live only in memory: the failed upsert was logged
// and forgotten, so killing the app before reconnecting lost the run for good
// (only its route trace survived, as an orphan). These pin the durability path:
// snapshot on every attempt, retry on reconnect/timer, restore on next boot.
describe("db store — offline durability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    h.upsert.mockClear();
    h.state.sessionUid = "*";
    h.authHeaders.length = 0;
    h.upsert.mockImplementation(h.storeRow);
    vi.spyOn(console, "error").mockImplementation(() => {});
    clearStore();
  });
  afterEach(() => {
    clearStore();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps a snapshot after a failed flush and syncs it on reconnect", async () => {
    loadOk({});
    await initStore("u1");
    h.upsert.mockResolvedValueOnce({ error: { message: "offline" } as never });

    db.set("rc_runs", ["saved offline"]);
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeTruthy();

    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(10);
    expect(h.upsert).toHaveBeenCalledTimes(2);
    expect(h.upsert.mock.calls[1]![0]).toMatchObject({ data: { rc_runs: ["saved offline"] } });
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
  });

  it("retries a failed flush on its own timer", async () => {
    loadOk({});
    await initStore("u1");
    h.upsert.mockResolvedValueOnce({ error: { message: "offline" } as never });

    db.set("rc_runs", ["saved offline"]);
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(31_000);
    expect(h.upsert).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
  });

  it("flushNow retries a failed save at once instead of waiting for the timer", async () => {
    loadOk({});
    await initStore("u1");
    h.upsert.mockResolvedValueOnce({ error: { message: "offline" } as never });
    db.set("rc_runs", ["saved offline"]);
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1);

    await flushNow();
    expect(h.upsert).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
  });

  it("restores a newer snapshot over the server row on boot, then re-flushes it", async () => {
    const now = Date.now();
    localStorage.setItem(UNSYNCED_STATE_KEY, JSON.stringify({
      userId: "u1", data: { rc_runs: ["offline run"] }, savedAt: now,
    }));
    loadOk({ rc_runs: ["server run"] }, new Date(now - 60_000).toISOString());

    expect(await initStore("u1")).toBe("loaded");
    expect(await db.get("rc_runs")).toEqual(["offline run"]);

    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.upsert.mock.calls[0]![0]).toMatchObject({ data: { rc_runs: ["offline run"] } });
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
  });

  it("drops a snapshot superseded by a newer server write (another device won)", async () => {
    const now = Date.now();
    localStorage.setItem(UNSYNCED_STATE_KEY, JSON.stringify({
      userId: "u1", data: { rc_runs: ["stale offline run"] }, savedAt: now - 120_000,
    }));
    loadOk({ rc_runs: ["server run"] }, new Date(now).toISOString());

    expect(await initStore("u1")).toBe("loaded");
    expect(await db.get("rc_runs")).toEqual(["server run"]);
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
    await settle();
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("leaves another account's snapshot untouched and unapplied", async () => {
    localStorage.setItem(UNSYNCED_STATE_KEY, JSON.stringify({
      userId: "u2", data: { rc_runs: ["u2's run"] }, savedAt: Date.now(),
    }));
    loadOk({ rc_runs: ["u1's run"] });

    expect(await initStore("u1")).toBe("loaded");
    expect(await db.get("rc_runs")).toEqual(["u1's run"]);
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeTruthy(); // kept for u2's next sign-in
  });

  it("drops the runner's own unsynced snapshot at their sign-out, never another account's", async () => {
    loadOk({});
    await initStore("u1");
    h.upsert.mockResolvedValueOnce({ error: { message: "offline" } as never });
    db.set("rc_runs", ["saved offline"]);
    await settle();
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeTruthy();

    forgetUnsyncedSnapshot();
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeTruthy(); // only once the sign-out lands
    forgetUnsyncedSnapshot(false); // the sign-out failed: still signed in
    clearStore();
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeTruthy();

    loadOk({});
    await initStore("u1");
    forgetUnsyncedSnapshot();
    clearStore();
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();

    loadOk({});
    await initStore("u1");
    localStorage.setItem(UNSYNCED_STATE_KEY, JSON.stringify({ userId: "u2", data: {}, savedAt: Date.now() }));
    forgetUnsyncedSnapshot();
    clearStore();
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeTruthy();
  });
});

// Offline cold start: the last server-confirmed blob is mirrored locally and boots the store when the read fails,
// then is reconciled against the live row before anything may be upserted over it.
describe("db store — offline boot", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    h.upsert.mockClear();
    h.state.sessionUid = "*";
    h.authHeaders.length = 0;
    h.upsert.mockImplementation(h.storeRow);
    vi.spyOn(console, "error").mockImplementation(() => {});
    clearStore();
  });
  afterEach(() => {
    clearStore();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const iso = (t: number) => new Date(t).toISOString();
  // A successful session yesterday leaves a mirror behind; the next boot's
  // read fails (offline).
  const bootOffline = async (data: unknown, serverAt: number) => {
    loadOk(data, iso(serverAt));
    expect(await initStore("u1")).toBe("loaded");
    loadThrows();
    return initStore("u1");
  };

  it("boots read-write from the mirror when the load fails, without upserting", async () => {
    expect(await bootOffline({ rc_runs: ["mirrored run"] }, Date.now() - 60_000)).toBe("offline");
    expect(isStoreLoaded()).toBe(true);
    expect(await db.get("rc_runs")).toEqual(["mirrored run"]);

    // A write while still offline: kept locally (snapshot), never upserted —
    // the row must be reconciled before it may be replaced.
    db.set("rc_notes", "written offline");
    await settle();
    expect(h.upsert).not.toHaveBeenCalled();
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeTruthy();
  });

  it("is reconciled only once the live row has been read: not offline-pending, not after a failed load", async () => {
    expect(await bootOffline({ rc_runs: ["mirrored run"] }, Date.now() - 60_000)).toBe("offline");
    expect(isStoreLoaded()).toBe(true);
    expect(isStoreReconciled()).toBe(false);
    // Still offline: the retry's reconcile read fails, so nothing changes.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(isStoreReconciled()).toBe(false);
    loadOk({ rc_runs: ["mirrored run"] }, iso(Date.now() - 60_000));
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(10);
    expect(isStoreReconciled()).toBe(true);
    clearStore();
    expect(isStoreReconciled()).toBe(false);
  });

  it("a plain online boot is reconciled at once, a failed one never", async () => {
    loadOk({ rc_runs: [] }, iso(Date.now() - 60_000));
    expect(await initStore("u1")).toBe("loaded");
    expect(isStoreReconciled()).toBe(true);
    clearStore();
    localStorage.clear();
    loadThrows();
    expect(await initStore("u1")).toBe("failed");
    expect(isStoreReconciled()).toBe(false);
  });

  it("flushes offline writes after reconciling against an unchanged server row", async () => {
    const serverAt = Date.now() - 60_000;
    expect(await bootOffline({ rc_runs: ["mirrored run"] }, serverAt)).toBe("offline");
    db.set("rc_notes", "written offline");
    await settle();
    expect(h.upsert).not.toHaveBeenCalled();

    // Connectivity returns; the row is unchanged, so the local state wins.
    loadOk({ rc_runs: ["mirrored run"] }, iso(serverAt));
    await vi.advanceTimersByTimeAsync(31_000); // retry timer
    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.upsert.mock.calls[0]![0]).toMatchObject({
      user_id: "u1",
      data: { rc_runs: ["mirrored run"], rc_notes: "written offline" },
    });
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
  });

  it("adopts a newer server row on reconnect when nothing was written locally", async () => {
    expect(await bootOffline({ rc_runs: ["old"] }, Date.now() - 60_000)).toBe("offline");
    const refreshed = vi.fn();
    const unsub = subscribeStoreRefresh(refreshed);

    loadOk({ rc_runs: ["written by another device"] }, iso(Date.now() + 1000));
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(10);

    expect(await db.get("rc_runs")).toEqual(["written by another device"]);
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(h.upsert).not.toHaveBeenCalled(); // read-only session: nothing to write back
    unsub();
  });

  it("merges offline edits with a foreign server write instead of dropping either", async () => {
    expect(await bootOffline({ rc_runs: ["old"] }, Date.now() - 60_000)).toBe("offline");
    db.set("rc_notes", "kept");
    await settle();

    loadOk({ rc_runs: ["newer elsewhere"] }, iso(Date.now() + 60_000));
    const refreshed = vi.fn();
    const unsub = subscribeStoreRefresh(refreshed);
    await vi.advanceTimersByTimeAsync(31_000);

    expect(await db.get("rc_runs")).toEqual(["newer elsewhere"]);
    expect(await db.get("rc_notes")).toBe("kept");
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.upsert.mock.calls[0]![0]).toMatchObject({ data: { rc_runs: ["newer elsewhere"], rc_notes: "kept" } });
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
    unsub();
  });

  it("restores an unsynced snapshot newer than the mirror on an offline boot", async () => {
    loadOk({ rc_runs: ["mirrored"] }, iso(Date.now() - 60_000));
    expect(await initStore("u1")).toBe("loaded");
    // A run saved offline in a later session whose flush never landed.
    localStorage.setItem(UNSYNCED_STATE_KEY, JSON.stringify({
      userId: "u1", data: { rc_runs: ["mirrored", "saved offline"] }, savedAt: Date.now() + 1000,
    }));
    loadThrows();
    expect(await initStore("u1")).toBe("offline");
    expect(await db.get("rc_runs")).toEqual(["mirrored", "saved offline"]);
  });

  it("refuses a mirror older than the age cap", async () => {
    localStorage.setItem(OFFLINE_STATE_KEY, JSON.stringify({
      userId: "u1", data: { rc_runs: ["ancient"] },
      serverUpdatedAt: 0, savedAt: Date.now() - OFFLINE_BOOT_MAX_AGE_MS - 1000,
    }));
    loadThrows();
    expect(await initStore("u1")).toBe("failed");
    expect(isStoreLoaded()).toBe(false);
  });

  it("never boots one account from another's mirror", async () => {
    loadOk({ rc_runs: ["u1's runs"] }, iso(Date.now()));
    expect(await initStore("u1")).toBe("loaded");
    loadThrows();
    expect(await initStore("u2")).toBe("failed");
    expect(await db.get("rc_runs")).toBeNull();
  });

  it("clearOfflineMirror (explicit sign-out) removes the mirror; clearStore does NOT", async () => {
    loadOk({ rc_runs: ["private"] }, iso(Date.now()));
    expect(await initStore("u1")).toBe("loaded");
    expect(localStorage.getItem(OFFLINE_STATE_KEY)).toBeTruthy();

    // clearStore runs on every null-session state, including the transient
    // ones an offline cold start produces — it must not destroy the offline
    // boot. Only the explicit sign-out clear does.
    clearStore();
    expect(localStorage.getItem(OFFLINE_STATE_KEY)).toBeTruthy();
    loadThrows();
    expect(await initStore("u1")).toBe("offline");

    clearOfflineMirror();
    expect(localStorage.getItem(OFFLINE_STATE_KEY)).toBeNull();
    clearStore();
    expect(await initStore("u1")).toBe("failed");
  });

  // The mirror must hold the SERVER row, never the post-restoreSnapshot cache:
  // a mirror claiming unconfirmed local writes as server-confirmed would later
  // reconcile them away as "no local edits" and delete the snapshot backup.
  it("keeps an unconfirmed snapshot alive across an online boot + offline boot + reconcile", async () => {
    const now = Date.now();
    // A run saved offline in a previous session; its flush never landed.
    localStorage.setItem(UNSYNCED_STATE_KEY, JSON.stringify({
      userId: "u1", data: { rc_runs: ["offline run"] }, savedAt: now,
    }));
    // Online boot: snapshot restored over the server row, but the process dies
    // before the scheduled flush lands (simulated by not advancing timers).
    loadOk({ rc_runs: ["server run"] }, iso(now - 60_000));
    expect(await initStore("u1")).toBe("loaded");
    expect(await db.get("rc_runs")).toEqual(["offline run"]);
    clearStore(); // process killed: timers gone, localStorage intact

    // Next boot is offline: the mirror boots the store and the snapshot —
    // still newer than the last CONFIRMED server write — is layered on top.
    loadThrows();
    expect(await initStore("u1")).toBe("offline");
    expect(await db.get("rc_runs")).toEqual(["offline run"]);

    // Reconnect: the row is unchanged server-side, so the offline run wins and
    // finally syncs instead of being adopted away.
    loadOk({ rc_runs: ["server run"] }, iso(now - 60_000));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(h.upsert).toHaveBeenCalled();
    const lastCall = h.upsert.mock.calls[h.upsert.mock.calls.length - 1]![0];
    expect(lastCall).toMatchObject({ data: { rc_runs: ["offline run"] } });
  });

  // flush() also runs on pagehide, where Android freezes the WebView mid-await:
  // the snapshot must be on disk BEFORE the reconcile read, or an offline save
  // dies with the process.
  it("snapshots an offline write before the reconcile read resolves", async () => {
    expect(await bootOffline({ rc_runs: ["mirrored"] }, Date.now() - 60_000)).toBe("offline");
    db.set("rc_notes", "written offline");
    // A reconcile read that never resolves (dead network, frozen WebView).
    h.state.result = new Promise(() => {}) as never;
    await vi.advanceTimersByTimeAsync(700);
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeTruthy();
    expect(h.upsert).not.toHaveBeenCalled();
  });
});

// A weak network (a race start line): the boot read must never mistake an anonymous answer for
// an empty account, must not hold the splash when a mirror can open the app, and failed syncs
// must back off rather than re-send the whole blob every 30s.
describe("db store — weak network", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    h.upsert.mockClear();
    h.state.sessionUid = "*";
    h.authHeaders.length = 0;
    h.upsert.mockImplementation(h.storeRow);
    vi.spyOn(console, "error").mockImplementation(() => {});
    clearStore();
  });
  afterEach(() => {
    clearStore();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const iso = (t: number) => new Date(t).toISOString();
  const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>(r => { resolve = r; });
    return { promise, resolve };
  };
  const seedMirror = async (data: unknown, serverAt: number) => {
    loadOk(data, iso(serverAt));
    expect(await initStore("u1")).toBe("loaded");
  };

  it("pins the session's own token to the boot read", async () => {
    loadOk({ rc_runs: [] });
    await initStore("u1");
    expect(h.authHeaders).toEqual(["Bearer tok-u1"]);
  });

  it("never reads an anonymous 'no row' as a new account (refresh failed, token expired)", async () => {
    await seedMirror({ rc_runs: ["real run"] }, Date.now() - 60_000);
    const mirror = localStorage.getItem(OFFLINE_STATE_KEY);
    h.state.sessionUid = null;
    expect(await initStore("u1")).toBe("offline");
    expect(await db.get("rc_runs")).toEqual(["real run"]);
    expect(localStorage.getItem(OFFLINE_STATE_KEY)).toBe(mirror);

    clearStore();
    localStorage.clear();
    expect(await initStore("u1")).toBe("failed");
    expect(isStoreLoaded()).toBe(false);
  });

  it("an anonymous reconcile read never adopts an empty row over the mirror", async () => {
    await seedMirror({ rc_runs: ["real run"] }, Date.now() - 60_000);
    loadThrows();
    expect(await initStore("u1")).toBe("offline");
    loadOk({ rc_runs: ["real run"] }, iso(Date.now() - 60_000));
    h.state.sessionUid = null;
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(10);
    expect(await db.get("rc_runs")).toEqual(["real run"]);
    expect(isStoreReconciled()).toBe(false);
  });

  it("opens from the mirror when the read outruns the budget, then reconciles on the late read", async () => {
    const serverAt = Date.now() - 60_000;
    await seedMirror({ rc_runs: ["mirrored"] }, serverAt);
    const late = deferred<{ data: unknown; error: null }>();
    h.state.result = late.promise as never;
    const booting = initStore("u1");
    await vi.advanceTimersByTimeAsync(BOOT_READ_BUDGET_MS);
    expect(await booting).toBe("slow");
    expect(await db.get("rc_runs")).toEqual(["mirrored"]);
    expect(isStoreReconciled()).toBe(false);

    const refreshed = vi.fn();
    const unsub = subscribeStoreRefresh(refreshed);
    late.resolve({ data: { data: { rc_runs: ["mirrored"] }, updated_at: iso(serverAt) }, error: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(isStoreReconciled()).toBe(true);
    expect(refreshed).not.toHaveBeenCalled(); // unchanged row: no remount
    // The late read WAS the reconcile: no second read or upsert on the retry timer.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.upsert).not.toHaveBeenCalled();
    unsub();
  });

  it("a late read carrying another device's newer write is adopted", async () => {
    await seedMirror({ rc_runs: ["mirrored"] }, Date.now() - 60_000);
    const late = deferred<{ data: unknown; error: null }>();
    h.state.result = late.promise as never;
    const booting = initStore("u1");
    await vi.advanceTimersByTimeAsync(BOOT_READ_BUDGET_MS);
    expect(await booting).toBe("slow");
    const refreshed = vi.fn();
    const unsub = subscribeStoreRefresh(refreshed);
    late.resolve({ data: { data: { rc_runs: ["from the web"] }, updated_at: iso(Date.now()) }, error: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(await db.get("rc_runs")).toEqual(["from the web"]);
    expect(refreshed).toHaveBeenCalledTimes(1);
    unsub();
  });

  it("a write made before the late read lands is synced once it reconciles", async () => {
    const serverAt = Date.now() - 60_000;
    await seedMirror({ rc_runs: ["mirrored"] }, serverAt);
    const late = deferred<{ data: unknown; error: null }>();
    h.state.result = late.promise as never;
    const booting = initStore("u1");
    await vi.advanceTimersByTimeAsync(BOOT_READ_BUDGET_MS);
    expect(await booting).toBe("slow");
    db.set("rc_notes", "at the start line");
    late.resolve({ data: { data: { rc_runs: ["mirrored"] }, updated_at: iso(serverAt) }, error: null });
    h.state.result = { data: { data: { rc_runs: ["mirrored"] }, updated_at: iso(serverAt) }, error: null };
    await vi.advanceTimersByTimeAsync(700);
    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.upsert.mock.calls[0]![0]).toMatchObject({ data: { rc_runs: ["mirrored"], rc_notes: "at the start line" } });
  });

  it("without a mirror, a slow read is waited for rather than failed", async () => {
    const late = deferred<{ data: unknown; error: null }>();
    h.state.result = late.promise as never;
    const booting = initStore("u1");
    await vi.advanceTimersByTimeAsync(BOOT_READ_BUDGET_MS * 3);
    late.resolve({ data: { data: { rc_runs: ["server"] } }, error: null });
    expect(await booting).toBe("loaded");
    expect(await db.get("rc_runs")).toEqual(["server"]);
  });

  it("backs off failed syncs instead of re-sending every 30s", async () => {
    loadOk({});
    await initStore("u1");
    h.upsert.mockImplementation(async () => ({ error: { message: "offline" } as never }));
    db.set("rc_runs", ["saved offline"]);
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.upsert).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.upsert).toHaveBeenCalledTimes(2); // second wait is 60s
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.upsert).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // 120s, 240s, then capped at 300s: 4 more attempts in 10 minutes, not 20.
    expect(h.upsert.mock.calls.length).toBeLessThanOrEqual(6);

    // Back online: synced at once, and the backoff starts over.
    h.upsert.mockImplementation(h.storeRow);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(10);
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
  });

  it("never runs two upserts at once; a write made mid-flight follows the first", async () => {
    loadOk({});
    await initStore("u1");
    const first = deferred<{ error: null }>();
    h.upsert.mockImplementationOnce(() => first.promise);
    db.set("rc_runs", ["a"]);
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1);

    db.set("rc_runs", ["a", "b"]);
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1); // still waiting on the first
    expect(JSON.parse(localStorage.getItem(UNSYNCED_STATE_KEY)!).data).toEqual({ rc_runs: ["a", "b"] });

    first.resolve({ error: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(h.upsert).toHaveBeenCalledTimes(2);
    expect(h.upsert.mock.calls[1]![0]).toMatchObject({ data: { rc_runs: ["a", "b"] } });
    expect(JSON.parse(localStorage.getItem(OFFLINE_STATE_KEY)!).data).toEqual({ rc_runs: ["a", "b"] });
    expect(localStorage.getItem(UNSYNCED_STATE_KEY)).toBeNull();
  });

  it("an adopting reconcile never re-stamps the server's own row, even when asked again mid-read", async () => {
    await seedMirror({ rc_runs: ["mirrored"] }, Date.now() - 60_000);
    loadThrows();
    expect(await initStore("u1")).toBe("offline");
    const read = deferred<{ data: unknown; error: null }>();
    h.state.result = read.promise as never;
    window.dispatchEvent(new Event("online")); // reconcile read goes out
    window.dispatchEvent(new Event("online")); // asked again while it is on the wire
    read.resolve({ data: { data: { rc_runs: ["from the web"] }, updated_at: iso(Date.now()) }, error: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(await db.get("rc_runs")).toEqual(["from the web"]);
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("an adopting reconcile resets the backoff for the next failure", async () => {
    await seedMirror({ rc_runs: ["mirrored"] }, Date.now() - 60_000);
    loadThrows();
    expect(await initStore("u1")).toBe("offline");
    await vi.advanceTimersByTimeAsync(30_000 + 60_000 + 120_000); // three unreachable reconciles
    loadOk({ rc_runs: ["mirrored"] }, iso(Date.now() - 60_000));
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(10);
    expect(isStoreReconciled()).toBe(true);
    h.upsert.mockImplementation(async () => ({ error: { message: "offline" } as never }));
    db.set("rc_notes", "x");
    await settle();
    expect(h.upsert).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.upsert).toHaveBeenCalledTimes(2); // 30s, not the 240s the offline stretch had reached
  });

  it("a re-saved snapshot keeps its edit's time, so it never outranks a later foreign write", async () => {
    loadOk({});
    await initStore("u1");
    h.upsert.mockImplementation(async () => ({ error: { message: "offline" } as never }));
    db.set("rc_notes", "edited");
    const editedAt = Date.now();
    await settle();
    await vi.advanceTimersByTimeAsync(5 * 60_000); // retries re-save the snapshot
    expect(JSON.parse(localStorage.getItem(UNSYNCED_STATE_KEY)!).savedAt).toBe(editedAt);
  });

  it("tells subscribers when a slow boot reconciles without a remount", async () => {
    const serverAt = Date.now() - 60_000;
    await seedMirror({ rc_runs: ["mirrored"] }, serverAt);
    const late = deferred<{ data: unknown; error: null }>();
    h.state.result = late.promise as never;
    const booting = initStore("u1");
    await vi.advanceTimersByTimeAsync(BOOT_READ_BUDGET_MS);
    expect(await booting).toBe("slow");
    const reconciled = vi.fn();
    const unsub = subscribeStoreReconciled(reconciled);
    late.resolve({ data: { data: { rc_runs: ["mirrored"] }, updated_at: iso(serverAt) }, error: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(reconciled).toHaveBeenCalledTimes(1);
    unsub();
  });
});

describe("db store — merges that the UI has not seen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    h.upsert.mockClear();
    h.state.sessionUid = "*";
    h.authHeaders.length = 0;
    h.upsert.mockImplementation(h.storeRow);
    vi.spyOn(console, "error").mockImplementation(() => {});
    clearStore();
  });
  afterEach(() => {
    clearStore();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const run = (id: string, date: string) => ({ id, date, km: 5 });
  const at = (ms: number) => new Date(ms).toISOString();
  const serverRuns = () => ((h.state.result as { data: { data: { rc_runs: unknown[] } } }).data.data.rc_runs);

  it.each([
    ["remounts the hub: its writer is retired at once, before React unmounts it", true],
    ["keeps the hub (a recording): its writer goes on writing", false],
  ])("a merged-in foreign write that %s", async (_label, remounts) => {
    const mine = run("june", "2026-06-05");
    loadOk({ rc_runs: [mine] }, at(Date.now() - 60_000));
    await initStore("u1");
    const writer = openStoreWriter();
    const before = storeGeneration();
    const unsub = subscribeStoreRefresh(() => remounts);

    loadOk({ rc_runs: [mine, run("march", "2026-03-21")] }, at(Date.now() - 1000));
    db.set("rc_notes", "a");
    await settle();

    expect(storeGeneration() !== before).toBe(remounts);
    expect(writer.live()).toBe(!remounts);
    expect(writer.set("rc_notes", "b")).toBe(!remounts);
    unsub();
  });

  it("a recorder that blocks the remount cannot delete the merged-in runs with its stale list", async () => {
    const mine = run("june", "2026-06-05");
    loadOk({ rc_runs: [mine] }, at(Date.now() - 60_000));
    await initStore("u1");
    const unsub = subscribeStoreRefresh(() => false); // recording in progress: no remount

    loadOk({ rc_runs: [mine, run("march", "2026-03-21")] }, at(Date.now() - 1000));
    db.set("rc_notes", "a");
    await settle();
    expect(serverRuns()).toEqual([mine, run("march", "2026-03-21")]);

    // The recorder finishes and saves the run list its stale state holds, plus the new run.
    db.set("rc_runs", [run("new", "2026-12-19"), mine]);
    await settle();
    expect(serverRuns()).toEqual([run("new", "2026-12-19"), mine, run("march", "2026-03-21")]);
    unsub();
  });

  it("restores a snapshot by merging from its own ancestor, even when the other device's clock is behind", async () => {
    const t0 = Date.now();
    loadOk({ rc_runs: [run("a", "2026-06-01")] }, at(t0 - 60_000));
    await initStore("u1");
    h.upsert.mockImplementation(async () => ({ error: { message: "offline" } as never }));
    db.set("rc_runs", [run("mine", "2026-06-02"), run("a", "2026-06-01")]);
    await settle();
    clearStore();

    // Another device wrote meanwhile, stamping a time older than this device's edit.
    loadOk({ rc_runs: [run("a", "2026-06-01"), run("theirs", "2026-05-01")] }, at(t0 - 30_000));
    h.upsert.mockImplementation(h.storeRow);
    expect(await initStore("u1")).toBe("loaded");
    await settle();
    expect(serverRuns()).toEqual([run("mine", "2026-06-02"), run("a", "2026-06-01"), run("theirs", "2026-05-01")]);
  });

  it.each(["online", "offline"] as const)("a snapshot saved from a stale UI still merges on the next %s boot", async mode => {
    const mine = run("june", "2026-06-05");
    loadOk({ rc_runs: [mine] }, at(Date.now() - 60_000));
    await initStore("u1");
    const unsub = subscribeStoreRefresh(() => false);
    loadOk({ rc_runs: [mine, run("march", "2026-03-21")] }, at(Date.now() - 1000));
    db.set("rc_notes", "a");
    await settle(); // merged and saved; the UI never remounted
    const row = h.state.result;
    h.state.result = new Promise(() => {}) as never; // the app is frozen mid-read (pagehide)
    db.set("rc_runs", [run("new", "2026-12-19"), mine]); // stale list, snapshotted before the read
    await settle();
    unsub();
    clearStore();
    h.state.result = row;
    if (mode === "offline") {
      loadThrows();
      expect(await initStore("u1")).toBe("offline");
      h.state.result = row as never;
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(10);
    } else {
      expect(await initStore("u1")).toBe("loaded");
    }
    await settle();
    expect(serverRuns()).toEqual([run("new", "2026-12-19"), mine, run("march", "2026-03-21")]);
  });

  it("never merges into a row that vanished: nothing is written", async () => {
    loadOk({ rc_runs: [run("a", "2026-06-01")] }, at(Date.now() - 60_000));
    await initStore("u1");
    h.state.result = { data: null, error: null };
    db.set("rc_notes", "x");
    await settle();
    expect(h.upsert).not.toHaveBeenCalled();
  });
});
