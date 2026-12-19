import { describe, it, expect } from "vitest";
import { reconstructTranscript, stripSessionPrefix, parseSessionPrefix, plansDiffer, type TranscriptRound } from "./coachTranscript";
import type { Plan } from "../types";

// Minimal single-week plans; diffPlans matches sessions by id and compares
// km/type/date. Keeping type+date fixed and varying only km means the diff
// strings are pure ("10 → 8 km") and don't depend on i18n being initialized.
type S = { id: string; date: string; type: string; km: number };
const plan = (sessions: S[]) => ({ weeks: [{ weekNumber: 1, startDate: "2026-07-06", phase: "BUILD", sessions }] }) as unknown as Plan;

const P0 = plan([{ id: "s1", date: "2026-07-08", type: "EASY", km: 10 }, { id: "s2", date: "2026-07-10", type: "TEMPO", km: 5 }]);
const PROP0 = plan([{ id: "s1", date: "2026-07-08", type: "EASY", km: 8 }, { id: "s2", date: "2026-07-10", type: "TEMPO", km: 5 }]);
const PROP1 = plan([{ id: "s1", date: "2026-07-08", type: "EASY", km: 8 }, { id: "s2", date: "2026-07-10", type: "TEMPO", km: 6 }]);

const round = (r: Partial<TranscriptRound> & { round_index: number }): TranscriptRound => ({
  user_feedback: null, rationale: null, outcome: "proposed", proposed_plan: P0, ...r,
});
const changesText = (m: { proposal?: { diff: { changes: string[] }[] } }) =>
  (m.proposal?.diff ?? []).flatMap(w => w.changes).join(" | ");

describe("stripSessionPrefix", () => {
  it("strips a single leading [...] session-context block", () => {
    expect(stripSessionPrefix("[The runner is asking about week 3, LONG on 2026-07-12]\n\nMove it earlier")).toBe("Move it earlier");
  });
  it("leaves a plain report untouched", () => {
    expect(stripSessionPrefix("Move my long run to Sunday")).toBe("Move my long run to Sunday");
  });
  it("only strips at the start, not a mid-text bracket", () => {
    expect(stripSessionPrefix("Swap [tempo] for easy")).toBe("Swap [tempo] for easy");
  });
});

// The exact prefix CoachChat prepends (see its sessionPrefix template).
const SESSION_PREFIX = `[The runner is asking about this planned session — week 3, LONG on 2026-07-26, 18 km @ 5:30/km: "Long steady run"]\n\n`;

describe("parseSessionPrefix", () => {
  it("recovers the session from a full prefix, pace in seconds", () => {
    expect(parseSessionPrefix(SESSION_PREFIX + "Move it earlier")).toEqual({
      type: "LONG", date: "2026-07-26", km: 18, pace: 330, desc: "Long steady run",
    });
  });
  it("handles a pace-less prefix", () => {
    const report = `[The runner is asking about this planned session — week 1, WALK on 2026-07-08, 3 km: "Brisk walk"]\n\nIs this enough?`;
    expect(parseSessionPrefix(report)).toMatchObject({ type: "WALK", km: 3, pace: null });
  });
  it("returns null for a plain report", () => {
    expect(parseSessionPrefix("Help me feel fresh")).toBeNull();
  });
});

describe("plansDiffer (drift guard for resume + Apply)", () => {
  const withDone = (km: number, done: boolean) =>
    ({ weeks: [{ weekNumber: 1, startDate: "2026-07-06", phase: "BUILD", sessions: [{ id: "s1", date: "2026-07-08", type: "EASY", km, done }] }] }) as unknown as Plan;

  it("is false for identical plans (ignoring session order)", () => {
    expect(plansDiffer(P0, P0)).toBe(false);
    const reordered = plan([{ id: "s2", date: "2026-07-10", type: "TEMPO", km: 5 }, { id: "s1", date: "2026-07-08", type: "EASY", km: 10 }]);
    expect(plansDiffer(P0, reordered)).toBe(false);
  });
  it("is true when a coach-editable field changed (km)", () => {
    expect(plansDiffer(P0, PROP0)).toBe(true);
  });
  it("is true when a session was added or removed", () => {
    const oneLess = plan([{ id: "s1", date: "2026-07-08", type: "EASY", km: 10 }]);
    expect(plansDiffer(P0, oneLess)).toBe(true);
  });
  it("ignores progress-only changes (logging a run must not block Apply)", () => {
    expect(plansDiffer(withDone(10, false), withDone(10, true))).toBe(false);
  });
});

describe("reconstructTranscript", () => {
  it("opens a weekly review with the coach, never with the app's request as a user bubble", () => {
    const msgs = reconstructTranscript({
      trajectoryId: "t1", report: "[Weekly review] Write this runner's weekly review.", baseline: P0,
      rounds: [round({ round_index: 0, rationale: "A steady week", proposed_plan: P0 })],
      isOpen: false,
    });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ role: "coach", text: "A steady week" });
  });

  it("renders round 0 as user report + stamped coach bubble with a proposal card", () => {
    const msgs = reconstructTranscript({
      trajectoryId: "t1", report: "Help me feel fresh", baseline: P0,
      rounds: [round({ round_index: 0, rationale: "Lightened the week", proposed_plan: PROP0 })],
      isOpen: false,
    });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toMatchObject({ role: "user", text: "Help me feel fresh" });
    expect(msgs[1]).toMatchObject({ role: "coach", text: "Lightened the week", trajectoryId: "t1", roundIndex: 0 });
    expect(changesText(msgs[1]!)).toContain("8 km"); // s1 10 → 8
  });

  it("folds the diff base forward: a critique diffs against the prior proposal, not the original baseline", () => {
    const msgs = reconstructTranscript({
      trajectoryId: "t1", report: "Lighten it", baseline: P0,
      rounds: [
        round({ round_index: 0, rationale: "R0", outcome: "superseded", proposed_plan: PROP0 }),
        round({ round_index: 1, user_feedback: "also shorten tempo", rationale: "R1", proposed_plan: PROP1 }),
      ],
      isOpen: false,
    });
    // user0, coach0, user1, coach1
    expect(msgs.map(m => m.role)).toEqual(["user", "coach", "user", "coach"]);
    expect(msgs[2]).toMatchObject({ role: "user", text: "also shorten tempo" });
    // Round 1's card is incremental: only the s2 change (5 → 6), NOT s1 (8 in both).
    expect(changesText(msgs[3]!)).toContain("6 km");
    expect(changesText(msgs[3]!)).not.toContain("8 km");
  });

  it("shows no proposal card for a no_valid_adjustment (invalid) round", () => {
    const msgs = reconstructTranscript({
      trajectoryId: "t1", report: "Add a marathon tomorrow", baseline: P0,
      rounds: [round({ round_index: 0, rationale: "Can't do that safely", outcome: "invalid", proposed_plan: P0 })],
      isOpen: false,
    });
    expect(msgs[1]!.proposal).toBeUndefined();
    expect(msgs[1]!.text).toBe("Can't do that safely");
  });

  it("keeps the proposal card on the earlier valid round when a later critique fails", () => {
    const msgs = reconstructTranscript({
      trajectoryId: "t1", report: "Lighten it", baseline: P0,
      rounds: [
        round({ round_index: 0, rationale: "R0", proposed_plan: PROP0 }),
        round({ round_index: 1, user_feedback: "no, way more", rationale: "Too much", outcome: "invalid", proposed_plan: PROP0 }),
      ],
      isOpen: false,
    });
    expect(msgs[1]!.proposal).toBeDefined(); // round 0 keeps its card
    expect(msgs[3]!.proposal).toBeUndefined(); // failed critique has none
  });

  it("diffs the open trajectory's latest proposal against the live plan, not the stored baseline", () => {
    const rounds = [round({ round_index: 0, rationale: "R0", proposed_plan: PROP0 })];
    // Closed: diff vs baseline P0 → s1 changed, card present.
    const closed = reconstructTranscript({ trajectoryId: "t1", report: "x", baseline: P0, rounds, isOpen: false });
    expect(closed[1]!.proposal).toBeDefined();
    // Open with the live plan already equal to the proposal → nothing to apply, no card.
    const open = reconstructTranscript({ trajectoryId: "t1", report: "x", baseline: P0, rounds, isOpen: true, currentPlan: PROP0 });
    expect(open[1]!.proposal).toBeUndefined();
  });

  it("restores the session opener (greeting + card) for a session-seeded conversation", () => {
    const msgs = reconstructTranscript({
      trajectoryId: "t1", report: SESSION_PREFIX + "Move it earlier", baseline: P0,
      rounds: [round({ round_index: 0, rationale: "Moved it", proposed_plan: PROP0 })],
      isOpen: false,
    });
    // opener, user, coach — opener unstamped so it can't be flagged.
    expect(msgs.map(m => m.role)).toEqual(["coach", "user", "coach"]);
    expect(msgs[0]!.trajectoryId).toBeUndefined();
    expect(msgs[0]!.sessionCard).toMatchObject({ title: "Long steady run" });
    expect(msgs[0]!.sessionCard!.meta).toContain("18 km");
    expect(msgs[0]!.sessionCard!.meta).toContain("5:30/km");
    expect(msgs[1]).toMatchObject({ role: "user", text: "Move it earlier" });
  });

  it("starts a plain conversation at the user's message (no greeting in history)", () => {
    const msgs = reconstructTranscript({
      trajectoryId: "t1", report: "Help me feel fresh", baseline: P0,
      rounds: [round({ round_index: 0, rationale: "OK", proposed_plan: PROP0 })],
      isOpen: false,
    });
    expect(msgs[0]).toMatchObject({ role: "user", text: "Help me feel fresh" });
  });

  it("omits the proposal card when a proposal changed nothing", () => {
    const msgs = reconstructTranscript({
      trajectoryId: "t1", report: "Any tweaks?", baseline: P0,
      rounds: [round({ round_index: 0, rationale: "Nothing needs to change", proposed_plan: P0 })],
      isOpen: false,
    });
    expect(msgs[1]!.proposal).toBeUndefined();
  });
});
