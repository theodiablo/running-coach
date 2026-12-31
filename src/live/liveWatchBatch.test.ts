import { describe, it, expect } from "vitest";
import * as batch from "../../supabase/functions/_shared/liveWatchBatch.ts";

// The pure half of live-watch's batch read. Each entry must keep the single
// read's anti-probing property: anything that isn't a visible run answers the
// same `{ live: false }`, whatever else the request asked for.

type Entry = { t: string; full: boolean; since: string | null };
const b = batch as {
  BATCH_MAX: number;
  BATCH_MAX_BODY: number;
  parseBatchBody: (text: unknown) => Entry[] | null;
  validTokens: (entries: Entry[]) => string[];
  pickHead: (row: unknown) => unknown;
  activeOwners: (claims: { token: string; user_id: string | null; revoked_at: string | null }[]) => Map<string, string>;
  answerBatch: (entries: Entry[], owners: Map<string, string>, byUser: Map<string, unknown>, fullByUser: Map<string, unknown>, gate: unknown) => unknown[];
  answerEntry: (entry: Entry, row: unknown, fullRow: unknown, gate: unknown) => unknown;
  validViewer: (v: unknown) => string | null;
  parseBatchViewer: (text: string) => string | null;
};

const T = "a".repeat(22);
const NOW = Date.parse("2026-10-28T10:00:00Z");
const UPDATED = "2026-10-28T09:59:30.123456+00:00";
const gate = { now: NOW, maxAgeMs: 6 * 3600 * 1000 };
const row = (over: Record<string, unknown> = {}) => ({
  user_id: "u1", share_public: true, status: "live", started_at: "2026-10-28T09:00:00Z",
  updated_at: UPDATED, stats: { km: 5 }, h1: null, h2: [43.3, -1.9, 1, 10], h3: [43.2, -1.9, 0, 10], ...over,
});
const fullRow = (over: Record<string, unknown> = {}) => ({ ...row(over), points: [[43.2, -1.9, 0, 10], [43.3, -1.9, 1, 10], null] });
const entry = (over: Partial<Entry> = {}): Entry => ({ t: T, full: false, since: null, ...over });

it("keeps how long a runner stood before the start out of every answer", () => {
  const stats = { km: 5, lead: { km: 0, durationSec: 840, elevation: 0 } };
  for (const e of [entry(), entry({ full: true })])
    expect(b.answerEntry(e, row({ stats }), fullRow({ stats }), gate)).toMatchObject({ run: { stats: { km: 5 } } });
  expect(JSON.stringify(b.answerEntry(entry({ full: true }), row({ stats }), fullRow({ stats }), gate))).not.toContain("lead");
});

describe("parseBatchBody", () => {
  it("reads entries and keeps a bad token as an entry, not an error", () => {
    expect(b.parseBatchBody(JSON.stringify({ tokens: [{ t: T, full: true, since: UPDATED }, { t: 5 }] }))).toEqual([
      { t: T, full: true, since: UPDATED },
      { t: "", full: false, since: null },
    ]);
  });

  it("refuses an oversized or malformed request as a whole", () => {
    expect(b.parseBatchBody("not json")).toBeNull();
    expect(b.parseBatchBody(JSON.stringify({ tokens: [] }))).toBeNull();
    expect(b.parseBatchBody(JSON.stringify({ token: T }))).toBeNull();
    const many = Array.from({ length: b.BATCH_MAX + 1 }, () => ({ t: T }));
    expect(b.parseBatchBody(JSON.stringify({ tokens: many }))).toBeNull();
    expect(b.parseBatchBody(" ".repeat(b.BATCH_MAX_BODY + 1))).toBeNull();
  });

  it("looks each distinct valid token up once", () => {
    expect(b.validTokens([entry(), entry(), entry({ t: "short" })])).toEqual([T]);
  });
});

describe("pickHead", () => {
  it("skips a trailing gap marker", () => {
    expect(b.pickHead(row())).toEqual([43.3, -1.9, 1, 10]);
    expect(b.pickHead(row({ h1: null, h2: null, h3: null }))).toBeNull();
  });
});

describe("answerEntry", () => {
  it("summarises an unfocused runner with a head and never a trace", () => {
    const out = b.answerEntry(entry(), row(), undefined, gate) as { run: Record<string, unknown> };
    expect(out).toEqual({
      live: true,
      run: { status: "live", started_at: "2026-10-28T09:00:00Z", updated_at: UPDATED, stats: { km: 5 }, head: [43.3, -1.9, 1, 10] },
    });
    // Nothing that names the account, and no opt-in flag, crosses the boundary.
    expect(JSON.stringify(out)).not.toMatch(/user_id|share_public|h1|points/);
  });

  it("answers every hidden case byte for byte like a missing row", () => {
    const miss = JSON.stringify(b.answerEntry(entry(), undefined, undefined, gate));
    expect(miss).toBe('{"live":false}');
    const stale = row({ updated_at: "2026-10-28T03:00:00Z" });
    for (const r of [row({ share_public: false }), stale, row({ updated_at: "garbage" })]) {
      expect(JSON.stringify(b.answerEntry(entry(), r, undefined, gate))).toBe(miss);
      // Asking for the trace, or claiming to hold it, changes nothing.
      expect(JSON.stringify(b.answerEntry(entry({ full: true, since: r.updated_at as string }), r, fullRow(), gate))).toBe(miss);
    }
  });

  it("sends the focused runner's trace, and only 'unchanged' when the caller holds the same one", () => {
    const full = b.answerEntry(entry({ full: true }), row(), fullRow(), gate) as { run: { points: unknown[] } };
    expect(full.run.points).toHaveLength(3);
    expect(JSON.stringify(full)).not.toMatch(/user_id|share_public/);
    expect(b.answerEntry(entry({ full: true, since: UPDATED }), row(), undefined, gate)).toEqual({ live: true, unchanged: true });
    // The timestamp is compared as the exact string: microseconds included.
    const close = b.answerEntry(entry({ full: true, since: "2026-10-28T09:59:30.123+00:00" }), row(), fullRow(), gate);
    expect(close).toMatchObject({ live: true, run: { points: expect.any(Array) } });
  });

  it("sends an ended run's trace unasked, since the row is about to be deleted", () => {
    const out = b.answerEntry(entry(), row({ status: "ended" }), fullRow({ status: "ended" }), gate);
    expect(out).toMatchObject({ live: true, run: { status: "ended", points: expect.any(Array) } });
  });

  it("re-gates the trace read, which can land after the run was hidden", () => {
    expect(b.answerEntry(entry({ full: true }), row(), fullRow({ share_public: false }), gate)).toEqual({ live: false });
    expect(b.answerEntry(entry({ full: true }), row(), undefined, gate)).toEqual({ live: false });
  });

  it("hides a row that lacks the per-run flag", () => {
    expect(b.answerEntry(entry(), row({ share_public: undefined }), undefined, gate)).toEqual({ live: false });
  });
});

describe("the ledger is the only authority over a token", () => {
  const OTHER = "b".repeat(22);
  const RETIRED = "c".repeat(22);
  const owners = b.activeOwners([
    { token: T, user_id: "u1", revoked_at: null },
    { token: RETIRED, user_id: "u2", revoked_at: "2026-10-01T00:00:00Z" },
    { token: "d".repeat(22), user_id: null, revoked_at: null },
  ]);

  it("resolves only active, owned ledger tokens", () => {
    expect([...owners]).toEqual([[T, "u1"]]);
  });

  it("answers a token known only as live_runs.share_token exactly like an unknown, retired or orphaned one", () => {
    // OTHER is a live run's legacy share_token: it is in no ledger row, so it has no owner and the run row is never reached.
    const byUser = new Map([["u1", row()], ["u2", row({ user_id: "u2" })]]);
    const ents = [entry({ t: OTHER }), entry({ t: "z".repeat(22) }), entry({ t: RETIRED }), entry({ t: "d".repeat(22) }), entry({ t: "short" })];
    const out = b.answerBatch(ents, owners, byUser, new Map(), gate);
    expect(out).toEqual(ents.map(() => ({ live: false })));
    expect(b.answerBatch([entry()], owners, byUser, new Map(), gate)).toMatchObject([{ live: true }]);
  });

  it("never lets a batch answer name the account", () => {
    const [a] = b.answerBatch([entry({ full: true })], owners, new Map([["u1", row()]]), new Map([["u1", fullRow()]]), gate) as { run: object }[];
    expect(JSON.stringify(a)).not.toMatch(/user_id|u1|share_token|share_public/);
  });
});

describe("viewer id", () => {
  const V = "3F2504E0-4F89-41D3-9A0C-0305E82C3301";
  it("accepts a UUID, normalised, and ignores anything else rather than refusing the read", () => {
    expect(b.validViewer(V)).toBe(V.toLowerCase());
    for (const bad of [null, 5, "", "not-a-uuid", `${V}x`]) expect(b.validViewer(bad)).toBeNull();
  });
  it("reads it off a batch body, which still parses without one", () => {
    const body = JSON.stringify({ v: V, tokens: [{ t: T }] });
    expect(b.parseBatchViewer(body)).toBe(V.toLowerCase());
    expect(b.parseBatchBody(body)).toEqual([{ t: T, full: false, since: null }]);
    expect(b.parseBatchViewer(JSON.stringify({ tokens: [{ t: T }] }))).toBeNull();
    expect(b.parseBatchViewer("{")).toBeNull();
  });
});

describe("accepts_cheers", () => {
  const gate2 = { now: NOW, maxAgeMs: 6 * 3600 * 1000 };
  type Answer = { run?: Record<string, unknown>; unchanged?: boolean };
  it("passes the whitelist on a summary and on a full entry, and nothing else new does", () => {
    const s = b.answerEntry(entry(), row({ accepts_cheers: true, cheers: 7, user_id: "u1" }), undefined, gate2) as Answer;
    expect(s.run).toHaveProperty("accepts_cheers", true);
    expect(s.run).not.toHaveProperty("cheers");
    expect(s.run).not.toHaveProperty("user_id");
    const f = b.answerEntry(entry({ full: true }), row({ accepts_cheers: true }), fullRow({ accepts_cheers: true, cheers: 7 }), gate2) as Answer;
    expect(f.run).toHaveProperty("accepts_cheers", true);
    expect(f.run).not.toHaveProperty("cheers");
  });
  it("is absent when the row has none (column not migrated)", () => {
    expect((b.answerEntry(entry(), row(), undefined, gate2) as Answer).run).not.toHaveProperty("accepts_cheers");
  });
  it("carries no flag on `unchanged`", () => {
    const e = entry({ full: true, since: UPDATED });
    expect(b.answerEntry(e, row({ accepts_cheers: true }), undefined, gate2)).toEqual({ live: true, unchanged: true });
  });
});

describe("optionalColumn", () => {
  type R = { data: unknown; error: { code?: string } | null };
  const make = () => {
    const calls: string[] = [];
    let missing = true;
    const run = async (cols: string): Promise<R> => {
      calls.push(cols);
      return cols.includes("accepts_cheers") && missing ? { data: null, error: { code: "42703" } } : { data: [{ ok: cols }], error: null };
    };
    return { calls, run, fix: () => { missing = false; } };
  };
  const probe = (b as unknown as { optionalColumn: (c: string, o?: { reprobeMs?: number }) => { select: (base: string, run: (c: string) => Promise<R>, now?: number) => Promise<R> } }).optionalColumn;

  it("retries without the column on 42703 and answers instead of failing", async () => {
    const m = make();
    const res = await probe("accepts_cheers").select("a, b", m.run, 0);
    expect(res.error).toBeNull();
    expect(m.calls).toEqual(["a, b, accepts_cheers", "a, b"]);
  });
  it("remembers the gap for 60 s, then re-probes and picks the column up once migrated", async () => {
    const m = make();
    const col = probe("accepts_cheers");
    await col.select("a", m.run, 0);
    await col.select("a", m.run, 30_000);
    await col.select("a", m.run, 59_999);
    expect(m.calls).toEqual(["a, accepts_cheers", "a", "a", "a"]);
    m.fix();
    const res = await col.select("a", m.run, 60_000);
    expect(m.calls.at(-1)).toBe("a, accepts_cheers");
    expect(res.error).toBeNull();
    await col.select("a", m.run, 61_000);
    expect(m.calls.at(-1)).toBe("a, accepts_cheers");
  });
  it("passes any other error through untouched, and never latches on a failing retry", async () => {
    const other = { data: null, error: { code: "XX000" } };
    expect(await probe("c").select("a", async () => other, 0)).toBe(other);
    const calls: string[] = [];
    const bad = async (cols: string): Promise<R> => { calls.push(cols); return { data: null, error: { code: "42703" } }; };
    const col = probe("c");
    await col.select("a", bad, 0);
    await col.select("a", bad, 1);
    expect(calls).toEqual(["a, c", "a", "a, c", "a"]);
  });
});
