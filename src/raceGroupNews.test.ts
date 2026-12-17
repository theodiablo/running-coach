// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ mine: null as unknown, groups: {} as Record<string, unknown>, rpcCalls: [] as string[] }));
vi.mock("./supabase", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => Promise.resolve(h.mine) }) }),
    rpc: (_fn: string, a: { p_edition_id: string }) => { h.rpcCalls.push(a.p_edition_id); return Promise.resolve(h.groups[a.p_edition_id] ?? { data: { in: false }, error: null }); },
  },
}));
const ed = (id: string, date: string) => ({ id, date, distanceKm: 10, verified: true });
vi.mock("./races", () => ({
  listKnownRaces: vi.fn(async () => [
    { id: "r1", name: "Alpha", editions: [ed("e-edge", "2026-12-17"), ed("e-old", "2026-01-01"), ed("e1", "2027-03-01"), ed("e2", "2027-02-01")] },
  ]),
}));
const { fetchGroupNews, utcToday } = await import("./raceGroup");

const grp = (isNew: boolean) => ({ data: { in: true, canInvite: true, link: null, goalShown: false,
  members: [{ name: "Me", me: true }, { name: "Ana", goalSec: 3600, viaMe: true, new: isNew }] }, error: null });

beforeEach(() => { h.rpcCalls = []; h.groups = {}; h.mine = { data: [{ edition_id: "e-old", seen_at: "x" }, { edition_id: "e1", seen_at: "x" }, { edition_id: "e2", seen_at: "x" }], error: null }; });

describe("fetchGroupNews", () => {
  it("reads upcoming groups only and takes the soonest with news", async () => {
    h.groups = { e1: grp(true), e2: grp(true) };
    const r = await fetchGroupNews("u1", "2026-12-17");
    expect(h.rpcCalls.sort()).toEqual(["e1", "e2"]);
    expect(r?.editionId).toBe("e2");
    expect(r?.news).toEqual({ name: "Ana", goalSec: 3600, viaMe: true, count: 1 });
    expect(r?.label).toBe("Alpha 2027");
  });

  it("is null when nothing is new, or any read fails", async () => {
    h.groups = { e1: grp(false), e2: grp(false) };
    expect(await fetchGroupNews("u1", "2026-12-17")).toBeNull();
    h.mine = { data: null, error: { message: "x" } };
    expect(await fetchGroupNews("u1", "2026-12-17")).toBeNull();
    h.mine = { data: [{ edition_id: "e1", seen_at: "x" }], error: null };
    h.groups = { e1: { data: null, error: { message: "x" } } };
    expect(await fetchGroupNews("u1", "2026-12-17")).toBeNull();
  });

  it("reads today as the server does, in UTC, even late in a western evening", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-17T23:30:00-05:00"));
      expect(utcToday()).toBe("2026-12-18");
      h.mine = { data: [{ edition_id: "e-edge", seen_at: "x" }], error: null };
      h.groups = { "e-edge": grp(true) };
      expect(await fetchGroupNews("u1")).toBeNull();
      expect(h.rpcCalls).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
});
