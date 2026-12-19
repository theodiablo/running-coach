import { describe, it, expect, afterEach, vi } from "vitest";
import * as fc from "fast-check";
import { buildPlan } from "./plan";
import { applySessionEdit, EDIT_TYPES } from "./planEdit";
import { claimedRunIds, linkSession, releaseRun, skipSession, toggleSession, unlinkSession } from "./sessionMatch";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import { addDays as addDaysJs } from "../../supabase/functions/_shared/coach/weeks.mjs";
import type { Plan, PlanSession } from "../types";

// Random sequences of everything that writes session progress, with the
// invariants checked after every step: a runId never outlives its done or its
// run, and one run settles at most one session.
const addDays = addDaysJs as (ymd: string, n: number) => string;
afterEach(() => { vi.useRealTimers(); });

const RUN_IDS = ["r0", "r1", "r2", "r3", "r4"];
// Half the ops land on a handful of sessions, so link-then-untick-style sequences on one session come up.
const at = fc.oneof(fc.nat({ max: 4 }), fc.nat());
const op = fc.oneof(
  fc.record({ kind: fc.constant("toggle" as const), at }),
  fc.record({ kind: fc.constant("skip" as const), at }),
  fc.record({ kind: fc.constant("link" as const), at, run: fc.constantFrom(...RUN_IDS), shift: fc.integer({ min: -4, max: 4 }) }),
  fc.record({ kind: fc.constant("tickOnly" as const), at }),
  fc.record({ kind: fc.constant("unlink" as const), at }),
  fc.record({ kind: fc.constant("deleteRun" as const), run: fc.constantFrom(...RUN_IDS) }),
  fc.record({ kind: fc.constant("move" as const), at, shift: fc.integer({ min: -3, max: 3 }), km: fc.integer({ min: 1, max: 40 }) }),
  fc.record({ kind: fc.constant("add" as const), at, type: fc.constantFrom(...EDIT_TYPES), km: fc.integer({ min: 1, max: 40 }) }),
  fc.record({ kind: fc.constant("delete" as const), at }),
);
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never;

const ANCHOR = "2026-03-04";
const plan0 = (): Plan => {
  vi.setSystemTime(new Date(ANCHOR + "T09:00:00"));
  return buildPlan(addDays(ANCHOR, 10 * 7), 3000, [{ dayOffset: 1, minutes: 40 }, { dayOffset: 3, minutes: 45 }, { dayOffset: 6, minutes: 80 }],
    10, 0, { style: "polarized" }) as unknown as Plan;
};

type Located = PlanSession & { wNum: number };
const located = (p: Plan): Located[] => p.weeks.flatMap(w => w.sessions.map(s => ({ ...s, wNum: w.weekNumber })));
// A session with no `skipped` key and one with `skipped: false` mean the same.
const norm = (p: Plan): Plan => ({ ...p, weeks: p.weeks.map(w => ({ ...w, sessions: w.sessions.map(s => ({ ...s, skipped: !!s.skipped })) })) });
const pick = (p: Plan, at: number): Located | undefined => { const all = located(p); return all[at % all.length]; };

function step(p: Plan, runs: Set<string>, o: Op): Plan {
  if (o.kind === "deleteRun") {
    runs.delete(o.run);
    const next = releaseRun(p, o.run) ?? p;
    // The session a deleted run settled reads as open again, not as done by nothing.
    for (const s of located(p).filter(x => x.runId === o.run))
      expect(located(next).find(x => x.id === s.id)?.done, `${s.id} still done after ${o.run} was deleted`).toBe(false);
    return next;
  }
  const s = pick(p, o.at);
  if (!s) return p;
  switch (o.kind) {
    case "toggle": return toggleSession(p, s.wNum, s.id);
    case "skip": return skipSession(p, s.wNum, s.id);
    case "tickOnly": return linkSession(p, s.wNum, s.id, null);
    case "unlink": return unlinkSession(p, s.wNum, s.id);
    case "link": return runs.has(o.run) ? linkSession(p, s.wNum, s.id, o.run, addDays(s.date, o.shift)) : p;
    case "move": return applySessionEdit(p, { kind: "update", sessionId: s.id, date: addDays(s.date, o.shift), type: s.type, km: o.km }, ANCHOR) ?? p;
    case "add": return applySessionEdit(p, { kind: "add", date: s.date, type: o.type, km: o.km }, ANCHOR) ?? p;
    case "delete": return applySessionEdit(p, { kind: "delete", sessionId: s.id }, ANCHOR) ?? p;
  }
}

function checkInvariants(p: Plan, runs: Set<string>) {
  const all = located(p);
  const linked = all.filter(s => s.runId).map(s => s.runId!);
  for (const s of all) if (s.runId) expect(s.done, `${s.id} holds ${s.runId} without done`).toBe(true);
  expect(new Set(linked).size, "one run settles one session").toBe(linked.length);
  for (const id of linked) expect(runs.has(id), `${id} was deleted but is still claimed`).toBe(true);
  expect(claimedRunIds(p)).toEqual(new Set(linked));
  const ids = all.map(s => s.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const w of p.weeks) for (const s of w.sessions)
    if (s.type !== "RACE") expect(s.date >= w.startDate! && s.date < addDays(w.startDate!, 7), `${s.id} left week ${w.weekNumber}`).toBe(true);
}

describe("session progress writers (stateful properties)", () => {
  it("hold their invariants over any sequence of ticks, links, skips, edits and run deletions", () => {
    fc.assert(fc.property(fc.array(op, { maxLength: 40 }), ops => {
      let p = plan0();
      const runs = new Set(RUN_IDS);
      for (const o of ops) { p = step(p, runs, o); checkInvariants(p, runs); }
    }), { numRuns: 200 });
  });

  it("undoes a link exactly, wherever the plan stands", () => {
    fc.assert(fc.property(fc.array(op, { maxLength: 20 }), fc.nat(), fc.integer({ min: -4, max: 4 }), (ops, at, shift) => {
      let p = plan0();
      const runs = new Set(RUN_IDS);
      for (const o of ops) p = step(p, runs, o);
      const s = pick(p, at);
      const free = RUN_IDS.find(r => runs.has(r) && !claimedRunIds(p).has(r));
      fc.pre(!!s && !!free && !s.done && !s.skipped);
      const linked = linkSession(p, s!.wNum, s!.id, free!, addDays(s!.date, shift));
      expect(linked).not.toBe(p);
      expect(norm(unlinkSession(linked, s!.wNum, s!.id, s!.date))).toEqual(norm(p));
    }), { numRuns: 200 });
  });

  it("refuses a run another session already claims", () => {
    fc.assert(fc.property(fc.array(op, { maxLength: 30 }), fc.nat(), (ops, at) => {
      let p = plan0();
      const runs = new Set(RUN_IDS);
      for (const o of ops) p = step(p, runs, o);
      const s = pick(p, at);
      const taken = located(p).find(x => x.runId && x.id !== s?.id);
      fc.pre(!!s && !!taken);
      expect(linkSession(p, s!.wNum, s!.id, taken!.runId!)).toBe(p);
    }), { numRuns: 200 });
  });
});
