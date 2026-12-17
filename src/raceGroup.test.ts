// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";

// A chainable supabase stub that records every call and resolves with the next queued result.
const h = vi.hoisted(() => ({ calls: [] as unknown[][], results: [] as { data?: unknown; error?: unknown }[] }));

vi.mock("./supabase", () => {
  const chain = (): Record<string, unknown> => {
    const self: Record<string, unknown> = {};
    for (const m of ["select", "insert", "update", "delete", "eq", "in", "not"]) {
      self[m] = (...args: unknown[]) => { h.calls.push([m, ...args]); return self; };
    }
    self.then = (resolve: (v: unknown) => void) => resolve(h.results.shift() ?? { data: null, error: null });
    return self;
  };
  return {
    supabase: {
      from: (table: string) => { h.calls.push(["from", table]); return chain(); },
      rpc: (fn: string, args: unknown) => { h.calls.push(["rpc", fn, args]); return chain(); },
    },
  };
});

const { fetchRaceGroup, getGroupLink, joinGroup, leaveGroup, leaveGroups, setGroupGoal, syncGroupGoal, markGroupSeen, fetchMyGroups, groupNewsFor, isGroupToken } = await import("./raceGroup");
const TOKEN = "0123456789abcdef0123456789abcdef";

beforeEach(() => { h.calls = []; h.results = []; });

describe("fetchRaceGroup", () => {
  it("reads a member's group, dropping rows it can't trust", async () => {
    h.results.push({ data: { in: true, canInvite: true, link: TOKEN, goalShown: true, members: [
      { name: "Marta G.", goalSec: 5400, me: true, viaMe: false, new: false },
      { name: "", goalSec: 1 }, null, { name: "Iñaki", goalSec: "x", me: false, viaMe: true, new: true },
    ] }, error: null });
    expect(await fetchRaceGroup("e1")).toEqual({
      in: true, canInvite: true, link: TOKEN, goalShown: true, members: [
        { name: "Marta G.", goalSec: 5400, me: true, viaMe: false, isNew: false },
        { name: "Iñaki", goalSec: null, me: false, viaMe: true, isNew: true },
      ],
    });
    expect(h.calls[0]).toEqual(["rpc", "race_group", { p_edition_id: "e1" }]);
  });

  it("reads the one closed shape as not in", async () => {
    h.results.push({ data: { in: false }, error: null });
    expect(await fetchRaceGroup("e1")).toEqual({ in: false });
  });

  it("refuses a link that isn't a token", async () => {
    h.results.push({ data: { in: true, canInvite: true, link: "../x", goalShown: false, members: [] }, error: null });
    expect(await fetchRaceGroup("e1")).toMatchObject({ in: true, link: null });
  });

  it("returns null on a failed read, never 'not in a group'", async () => {
    h.results.push({ data: null, error: { message: "boom" } });
    expect(await fetchRaceGroup("e1")).toBeNull();
    h.results.push({ data: "nonsense", error: null });
    expect(await fetchRaceGroup("e1")).toBeNull();
  });
});

describe("getGroupLink", () => {
  it("returns the token and sends a goal only when it is a valid shown one", async () => {
    h.results.push({ data: { status: "ok", token: TOKEN }, error: null });
    expect(await getGroupLink("e1", 5400.4)).toEqual({ status: "ok", token: TOKEN });
    expect(h.calls[0]).toEqual(["rpc", "race_group_link", { p_edition_id: "e1", p_goal_sec: 5400, p_reset: false }]);
    h.results.push({ data: { status: "ok", token: TOKEN }, error: null });
    await getGroupLink("e1", 5, true);
    expect(h.calls[1]).toEqual(["rpc", "race_group_link", { p_edition_id: "e1", p_goal_sec: null, p_reset: true }]);
  });

  it.each(["closed", "name_required", "limit"])("passes %s through", async (status) => {
    h.results.push({ data: { status }, error: null });
    expect(await getGroupLink("e1", null)).toEqual({ status });
  });

  it("retries once when a racing first call lost on the primary key", async () => {
    h.results.push({ data: null, error: { code: "23505", message: "dup" } }, { data: { status: "ok", token: TOKEN }, error: null });
    expect(await getGroupLink("e1", null)).toEqual({ status: "ok", token: TOKEN });
    expect(h.calls.filter(c => c[0] === "rpc")).toHaveLength(2);
    h.calls = [];
    h.results.push({ data: null, error: { code: "23505" } }, { data: null, error: { code: "23505" } });
    expect(await getGroupLink("e1", null)).toEqual({ status: "error" });
    expect(h.calls.filter(c => c[0] === "rpc")).toHaveLength(2);
  });

  it("maps any other failure, or a malformed token, to error", async () => {
    h.results.push({ data: null, error: { code: "500" } });
    expect(await getGroupLink("e1", null)).toEqual({ status: "error" });
    h.results.push({ data: { status: "ok", token: "short" }, error: null });
    expect(await getGroupLink("e1", null)).toEqual({ status: "error" });
  });
});

describe("joinGroup", () => {
  it.each(["ok", "already", "gone", "full", "name_required", "other_group", "limit"])("maps %s", async (status) => {
    h.results.push({ data: { status, editionId: "e1" }, error: null });
    expect(await joinGroup(TOKEN, null)).toEqual({ status, editionId: "e1" });
  });

  it("sends the token, the goal and the switch, and maps the unknown to error", async () => {
    h.results.push({ data: { status: "weird" }, error: null });
    expect(await joinGroup(TOKEN, 6000, true)).toEqual({ status: "error" });
    expect(h.calls[0]).toEqual(["rpc", "race_group_join", { p_token: TOKEN, p_goal_sec: 6000, p_switch: true }]);
    h.results.push({ data: null, error: { message: "x" } });
    expect(await joinGroup(TOKEN, null)).toEqual({ status: "error" });
  });
});

describe("own-row writes", () => {
  it("leaves with a plain delete of the caller's row, for one race or several", async () => {
    expect(await leaveGroup("u", "e1")).toBe(true);
    expect(h.calls).toEqual([["from", "race_group_members"], ["delete"], ["eq", "user_id", "u"], ["in", "edition_id", ["e1"]]]);
    h.calls = [];
    expect(await leaveGroups("u", [])).toBe(true);
    expect(h.calls).toEqual([]);
    h.results.push({ error: { message: "offline" } });
    expect(await leaveGroups("u", ["a", "b"])).toBe(false);
  });

  it("sets or hides the goal", async () => {
    expect(await setGroupGoal("u", "e1", 5400)).toBe(true);
    expect(h.calls[1]).toEqual(["update", { goal_sec: 5400 }]);
    h.results.push({ error: { message: "x" } });
    expect(await setGroupGoal("u", "e1", null)).toBe(false);
    expect(h.calls.at(-3)).toEqual(["update", { goal_sec: null }]);
  });

  it("syncs only a goal already shown", async () => {
    await syncGroupGoal("u", "e1", 5000);
    expect(h.calls).toEqual([["from", "race_group_members"], ["update", { goal_sec: 5000 }],
      ["eq", "user_id", "u"], ["eq", "edition_id", "e1"], ["not", "goal_sec", "is", null]]);
  });

  it("asks for a touch with a timestamp, never trusting it", async () => {
    expect(await markGroupSeen("u", ["a"])).toBe(true);
    expect(h.calls[1]?.[0]).toBe("update");
    expect(Object.keys(h.calls[1]?.[1] as object)).toEqual(["seen_at"]);
    h.calls = [];
    expect(await markGroupSeen("u", [])).toBe(true);
    expect(h.calls).toEqual([]);
  });
});

describe("fetchMyGroups", () => {
  it("names its columns and maps rows; null on failure", async () => {
    h.results.push({ data: [{ edition_id: "e1", seen_at: "2026-12-01T00:00:00Z" }, { edition_id: 5 }], error: null });
    expect(await fetchMyGroups("u")).toEqual([{ editionId: "e1", seenAt: "2026-12-01T00:00:00Z" }]);
    expect(h.calls).toContainEqual(["select", "edition_id, seen_at"]);
    h.results.push({ data: null, error: { message: "x" } });
    expect(await fetchMyGroups("u")).toBeNull();
  });
});

describe("groupNewsFor", () => {
  const m = (name: string, o: Partial<{ me: boolean; viaMe: boolean; isNew: boolean; goalSec: number | null }> = {}) =>
    ({ name, goalSec: null, me: false, viaMe: false, isNew: false, ...o });
  it("names the first new member and counts them, never the caller", () => {
    const g = { in: true as const, canInvite: true, link: null, goalShown: false, members: [
      m("Me", { me: true, isNew: true }), m("Old"), m("Ana", { isNew: true, viaMe: true, goalSec: 5400 }), m("Bo", { isNew: true })] };
    expect(groupNewsFor(g)).toEqual({ name: "Ana", goalSec: 5400, viaMe: true, count: 2 });
  });
  it("is null with nothing new, not in a group, or no read", () => {
    expect(groupNewsFor({ in: true, canInvite: true, link: null, goalShown: false, members: [m("Old")] })).toBeNull();
    expect(groupNewsFor({ in: false })).toBeNull();
    expect(groupNewsFor(null)).toBeNull();
  });
});

describe("module hygiene", () => {
  it("accepts only 32 lowercase hex", () => {
    expect(isGroupToken(TOKEN)).toBe(true);
    for (const bad of [TOKEN.toUpperCase(), TOKEN + "\n", TOKEN.slice(1), 5, null, "../" + TOKEN]) expect(isGroupToken(bad)).toBe(false);
  });

  it("names its columns on every select and never uses a bare select or *", () => {
    const src = readFileSync("src/raceGroup.ts", "utf8").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/\.select\(\s*\)/);
    expect(src).not.toMatch(/\.select\(\s*["'`]\s*\*/);
    for (const m of src.matchAll(/\.select\(([^)]*)\)/g)) expect(m[1]).toMatch(/^"[a-z_, ]+"$/);
  });
});
