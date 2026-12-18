// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { LIVE_PUBLISHED_KEY, LIVE_PUBLISH_TOKEN_KEY, LIVE_RUN_KEY, LIVE_SHARE_KEY, LIVE_SHARE_LINK_KEY, RESUME_MAX_AGE_MS } from "../constants";

// The publisher decides WHEN to hit the network and WITH WHICH verb: publish off GPS fixes
// (never a timer), at most every 30s, status transitions jumping the queue; INSERT opens a
// broadcast and UPDATE continues it, since only INSERT is premium-gated. Driven against a
// mocked Supabase client.

const h = vi.hoisted(() => {
  // `message` matters as well as `code`: two different constraints both surface
  // as 23505 here (the primary key, and the share_token unique index), and only
  // the message tells them apart.
  type DbError = { code?: string; message?: string };
  const insert = vi.fn<(row: Record<string, unknown>) => Promise<{ error: DbError | null }>>(
    async () => ({ error: null }));
  // Deletes are a lazy chainable builder like the real client: `.eq()` narrows
  // and the await runs delExec — so token-scoped deletes (`.eq(user_id).eq(
  // publish_token)`) work against the mock too. Stub RESULTS via delExec.
  const delExec = vi.fn<() => Promise<{ error: DbError | null }>>(async () => ({ error: null }));
  type DelBuilder = { eq: (col: string, val: string) => DelBuilder } & PromiseLike<{ error: DbError | null }>;
  const delEq = vi.fn<(col: string, val: string) => DelBuilder>();
  const mkDelBuilder = (): DelBuilder => ({
    eq: delEq as unknown as DelBuilder["eq"],
    then: (onF, onR) => delExec().then(onF, onR),
  });
  delEq.mockImplementation(() => mkDelBuilder());
  const del = vi.fn(() => ({ eq: delEq }));
  const updateSelect = vi.fn<() => Promise<{ data: unknown[] | null; error: DbError | null }>>(
    async () => ({ data: [{ user_id: "u1" }], error: null }));
  const updateEq2 = vi.fn(() => ({ select: updateSelect }));
  const updateEq = vi.fn(() => ({ select: updateSelect, eq: updateEq2 }));
  const update = vi.fn<(row: Record<string, unknown>) => { eq: typeof updateEq }>(() => ({ eq: updateEq }));
  const maybeSingle = vi.fn<() => Promise<{ data: { started_at: string } | null; error: DbError | null }>>(
    async () => ({ data: null, error: null }));
  const selectEq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq: selectEq }));
  const from = vi.fn(() => ({ insert, update, delete: del, select }));
  let uid: string | null = "u1";
  return {
    insert, update, updateEq, updateEq2, updateSelect, del, delEq, delExec, select, maybeSingle, from,
    currentUserId: () => uid, setUid: (v: string | null) => { uid = v; },
  };
});

vi.mock("../supabase", () => ({ supabase: { from: h.from } }));
vi.mock("../db", () => ({ currentUserId: h.currentUserId }));

import {
  LIVE_PUBLISH_INTERVAL_MS, canPublishNow, clearStaleLiveRun, endLiveRun,
  publishLiveRun, resetLivePublisher, shouldPublish, sweepOwnLiveRun,
} from "./publisher";
import { storePublishToken } from "./publishToken";

const START = 1_700_000_000_000;
const STARTED_ISO = new Date(START).toISOString();
const args = (status: "live" | "paused" | "ended" = "live") => ({
  status,
  points: [[1, 2, START, null] as const],
  stats: { km: 1, durationSec: 300, elevation: 12, avgPace: 300, curPace: 300 },
  startedAt: START,
});
// Open a broadcast so the module is in its "continuing a run" state.
const openBroadcast = async () => {
  await publishLiveRun(args());
  vi.clearAllMocks();
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  h.setUid("u1");
  h.insert.mockResolvedValue({ error: null });
  h.delExec.mockResolvedValue({ error: null });
  h.updateSelect.mockResolvedValue({ data: [{ user_id: "u1" }], error: null });
  h.maybeSingle.mockResolvedValue({ data: null, error: null });
  resetLivePublisher();
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

describe("shouldPublish", () => {
  const base = { now: START, lastAt: START, status: "live" as const, prevStatus: "live" as const, busy: false };

  it("throttles repeat publishes to the interval", () => {
    expect(shouldPublish({ ...base, now: START + LIVE_PUBLISH_INTERVAL_MS - 1 })).toBe(false);
    expect(shouldPublish({ ...base, now: START + LIVE_PUBLISH_INTERVAL_MS })).toBe(true);
  });

  it("lets a status change jump the throttle", () => {
    // A pause can't be re-triggered by a later fix (paused runs drop them), so
    // waiting out the interval would leave the watcher on stale status.
    expect(shouldPublish({ ...base, status: "paused", now: START + 1 })).toBe(true);
  });

  it("publishes the first write immediately", () => {
    expect(shouldPublish({ ...base, lastAt: 0, prevStatus: null, now: START })).toBe(true);
  });

  it("never overlaps an upload in flight", () => {
    expect(shouldPublish({ ...base, busy: true, now: START + LIVE_PUBLISH_INTERVAL_MS * 10 })).toBe(false);
  });
});

describe("publishLiveRun", () => {
  it("writes once per interval however often it is called", async () => {
    await publishLiveRun(args());
    await publishLiveRun(args());
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS - 1);
    await publishLiveRun(args());
    expect(h.insert).toHaveBeenCalledTimes(1);
    expect(h.update).not.toHaveBeenCalled();

    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(args());
    expect(h.update).toHaveBeenCalledTimes(1);
  });

  it("opens a broadcast with an INSERT, stamping started_at", async () => {
    await publishLiveRun(args());
    expect(h.insert.mock.calls[0][0]).toMatchObject({ user_id: "u1", status: "live", started_at: STARTED_ISO });
  });

  it("continues a broadcast with an UPDATE, never an upsert", async () => {
    // The premium gate lives on the INSERT policy, and Postgres applies an INSERT
    // policy's WITH CHECK to every row PROPOSED for insertion — so an upsert would
    // be gated on the continue path too, and an entitlement lapsing mid-run would
    // take the run off the air. Continuing must go through the ungated UPDATE.
    await openBroadcast();
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(args());
    expect(h.insert).not.toHaveBeenCalled();
    expect(h.update).toHaveBeenCalledTimes(1);
    // started_at is left alone, so the original start instant survives.
    expect(h.update.mock.calls[0][0]).not.toHaveProperty("started_at");
    expect(h.updateEq).toHaveBeenCalledWith("user_id", "u1");
  });

  it("replaces a leftover row rather than failing to open the broadcast", async () => {
    h.insert.mockResolvedValueOnce({ error: { code: "23505" } });
    await publishLiveRun(args());
    expect(h.delEq).toHaveBeenCalledWith("user_id", "u1");
    expect(h.insert).toHaveBeenCalledTimes(2);
    // The new broadcast's clock is its own, not the leftover row's.
    expect(h.insert.mock.calls[1][0]).toMatchObject({ started_at: STARTED_ISO });
  });

  it("re-opens the row when an update matches nothing", async () => {
    // Another session ended the run out from under us — publishing into a void
    // for the rest of the run would leave the watcher on a frozen trace.
    await openBroadcast();
    h.updateSelect.mockResolvedValueOnce({ data: [], error: null });
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(args());
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS * 2);
    await publishLiveRun(args());
    expect(h.insert).toHaveBeenCalledTimes(1);
  });

  it("stops retrying after a policy rejection (a lapsed or absent entitlement)", async () => {
    h.insert.mockResolvedValue({ error: { code: "42501" } });
    await publishLiveRun(args());
    expect(h.insert).toHaveBeenCalledTimes(1);
    expect(canPublishNow("live")).toBe(false);

    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS * 5);
    await publishLiveRun(args());
    expect(h.insert).toHaveBeenCalledTimes(1);
  });

  it("keeps retrying after an ordinary failure, on the next interval", async () => {
    h.insert.mockResolvedValue({ error: { code: "500" } });
    await publishLiveRun(args());
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(args());
    expect(h.insert).toHaveBeenCalledTimes(2);
  });

  it("stretches the cadence while writes keep failing, and snaps back once one lands", async () => {
    h.insert.mockRejectedValue(new Error("offline"));
    let t = START;
    await publishLiveRun(args()); // 1st failure: next try still 30s out
    t += LIVE_PUBLISH_INTERVAL_MS; vi.setSystemTime(t);
    await publishLiveRun(args()); // 2nd failure: now 60s
    expect(h.insert).toHaveBeenCalledTimes(2);
    t += LIVE_PUBLISH_INTERVAL_MS; vi.setSystemTime(t);
    await publishLiveRun(args());
    expect(h.insert).toHaveBeenCalledTimes(2);
    t += LIVE_PUBLISH_INTERVAL_MS; vi.setSystemTime(t);
    await publishLiveRun(args()); // 3rd failure: now 120s, the cap
    expect(h.insert).toHaveBeenCalledTimes(3);
    t += LIVE_PUBLISH_INTERVAL_MS * 3; vi.setSystemTime(t);
    await publishLiveRun(args());
    expect(h.insert).toHaveBeenCalledTimes(3);
    // A pause still goes out at once: the watcher must not sit on a stale status.
    await publishLiveRun(args("paused"));
    expect(h.insert).toHaveBeenCalledTimes(4);

    h.insert.mockResolvedValue({ error: null });
    t += LIVE_PUBLISH_INTERVAL_MS * 4; vi.setSystemTime(t);
    await publishLiveRun(args("paused")); // lands
    t += LIVE_PUBLISH_INTERVAL_MS; vi.setSystemTime(t);
    await publishLiveRun(args("paused"));
    expect(h.update).toHaveBeenCalledTimes(1); // back on the 30s cadence
  });

  it("retries a pause that didn't land on the base cadence, however long the link has been failing", async () => {
    h.insert.mockRejectedValue(new Error("offline"));
    let t = START;
    for (let i = 0; i < 3; i++) {
      await publishLiveRun(args());
      t += LIVE_PUBLISH_INTERVAL_MS * 4; vi.setSystemTime(t);
    }
    await publishLiveRun(args("paused")); // fails too
    expect(h.insert).toHaveBeenCalledTimes(4);
    t += LIVE_PUBLISH_INTERVAL_MS; vi.setSystemTime(t);
    await publishLiveRun(args("paused"));
    expect(h.insert).toHaveBeenCalledTimes(5); // 30s, not 120s: the watcher still reads "live"
    // That retry failed too: the backoff resumes rather than staying at 30s for the outage.
    t += LIVE_PUBLISH_INTERVAL_MS; vi.setSystemTime(t);
    await publishLiveRun(args("paused"));
    expect(h.insert).toHaveBeenCalledTimes(5);
    t += LIVE_PUBLISH_INTERVAL_MS; vi.setSystemTime(t);
    await publishLiveRun(args("paused"));
    expect(h.insert).toHaveBeenCalledTimes(6);
  });

  it("swallows a thrown transport error so recording is never affected", async () => {
    h.insert.mockRejectedValue(new Error("offline"));
    await expect(publishLiveRun(args())).resolves.toBeUndefined();
  });

  it("does nothing when signed out", async () => {
    h.setUid(null);
    await publishLiveRun(args());
    expect(h.insert).not.toHaveBeenCalled();
  });

  it("marks this device as the publisher, only once the write lands", async () => {
    h.insert.mockResolvedValueOnce({ error: { code: "500" } });
    await publishLiveRun(args());
    expect(localStorage.getItem(LIVE_PUBLISHED_KEY)).toBeNull();

    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(args());
    expect(localStorage.getItem(LIVE_PUBLISHED_KEY)).toBe(STARTED_ISO);
  });
});

describe("endLiveRun", () => {
  it("deletes the row and re-arms for the next run", async () => {
    await publishLiveRun(args());
    await endLiveRun();
    expect(h.delEq).toHaveBeenCalledWith("user_id", "u1");
    // Re-armed: the next run publishes immediately rather than waiting out the
    // previous run's throttle window.
    expect(canPublishNow("live")).toBe(true);
  });

  it("waits for a write already on the wire before deleting", async () => {
    // The "ended" write fired on Stop carries the whole trace. A delete that
    // overtakes it is undone the moment it lands, putting a saved-and-discarded
    // run back on the air.
    const order: string[] = [];
    let land: (() => void) | null = null;
    h.insert.mockImplementationOnce(() => new Promise(resolve => {
      land = () => { order.push("write"); resolve({ error: null }); };
    }));
    h.delExec.mockImplementation(async () => { order.push("delete"); return { error: null }; });

    void publishLiveRun(args());
    const ending = endLiveRun();
    expect(order).toEqual([]);
    land!();
    await ending;
    expect(order).toEqual(["write", "delete"]);
  });

  it("keeps the publisher marker when the delete doesn't land", async () => {
    // The boot sweep is the fallback, and it only runs for a device still holding
    // the marker — clearing it optimistically would strand the row forever.
    await publishLiveRun(args());
    h.delExec.mockResolvedValueOnce({ error: { code: "500" } });
    await endLiveRun();
    expect(localStorage.getItem(LIVE_PUBLISHED_KEY)).toBe(STARTED_ISO);

    await publishLiveRun(args());
    await endLiveRun();
    expect(localStorage.getItem(LIVE_PUBLISHED_KEY)).toBeNull();
  });
});

describe("sweepOwnLiveRun", () => {
  it("never touches a row this device didn't publish", async () => {
    // THE watcher case: the row is per-account, so a session that opens the app
    // to follow a run must not be the thing that deletes it.
    await sweepOwnLiveRun();
    expect(h.select).not.toHaveBeenCalled();
    expect(h.del).not.toHaveBeenCalled();
  });

  it("deletes the broadcast it left behind", async () => {
    localStorage.setItem(LIVE_PUBLISHED_KEY, STARTED_ISO);
    h.maybeSingle.mockResolvedValue({ data: { started_at: "2023-11-14T22:13:20+00:00" }, error: null });
    await sweepOwnLiveRun();
    expect(h.delEq).toHaveBeenCalledWith("user_id", "u1");
    expect(localStorage.getItem(LIVE_PUBLISHED_KEY)).toBeNull();
  });

  it("leaves a newer broadcast from another device alone", async () => {
    localStorage.setItem(LIVE_PUBLISHED_KEY, STARTED_ISO);
    h.maybeSingle.mockResolvedValue({ data: { started_at: new Date(START + 60000).toISOString() }, error: null });
    await sweepOwnLiveRun();
    expect(h.del).not.toHaveBeenCalled();
    // Our row is demonstrably gone, so the marker has nothing left to protect.
    expect(localStorage.getItem(LIVE_PUBLISHED_KEY)).toBeNull();
  });

  it("keeps the marker when the row can't be read", async () => {
    localStorage.setItem(LIVE_PUBLISHED_KEY, STARTED_ISO);
    h.maybeSingle.mockResolvedValue({ data: null, error: { code: "500" } });
    await sweepOwnLiveRun();
    expect(h.del).not.toHaveBeenCalled();
    expect(localStorage.getItem(LIVE_PUBLISHED_KEY)).toBe(STARTED_ISO);
  });
});

describe("public visibility (share_public)", () => {
  const pubArgs = (sharePublic: boolean, onSharePublicUnavailable?: () => void) =>
    ({ ...args(), sharePublic, onSharePublicUnavailable });
  // PostgREST's answer when a write names a column the schema cache doesn't
  // have — i.e. the app deployed ahead of its migration.
  const columnMissing = {
    code: "PGRST204",
    message: "Could not find the 'share_public' column of 'live_runs' in the schema cache",
  };

  it("carries the flag on the opening insert", async () => {
    await publishLiveRun(pubArgs(true));
    expect(h.insert.mock.calls[0][0]).toMatchObject({ share_public: true });
  });

  it("carries it on every continuing update, so hiding a run lands too", async () => {
    await publishLiveRun(pubArgs(true));
    vi.clearAllMocks();
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(pubArgs(false));
    expect(h.update.mock.calls[0][0]).toMatchObject({ share_public: false });
  });

  it("writes false when nothing asked for a public run", async () => {
    // The closed direction: a row this client opens without the flag reaches
    // the runner's own sessions only.
    await publishLiveRun(args());
    expect(h.insert.mock.calls[0][0]).toMatchObject({ share_public: false });
  });

  it("lets a visibility change jump the throttle", async () => {
    // HIDING a run has to take it off the link NOW, and a stationary runner
    // emits no fixes to carry it out later.
    expect(shouldPublish({
      now: START + 1, lastAt: START, status: "live", prevStatus: "live", busy: false,
      sharePublic: false, prevSharePublic: true,
    })).toBe(true);

    await publishLiveRun(pubArgs(true));
    vi.clearAllMocks();
    vi.setSystemTime(START + 1000); // far inside the throttle window
    await publishLiveRun(pubArgs(false));
    expect(h.update).toHaveBeenCalledTimes(1);
    expect(h.update.mock.calls[0][0]).toMatchObject({ share_public: false });
  });

  it("does not confuse a visibility change with a status change", async () => {
    await publishLiveRun(pubArgs(true));
    vi.clearAllMocks();
    vi.setSystemTime(START + 1000);
    await publishLiveRun(pubArgs(true)); // same flag, same status, inside the window
    expect(h.update).not.toHaveBeenCalled();
    await publishLiveRun(pubArgs(false));
    expect(h.update).toHaveBeenCalledTimes(1);
  });

  it("keeps broadcasting without the column, and tells the UI", async () => {
    // A deploy ahead of its migration must not take live sharing off the air —
    // but the link is dead for the run, so the UI has to stop offering one.
    const onSharePublicUnavailable = vi.fn();
    h.insert.mockResolvedValueOnce({ error: columnMissing });
    await publishLiveRun(pubArgs(true, onSharePublicUnavailable));

    expect(h.insert).toHaveBeenCalledTimes(2);
    expect(h.insert.mock.calls[1][0]).not.toHaveProperty("share_public");
    expect(h.insert.mock.calls[1][0]).toMatchObject({ status: "live" });
    expect(onSharePublicUnavailable).toHaveBeenCalledOnce();
    // NOT the leftover-own-row path: our row is fine, the column isn't.
    expect(h.del).not.toHaveBeenCalled();
  });

  describe("accepts_cheers", () => {
    const named = { code: "PGRST204", message: "Could not find the 'accepts_cheers' column of 'live_runs' in the schema cache" };
    const unnamed = { code: "PGRST204", message: "Could not find a column of 'live_runs' in the schema cache" };

    it("rides the opening insert only, never a continuing update", async () => {
      await publishLiveRun(pubArgs(true));
      expect(h.insert.mock.calls[0][0]).toMatchObject({ accepts_cheers: true });
      vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
      await publishLiveRun(pubArgs(true));
      expect(h.update.mock.calls[0][0]).not.toHaveProperty("accepts_cheers");
    });

    it("drops only that column when it is named, and never fires onSharePublicUnavailable", async () => {
      const onSharePublicUnavailable = vi.fn();
      h.insert.mockResolvedValueOnce({ error: named });
      await publishLiveRun(pubArgs(true, onSharePublicUnavailable));
      expect(h.insert).toHaveBeenCalledTimes(2);
      expect(h.insert.mock.calls[1][0]).not.toHaveProperty("accepts_cheers");
      expect(h.insert.mock.calls[1][0]).toMatchObject({ share_public: true });
      expect(onSharePublicUnavailable).not.toHaveBeenCalled();
    });

    it("drops the newest column first when the error names none, within three retries", async () => {
      const onSharePublicUnavailable = vi.fn();
      h.insert.mockResolvedValueOnce({ error: unnamed }).mockResolvedValueOnce({ error: unnamed })
        .mockResolvedValueOnce({ error: unnamed });
      await publishLiveRun({ ...pubArgs(true, onSharePublicUnavailable), publishToken: "T".repeat(22) });
      const rows = h.insert.mock.calls.map(c => c[0]);
      expect(rows).toHaveLength(4);
      expect(rows[1]).not.toHaveProperty("accepts_cheers");
      expect(rows[1]).toHaveProperty("share_public");
      expect(rows[2]).not.toHaveProperty("share_public");
      expect(rows[2]).toHaveProperty("publish_token");
      expect(rows[3]).not.toHaveProperty("publish_token");
      expect(onSharePublicUnavailable).toHaveBeenCalledOnce();
    });

    it("keeps the latch for the run's re-inserts", async () => {
      h.insert.mockResolvedValueOnce({ error: named });
      await publishLiveRun(pubArgs(true));
      h.insert.mockClear();
      h.insert.mockResolvedValueOnce({ error: { code: "23505", message: "live_runs_pkey" } });
      vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
      h.updateSelect.mockResolvedValueOnce({ data: [], error: null });
      await publishLiveRun(pubArgs(true)); // update matches nothing: row re-opens on the next fix
      vi.setSystemTime(START + 2 * LIVE_PUBLISH_INTERVAL_MS);
      await publishLiveRun(pubArgs(true));
      expect(h.insert.mock.calls[0][0]).not.toHaveProperty("accepts_cheers");
    });
  });

  it("still replaces a leftover row of its own on a plain key conflict", async () => {
    h.insert.mockResolvedValueOnce({ error: { code: "23505", message: "live_runs_pkey" } });
    await publishLiveRun(pubArgs(true));
    expect(h.delEq).toHaveBeenCalledWith("user_id", "u1");
    expect(h.insert.mock.calls[1][0]).toMatchObject({ share_public: true });
  });

  it("never deletes its own row over ANOTHER device's legacy token conflict", async () => {
    // An older bundle on another device of this account still writes
    // share_token, so that index can still reject our insert. It is not our
    // leftover row, and deleting one would take a live broadcast down.
    h.insert.mockResolvedValue({
      error: { code: "23505", message: 'duplicate key value violates unique constraint "live_runs_share_token_key"' },
    });
    await publishLiveRun(pubArgs(true));
    expect(h.del).not.toHaveBeenCalled();
  });

  it("comes back at the visibility the runner left, across a publisher reset", async () => {
    // The app was killed mid-run: a run the runner HID must come back hidden.
    // The switch persists that to LIVE_SHARE_KEY on every flip, which is what
    // the tracker reads on remount — there is no second per-run marker.
    localStorage.setItem(LIVE_SHARE_KEY, "0");
    resetLivePublisher();
    expect(localStorage.getItem(LIVE_SHARE_KEY)).toBe("0");
  });

  it("never spends the account's standing share link", async () => {
    // The link belongs to the account, not to this run: ending a broadcast or
    // sweeping a leftover row must leave it alone, or the next run would find
    // no link and the one already sent out would be orphaned.
    localStorage.setItem(LIVE_SHARE_LINK_KEY, JSON.stringify({ uid: "u1", token: "a".repeat(22) }));
    localStorage.setItem(LIVE_PUBLISHED_KEY, STARTED_ISO);
    await publishLiveRun(pubArgs(true));
    await endLiveRun();
    await sweepOwnLiveRun();
    expect(localStorage.getItem(LIVE_SHARE_LINK_KEY)).toContain("a".repeat(22));
  });
});

describe("publish token (native uploads)", () => {
  const P = "p".repeat(22);
  const pubArgs = (publishToken: string | null, onPublishTokenChanged?: (t: string) => void) =>
    ({ ...args(), publishToken, onPublishTokenChanged });
  const publishConflict = { code: "23505", message: 'duplicate key value violates unique constraint "live_runs_publish_token_key"' };

  it("carries the token on the opening insert and every update", async () => {
    await publishLiveRun(pubArgs(P));
    expect(h.insert.mock.calls[0][0]).toMatchObject({ publish_token: P });
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(pubArgs(P));
    expect(h.update.mock.calls[0][0]).toMatchObject({ publish_token: P });
  });

  it("scopes the continuing update to the tokened row", async () => {
    // If another device's broadcast replaced ours, the update must match
    // NOTHING (and re-open via insert) rather than stamping our tokens over
    // their live run.
    await publishLiveRun(pubArgs(P));
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(pubArgs(P));
    expect(h.updateEq).toHaveBeenCalledWith("user_id", "u1");
    expect(h.updateEq2).toHaveBeenCalledWith("publish_token", P);
  });

  it("re-mints on a publish-token collision instead of deleting its own row", async () => {
    // A DISTINCT index means a distinct branch: the share token is dropped
    // when squatted, but nobody was ever handed a publish token — a collision
    // is pure bad luck, so re-mint, retry, and tell the caller to re-seed.
    const onPublishTokenChanged = vi.fn();
    h.insert.mockResolvedValueOnce({ error: publishConflict });
    await publishLiveRun(pubArgs(P, onPublishTokenChanged));
    expect(h.del).not.toHaveBeenCalled();
    expect(h.insert).toHaveBeenCalledTimes(2);
    const reminted = (h.insert.mock.calls[1][0] as { publish_token: string }).publish_token;
    expect(reminted).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(reminted).not.toBe(P);
    expect(onPublishTokenChanged).toHaveBeenCalledWith(reminted);
  });

  it("degrades to v2 writes while the publish_token column doesn't exist yet", async () => {
    // Functions and app code deploy on merge; the migration is applied by
    // hand. The window must cost native uploads only, never the broadcast.
    h.insert.mockResolvedValueOnce({ error: { code: "PGRST204", message: "Could not find the 'publish_token' column" } });
    await publishLiveRun(pubArgs(P));
    expect(h.insert).toHaveBeenCalledTimes(2);
    expect(h.insert.mock.calls[1][0]).not.toHaveProperty("publish_token");
    // Latched: later writes stop sending the column without another round-trip.
    vi.setSystemTime(START + LIVE_PUBLISH_INTERVAL_MS);
    await publishLiveRun(pubArgs(P));
    expect(h.update.mock.calls[0][0]).not.toHaveProperty("publish_token");
  });

  it("spends the stored token when the run ends, scoping the delete to its row", async () => {
    storePublishToken(P);
    await publishLiveRun(pubArgs(P));
    await endLiveRun();
    expect(h.delEq).toHaveBeenCalledWith("user_id", "u1");
    expect(h.delEq).toHaveBeenCalledWith("publish_token", P);
    expect(localStorage.getItem(LIVE_PUBLISH_TOKEN_KEY)).toBeNull();
  });

  it("tears down through the edge function when signed out at save", async () => {
    // An expired session must still be able to take the run off the air: the
    // capability outlives the JWT, and the function's end path is the fallback.
    storePublishToken(P);
    const fetchMock = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    h.setUid(null);
    await endLiveRun();
    expect(h.del).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/functions/v1/live-publish");
    expect(JSON.parse(String(init.body))).toEqual({ token: P, end: true });
    vi.unstubAllGlobals();
  });
});

describe("clearStaleLiveRun", () => {
  const buffer = (savedAt: number) => JSON.stringify({ points: [[1, 2, START, null]], savedAt });

  beforeEach(() => {
    localStorage.setItem(LIVE_PUBLISHED_KEY, STARTED_ISO);
    h.maybeSingle.mockResolvedValue({ data: { started_at: STARTED_ISO }, error: null });
  });

  it("deletes an orphan row when no run is recoverable", async () => {
    await clearStaleLiveRun();
    expect(h.delEq).toHaveBeenCalledWith("user_id", "u1");
  });

  it("leaves the row alone while a recoverable run buffer exists", async () => {
    // That run can still be resumed, and a watcher may be following it.
    localStorage.setItem(LIVE_RUN_KEY, buffer(START));
    await clearStaleLiveRun();
    expect(h.del).not.toHaveBeenCalled();
  });

  it("sweeps once the buffer is too old to resume", async () => {
    // useRunTracker will drop this buffer on its next mount, so it must not keep
    // a broadcast on the air in the meantime.
    localStorage.setItem(LIVE_RUN_KEY, buffer(START - RESUME_MAX_AGE_MS - 1));
    await clearStaleLiveRun();
    expect(h.delEq).toHaveBeenCalledWith("user_id", "u1");
  });

  it("ignores a malformed buffer rather than skipping the sweep", async () => {
    localStorage.setItem(LIVE_RUN_KEY, "{not json");
    await clearStaleLiveRun();
    expect(h.delEq).toHaveBeenCalledWith("user_id", "u1");
  });
});
