// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fc from "fast-check";

// The store's whole-blob upsert under generated lifecycles: sign-outs, failed reads, hubs
// mounted over an empty cache, another device's write, callbacks that fire after their hub is
// gone. Whatever the order, the server row ends with exactly the races that were added.

type Row = { data: Record<string, unknown>; updated_at: string };
const h = vi.hoisted(() => ({ rows: new Map<string, { data: Record<string, unknown>; updated_at: string }>(), failReads: false }));

vi.mock("./telemetry", () => ({ getCrashConsent: () => false, captureError: () => {} }));
vi.mock("./supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => {
        const id = (await import("./db")).currentUserId();
        return { data: { session: id ? { access_token: `tok-${id}`, user: { id } } : null } };
      },
    },
    from: () => ({
      select: () => ({
        eq: (_k: string, uid: string) => {
          const q = {
            setHeader: () => q,
            maybeSingle: async () => {
              if (h.failReads) throw new Error("network down");
              return { data: structuredClone(h.rows.get(uid) ?? null), error: null };
            },
          };
          return q;
        },
      }),
      upsert: async (row: Row & { user_id: string }) => {
        h.rows.set(row.user_id, { data: structuredClone(row.data), updated_at: row.updated_at });
        return { error: null };
      },
      update: (row: Row) => {
        const where: Record<string, string> = {};
        const q = {
          eq: (k: string, v: string) => { where[k] = v; return q; },
          select: async () => {
            const cur = h.rows.get(where.user_id ?? "");
            if (!cur || Date.parse(cur.updated_at) !== Date.parse(where.updated_at ?? "")) return { data: [], error: null };
            h.rows.set(where.user_id!, { data: structuredClone(row.data), updated_at: row.updated_at });
            return { data: [{ updated_at: row.updated_at }], error: null };
          },
        };
        return q;
      },
    }),
  },
}));

import { db, initStore, clearStore, isStoreLoaded, subscribeStoreRefresh } from "./db";
import { openStoreWriter } from "./storeWriter";
import { STORAGE_KEYS } from "./constants";

type Races = { participations: { editionId: string }[]; seenBadges: string[]; ackVerified?: string[] };
type Writer = { get(k: string): Promise<unknown>; set(k: string, v: unknown): unknown; live(): boolean; close(): void };
// What a hub does without the writer: the planted bug the property has to catch.
const bareWriter = (): Writer => ({
  get: k => db.get(k),
  set: (k, v) => { db.set(k, v); },
  live: () => isStoreLoaded(),
  close: () => {},
});

type Action =
  | { t: "signIn"; uid: string; readFails: boolean }
  | { t: "signOut" }
  | { t: "mountStale" }
  | { t: "addRace" }
  | { t: "late"; hub: number }
  | { t: "foreign" }
  | { t: "flush" };

const USERS = ["a", "b"];
const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ t: fc.constant("signIn" as const), uid: fc.constantFrom(...USERS), readFails: fc.constant(false) }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("signIn" as const), uid: fc.constantFrom(...USERS), readFails: fc.constant(true) }) },
  { weight: 3, arbitrary: fc.constant({ t: "signOut" as const }) },
  // A hub mounted without a loaded store for its user, then its callbacks: the corner to reach.
  { weight: 3, arbitrary: fc.constant({ t: "mountStale" as const }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant("late" as const), hub: fc.nat(8) }) },
  { weight: 3, arbitrary: fc.constant({ t: "addRace" as const }) },
  // Another device saves: the next save here conflicts, merges and remounts the hub.
  { weight: 3, arbitrary: fc.constant({ t: "foreign" as const }) },
  { weight: 2, arbitrary: fc.constant({ t: "flush" as const }) },
);

const settle = () => vi.advanceTimersByTimeAsync(700);
const seed = (uid: string): Row => ({
  data: { [STORAGE_KEYS.RACES]: { participations: [{ editionId: `${uid}-1` }, { editionId: `${uid}-2` }], seenBadges: [] } },
  updated_at: "2026-01-01T00:00:00.000Z",
});

async function lifecycle(actions: Action[], open: () => Writer) {
  h.rows.clear();
  h.failReads = false;
  localStorage.clear();
  clearStore();
  const expected = new Map(USERS.map(u => [u, [`${u}-1`, `${u}-2`]]));
  for (const u of USERS) h.rows.set(u, seed(u));

  type Hub = { store: Writer; races: Races; booted: boolean };
  const hubs: Hub[] = [];
  let live: Hub | null = null, user: string | null = null, n = 0;
  // The hub's boot effect: read, then stop unless the store is its own and loaded.
  const mount = async () => {
    const hub: Hub = { store: open(), races: { participations: [], seenBadges: [] }, booted: false };
    hubs.push(hub);
    const rc = await hub.store.get(STORAGE_KEYS.RACES) as Races | null;
    if (rc) hub.races = rc;
    hub.booted = hub.store.live();
    return hub;
  };
  const unmount = () => { live?.store.close(); live = null; };
  // App's storeNonce remount: the old hub goes now, the new one mounts on a later tick, as React does.
  const pending: { mount: Promise<void> | null } = { mount: null };
  const off = subscribeStoreRefresh(() => {
    if (live) { unmount(); pending.mount = Promise.resolve().then(mount).then(hub => { live = hub; }); }
    return true;
  });

  try {
  for (const a of actions) {
    if (pending.mount) { await pending.mount; pending.mount = null; }
    if (a.t === "foreign") {
      const u = user ?? "a", row = h.rows.get(u)!, id = `${u}-other-${n++}`;
      const rc = row.data[STORAGE_KEYS.RACES] as Races;
      h.rows.set(u, { data: { ...row.data, [STORAGE_KEYS.RACES]: { ...rc, participations: [...rc.participations, { editionId: id }] } },
        updated_at: new Date(Date.now() + 100000 + n).toISOString() });
      expected.get(u)!.push(id);
    } else if (a.t === "signIn") {
      await settle();
      unmount();
      h.failReads = a.readFails;
      const result = await initStore(a.uid);
      h.failReads = false;
      user = a.uid;
      if (result !== "failed") live = await mount();
    } else if (a.t === "signOut") {
      await settle();
      unmount();
      clearStore();
      user = null;
    } else if (a.t === "mountStale") {
      if (!live) await mount();
    } else if (a.t === "addRace") {
      if (!live?.booted || !user) continue;
      const id = `${user}-new-${n++}`;
      live.races = { ...live.races, participations: [...live.races.participations, { editionId: id }] };
      // Counted whether or not the writer took it: a live hub's write that is refused is a loss too.
      live.store.set(STORAGE_KEYS.RACES, live.races);
      expected.get(user)!.push(id);
    } else if (a.t === "late") {
      // A catalogue answer landing in whichever hub asked, mounted or not.
      const hub = hubs[a.hub % Math.max(hubs.length, 1)];
      if (!hub) continue;
      hub.races = { ...hub.races, ackVerified: [...(hub.races.ackVerified ?? []), "x"] };
      hub.store.set(STORAGE_KEYS.RACES, hub.races);
    } else {
      await settle();
    }
  }
  if (pending.mount) await pending.mount;
  // Let every pending save and retry land.
  await vi.advanceTimersByTimeAsync(11 * 60 * 1000);
  } finally { off(); }
  return USERS.map(u => ({
    user: u, expected: expected.get(u)!.slice().sort(),
    saved: ((h.rows.get(u)?.data[STORAGE_KEYS.RACES] as Races | undefined)?.participations ?? []).map(p => p.editionId).sort(),
  }));
}

describe("the store across sign-outs, remounts and late callbacks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T09:00:00Z"));
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    clearStore();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const property = (open: () => Writer) =>
    fc.asyncProperty(fc.array(actionArb, { minLength: 4, maxLength: 25 }), async actions => {
      for (const r of await lifecycle(actions, open)) expect(r.saved, `user ${r.user}`).toEqual(r.expected);
    });

  it("ends with exactly the races that were added, on the right account", async () => {
    await fc.assert(property(openStoreWriter), { numRuns: 300 });
  });

  it("catches a hub that writes the store bare", async () => {
    const run = async () => { await fc.assert(property(bareWriter), { numRuns: 300 }); };
    // For the right reason: a race is missing from a row, not the harness throwing.
    const failure = await run().then(() => null, (e: Error) => e);
    expect(failure?.message).toMatch(/Property failed/);
    expect(String((failure?.cause as Error | undefined)?.message)).toMatch(/user [ab]: expected \[/);
  });
});
