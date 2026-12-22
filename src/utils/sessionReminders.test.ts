import { describe, it, expect } from "vitest";
import {
  reminderSchedule, reminderId, fireAt, nextReminderPreview,
  MAX_PENDING, DEFAULT_REMINDER_PREFS, SMALL_ASK_AFTER, CHECKIN_AFTER, RACE_CHECKIN_DAYS, type ReminderPrefs,
} from "./sessionReminders";
import type { Plan } from "../types";

const sess = (id: string, date: string, extra: Record<string, unknown> = {}) =>
  ({id, date, type: "EASY", desc: "Easy run 5km", km: 5, pace: 360, ...extra});

const planOf = (sessions: ReturnType<typeof sess>[]) =>
  ({weeks: [{weekNumber: 1, startDate: sessions[0]?.date || "", phase: "base", sessions}]} as unknown as Plan);

const on: ReminderPrefs = {enabled: true, time: "18:00", leadDays: 1};
const now = new Date(2026, 2, 10, 9, 0); // 2026-03-10 09:00 local
// The date `offset` days from `now`'s day.
const day = (offset: number) => {
  const d = new Date(2026, 2, 10 + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

describe("reminderId", () => {
  it("is stable across calls", () => {
    expect(reminderId("sess-abc")).toBe(reminderId("sess-abc"));
  });

  it("stays inside a positive 31-bit Java int", () => {
    for (const id of ["a", "sess-abc", "w3-long-2026-03-14", "", "é🏃"]) {
      const n = reminderId(id);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(0x7fffffff);
    }
  });

  it("separates distinct session ids", () => {
    const ids = ["s1", "s2", "s3", "w1-easy", "w1-long"].map(reminderId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("fireAt", () => {
  it("fires the evening before at the chosen time when leadDays is 1", () => {
    const at = fireAt("2026-03-14", {enabled: true, time: "18:30", leadDays: 1});
    expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()])
      .toEqual([2026, 2, 13, 18, 30]);
  });

  it("fires on the morning of the session when leadDays is 0", () => {
    const at = fireAt("2026-03-14", {enabled: true, time: "07:00", leadDays: 0});
    expect([at.getDate(), at.getHours()]).toEqual([14, 7]);
  });

  it("rolls back across a month boundary", () => {
    const at = fireAt("2026-03-01", {enabled: true, time: "18:00", leadDays: 1});
    expect([at.getMonth(), at.getDate()]).toEqual([1, 28]); // 2026-02-28
  });

  it("falls back to a sane time on a malformed preference", () => {
    const at = fireAt("2026-03-14", {enabled: true, time: "nonsense", leadDays: 0});
    expect([at.getHours(), at.getMinutes()]).toEqual([18, 0]);
  });
});

describe("reminderSchedule", () => {
  it("returns nothing when disabled", () => {
    expect(reminderSchedule(planOf([sess("a", "2026-03-14")]), {...on, enabled: false}, now)).toEqual([]);
  });

  it("returns nothing for a null plan", () => {
    expect(reminderSchedule(null, on, now)).toEqual([]);
  });

  it("skips done and skipped sessions", () => {
    const plan = planOf([
      sess("done", "2026-03-14", {done: true}),
      sess("skipped", "2026-03-15", {skipped: true}),
      sess("open", "2026-03-16"),
    ]);
    expect(reminderSchedule(plan, on, now).map(r => r.sessionId)).toEqual(["open"]);
  });

  it("skips reminders whose fire time has already passed", () => {
    // At 09:00 on the 10th, the 18:00-on-the-9th reminder for the 10th is gone,
    // but the 18:00-on-the-10th reminder for the 11th is still ahead.
    const plan = planOf([sess("today", "2026-03-10"), sess("tomorrow", "2026-03-11")]);
    expect(reminderSchedule(plan, on, now).map(r => r.sessionId)).toEqual(["tomorrow"]);
  });

  it("orders soonest first", () => {
    const plan = planOf([sess("c", "2026-03-20"), sess("a", "2026-03-12"), sess("b", "2026-03-15")]);
    expect(reminderSchedule(plan, on, now).map(r => r.sessionId)).toEqual(["a", "b", "c"]);
  });

  it("never schedules more than MAX_PENDING", () => {
    // Done sessions in between keep the ladder from going quiet, so the cap is what limits it.
    const sessions = Array.from({length: 120}, (_, i) => sess("s" + i, day(2 + i), i % 2 ? {done: true} : {}));
    const got = reminderSchedule(planOf(sessions), on, now);
    expect(got).toHaveLength(MAX_PENDING);
    expect(got[0]!.sessionId).toBe("s0");
  });

  it("honours an explicit max", () => {
    const plan = planOf([sess("a", "2026-03-12"), sess("b", "2026-03-13"), sess("c", "2026-03-14")]);
    expect(reminderSchedule(plan, on, now, {max: 2}).map(r => r.sessionId)).toEqual(["a", "b"]);
  });

  it("derives ids that match reminderId, so a later sync can cancel them", () => {
    const plan = planOf([sess("w2-long", "2026-03-14")]);
    expect(reminderSchedule(plan, on, now)![0]!.id).toBe(reminderId("w2-long"));
  });

  it("gives every reminder a non-empty title and body", () => {
    const plan = planOf([sess("a", "2026-03-14")]);
    const r = reminderSchedule(plan, on, now)[0];
    expect(r!.title.length).toBeGreaterThan(0);
    expect(r!.body).toContain("km");
  });

  it("puts the distance and expected time on the collapsed line", () => {
    const r = reminderSchedule(planOf([sess("a", "2026-03-14", {km: 8, pace: 360})]), on, now)[0];
    expect(r!.body).toContain("8 km");
    expect(r!.body).toContain("~48 min");
    expect(r!.largeBody.startsWith(r!.body)).toBe(true);
  });

  it("omits distance and time when the session has none", () => {
    const r = reminderSchedule(planOf([sess("x", "2026-03-14", {type: "OTHER", km: 0, pace: null})]), on, now)[0];
    expect(r!.body).not.toContain("km");
    expect(r!.body).not.toContain("~");
  });

  it("is idempotent — same inputs, same ids and times", () => {
    const plan = planOf([sess("a", "2026-03-12"), sess("b", "2026-03-15")]);
    const a = reminderSchedule(plan, on, now);
    const b = reminderSchedule(plan, on, now);
    expect(a.map(r => [r.id, r.at.getTime()])).toEqual(b.map(r => [r.id, r.at.getTime()]));
  });
});

describe("nextReminderPreview", () => {
  it("returns the soonest fire time", () => {
    const plan = planOf([sess("b", "2026-03-15"), sess("a", "2026-03-12")]);
    expect(nextReminderPreview(plan, on, now)).toEqual(fireAt("2026-03-12", on));
  });

  it("returns null when nothing is scheduled", () => {
    expect(nextReminderPreview(planOf([sess("a", "2026-03-01")]), on, now)).toBeNull();
    expect(nextReminderPreview(null, on, now)).toBeNull();
  });
});

describe("DEFAULT_REMINDER_PREFS", () => {
  it("ships off, so nothing schedules until the user opts in", () => {
    expect(DEFAULT_REMINDER_PREFS.enabled).toBe(false);
  });
});

describe("reminderSchedule · recovery after the race", () => {
  it("reminds for the easy days after the race like any other untouched session", () => {
    const plan = {
      raceDate: "2026-03-14", recovery: { race: "2026-03-14", km: 10, until: "2026-03-20" },
      weeks: [
        {weekNumber: 1, startDate: "2026-03-09", phase: "RACE", sessions: [
          sess("race", "2026-03-14", {type: "RACE", km: 10}), sess("w1d6", "2026-03-15", {sd: {kind: "recovery"}})]},
        {weekNumber: 2, startDate: "2026-03-16", phase: "RECOVERY", sessions: [sess("w2d2", "2026-03-18", {sd: {kind: "recovery"}})]},
      ],
    } as unknown as Plan;
    expect(reminderSchedule(plan, on, now).map(r => r.sessionId)).toContain("w1d6");
    expect(reminderSchedule(plan, on, now).map(r => r.sessionId)).toContain("w2d2");
  });
});

describe("reminderSchedule · what's next", () => {
  // Race 2026-03-14, easy through 2026-03-20: the prompt follows the last easy day.
  const withRecovery = (extra: Record<string, unknown> = {}) => ({
    raceDate: "2026-03-14", recovery: {race: "2026-03-14", km: 10, until: "2026-03-20"}, ...extra,
    weeks: [{weekNumber: 1, startDate: "2026-03-09", phase: "RACE", sessions: [sess("race", "2026-03-14", {type: "RACE", km: 10, done: true})]}],
  } as unknown as Plan);

  it("adds one reminder the day after the recovery ends, when Home asks the question", () => {
    const due = reminderSchedule(withRecovery(), on, now);
    expect(due).toHaveLength(1);
    expect(due[0]!.id).toBe(reminderId("whatsnext:2026-03-14"));
    expect(due[0]!.sessionId).toBe("whatsnext:2026-03-14");
    expect(due[0]!.title).toBe("What's next?");
    // 2026-03-21 whatever the lead: the evening before, Home still shows the recovery.
    expect([due[0]!.at.getMonth(), due[0]!.at.getDate(), due[0]!.at.getHours()]).toEqual([2, 21, 18]);
  });

  it("morning-of preference fires the morning after the last easy day", () => {
    const at = reminderSchedule(withRecovery(), {...on, leadDays: 0}, now)![0]!.at;
    expect([at.getDate(), at.getHours()]).toEqual([21, 18]);
  });

  it("only when reminders are on, and not once it has passed", () => {
    expect(reminderSchedule(withRecovery(), {...on, enabled: false}, now)).toEqual([]);
    expect(reminderSchedule(withRecovery(), on, new Date(2026, 2, 25, 9, 0))).toEqual([]);
  });

  it("is gone with the plan that carried the recovery", () => {
    const replacement = {goal: {kind: "open"}, weeks: [{weekNumber: 1, startDate: "2026-03-23", phase: "BASE", sessions: [sess("w1d2", "2026-03-25")]}]} as unknown as Plan;
    expect(reminderSchedule(replacement, on, now).map(r => r.sessionId)).toEqual(["w1d2"]);
  });
});

describe("reminderSchedule · the ladder", () => {
  // Ten sessions on consecutive days from the day after tomorrow, none touched.
  const untouched = (n = 10, from = 2) => Array.from({length: n}, (_, i) => sess("s" + i, day(from + i)));
  const stages = (plan: Plan, ctx = {}) => reminderSchedule(plan, on, now, ctx).map(r => r.stage);

  it("walks down: normal, a smaller ask, one check-in, then quiet", () => {
    expect(stages(planOf(untouched()))).toEqual([
      ...Array(SMALL_ASK_AFTER).fill("normal"),
      ...Array(CHECKIN_AFTER - SMALL_ASK_AFTER).fill("small"),
      "drift",
    ]);
  });

  it("sends the check-in as its own kind, opening the plan change", () => {
    const drift = reminderSchedule(planOf(untouched()), on, now).at(-1)!;
    expect(drift).toMatchObject({kind: "checkin", target: "changePlan", sessionId: "s" + CHECKIN_AFTER});
    expect(drift.at).toEqual(fireAt(day(2 + CHECKIN_AFTER), on));
  });

  it("asks for 15 minutes on the smaller rung, without touching the session", () => {
    const small = reminderSchedule(planOf(untouched()), on, now)[SMALL_ASK_AFTER]!;
    expect(small.title).toBe("Tomorrow: just 15 minutes");
    expect(small.body).toBe("It still counts.");
    expect(small).toMatchObject({kind: "session", target: "session"});
  });

  it("counts sessions already gone untouched", () => {
    const plan = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1)), sess("a", day(2))]);
    expect(stages(plan)).toEqual(["small"]);
  });

  it("starts over at a logged run", () => {
    const plan = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1)), sess("a", day(2))]);
    expect(stages(plan, {runs: [{date: day(-1)}]})).toEqual(["normal"]);
  });

  it("starts over at a done or skipped session: the runner answered", () => {
    for (const answer of [{done: true}, {skipped: true}]) {
      const plan = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1), answer), sess("a", day(2))]);
      expect(stages(plan)).toEqual(["normal"]);
    }
  });

  it("starts over at a rebuild: sessions carried from the old plan do not count", () => {
    const plan = planOf([sess("past-w1d1", day(-5)), sess("past-w1d3", day(-3)), sess("past-w1d5", day(-1)), sess("w1d1", day(6))]);
    expect(stages(plan)).toEqual(["normal"]);
  });

  it("sends the check-in early after two idle weeks, once the smaller ask has gone out", () => {
    // One session a week: the smaller ask still gets its turn before the check-in.
    const plan = planOf([sess("p1", day(-21)), sess("p2", day(-14)), sess("p3", day(-7)), sess("a", day(2)), sess("b", day(9)), sess("c", day(16))]);
    expect(stages(plan)).toEqual(["small", "drift"]);
  });

  it("starts over at a race the runner answered, and does not count one still ahead", () => {
    const answered = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-2)),
      sess("race-x", day(-1), {type: "RACE", done: true}), sess("a", day(2))]);
    expect(stages(answered)).toEqual(["normal"]);
    const open = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("race-x", day(-1), {type: "RACE"}), sess("a", day(2))]);
    expect(stages(open)).toEqual(["normal"]);
  });

  it("stays quiet once the check-in has passed, without sending it again", () => {
    const gone = Array.from({length: CHECKIN_AFTER + 1}, (_, i) => sess("p" + i, day(-20 + i)));
    expect(reminderSchedule(planOf([...gone, sess("a", day(2)), sess("b", day(4))]), on, now)).toEqual([]);
  });

  it("keeps the normal reminder for cross-training on the smaller rung", () => {
    const plan = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1)), sess("x", day(2), {type: "OTHER", km: 0, pace: null})]);
    const r = reminderSchedule(plan, on, now)[0]!;
    expect(r.stage).toBe("normal");
    expect(r.title).toBe("Training tomorrow");
  });
});

describe("reminderSchedule · runs left before the race", () => {
  const race = (date: string) => sess("race", date, {type: "RACE", km: 21.1});
  const title = (plan: Plan, ctx = {}) => reminderSchedule(plan, on, now, ctx)[0]!.title;

  it("counts the untouched runs up to the race, this one included", () => {
    const plan = planOf([sess("a", day(2)), sess("b", day(4)), sess("c", day(6)), race(day(8))]);
    expect(title(plan)).toBe("Run tomorrow · 3 to race day");
  });

  it("keeps the race's name out of the title, which has no room for it", () => {
    const plan = planOf([sess("a", day(2)), sess("b", day(4)), race(day(8))]);
    expect(title(plan, {raceName: "Behobia"})).toBe("Run tomorrow · 2 to race day");
  });

  it("names the race in the text when the name is short, without the edition's year", () => {
    const lapsed = (name: string) => reminderSchedule(planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1)),
      sess("a", day(2)), sess("b", day(4)), race(day(8))]), on, now, {raceName: name})[0]!.body;
    expect(lapsed("Marathon de Paris 2027")).toContain("before Marathon de Paris.");
    expect(lapsed("Marathon International de Paris 2026")).toContain("before race day.");
  });

  it("never counts down to zero", () => {
    // A session moved onto race day itself has no runs left before it.
    expect(title(planOf([sess("a", day(2)), race(day(2))]))).toBe("Training tomorrow");
  });

  it("says so when it is the last one", () => {
    expect(title(planOf([sess("a", day(2)), race(day(8))]))).toBe("Tomorrow · last run before race day");
  });

  it("leaves out done sessions and cross-training", () => {
    const plan = planOf([sess("a", day(2)), sess("b", day(4), {done: true}), sess("x", day(5), {type: "OTHER", km: 0}), sess("c", day(6)), race(day(8))]);
    expect(title(plan)).toBe("Run tomorrow · 2 to race day");
  });

  it("stays out of the title further than eight weeks out, and without a race", () => {
    expect(title(planOf([sess("a", day(2)), race(day(70))]))).toBe("Training tomorrow");
    expect(title(planOf([sess("a", day(2))]))).toBe("Training tomorrow");
  });

  it("reframes it as time left on the smaller rung", () => {
    const plan = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1)), sess("a", day(2)), sess("b", day(4)), race(day(8))]);
    expect(reminderSchedule(plan, on, now)[0]!.body).toBe("It still counts. Start now and you still get 2 runs in before race day.");
  });

  it("leaves the race's own reminder alone", () => {
    const r = reminderSchedule(planOf([race(day(2))]), on, now)[0]!;
    expect(r.title).toBe("Training tomorrow");
    expect(r.stage).toBe("normal");
  });
});

describe("reminderSchedule · the night-before tip", () => {
  const plan = planOf([sess("a", day(2))]);
  const lines = (prefs: ReminderPrefs) => reminderSchedule(plan, prefs, now)[0]!.largeBody.split("\n");

  it("adds one practical line the evening before", () => {
    expect(lines(on)).toHaveLength(3);
    expect(lines(on)[2]!.length).toBeGreaterThan(10);
  });

  it("is the same line on every sync", () => {
    expect(lines(on)[2]).toBe(lines(on)[2]);
  });

  it("does not count down to a race the runner will not start", () => {
    const plan = (extra: Record<string, unknown>) => planOf([sess("a", day(2)), sess("b", day(4)), sess("race", day(12), {type: "RACE", km: 10, ...extra})]);
    expect(reminderSchedule(plan({}), on, now)[0]!.title).toContain("2");
    expect(reminderSchedule(plan({skipped: true}), on, now)[0]!.title).not.toMatch(/\d/);
  });

  it("quotes nothing when the reason is only punctuation", () => {
    const past = [-9, -8, -7].map(d => sess("p" + d, day(d)));
    const [r] = reminderSchedule(planOf([...past, sess("a", day(2))]), on, now, {why: "..."});
    expect(r!.stage).toBe("small");
    expect(r!.body).not.toContain("“");
  });

  it("rides the short line where the platform shows nothing else", () => {
    const plan = planOf([sess("a", day(2))]);
    const android = reminderSchedule(plan, on, now)[0]!;
    const ios = reminderSchedule(plan, on, now, {bodyOnly: true})[0]!;
    expect(android.body).not.toContain("\n");
    expect(ios.body).toBe(android.body + "\n" + android.largeBody.split("\n").at(-1));
    expect(reminderSchedule(plan, {...on, leadDays: 0}, now, {bodyOnly: true})[0]!.body).not.toContain("\n");
  });

  it("is absent on the morning of, when there is nothing left to prepare", () => {
    expect(lines({...on, leadDays: 0})).toHaveLength(2);
  });
});

describe("reminderSchedule · two weeks before the race", () => {
  const race = sess("race", day(40), {type: "RACE", km: 21.1});
  // Went quiet long ago, with sessions still planned up to the race.
  const gone = Array.from({length: CHECKIN_AFTER + 2}, (_, i) => sess("p" + i, day(-20 + i)));
  const ahead = [sess("a", day(10)), sess("b", day(20)), sess("c", day(30))];
  const checks = (plan: Plan, ctx = {}) => reminderSchedule(plan, on, now, ctx).filter(r => r.stage === "race");

  it("breaks the quiet once, on that day", () => {
    const got = reminderSchedule(planOf([...gone, ...ahead, race]), on, now, {raceName: "Behobia"});
    expect(got.map(r => r.sessionId)).toEqual(["racecheck:" + race.date]);
    expect(got[0]).toMatchObject({kind: "checkin", target: "changePlan", stage: "race", title: "Behobia is in two weeks"});
    expect([got[0]!.at.getDate(), got[0]!.at.getHours()]).toEqual([new Date(2026, 2, 10 + 40 - RACE_CHECKIN_DAYS).getDate(), 18]);
  });

  it("says nothing to a runner who is training", () => {
    const plan = planOf([...gone, ...ahead, race]);
    expect(checks(plan)).toHaveLength(1);
    expect(checks(plan, {runs: [{date: day(-1)}]})).toEqual([]);
  });

  it("still fires when the drift check-in was the last session before that day", () => {
    const plan = planOf([sess("p1", day(-6)), sess("p2", day(-4)), sess("p3", day(-2)), sess("a", day(5)), sess("b", day(24)), race]);
    const got = reminderSchedule(plan, on, now);
    expect(got.map(r => r.stage)).toEqual(["small", "drift", "race"]);
    expect(got[1]!.sessionId).toBe("b");
  });

  it("is not sent once that day has passed", () => {
    const late = sess("race", day(RACE_CHECKIN_DAYS - 1), {type: "RACE", km: 21.1});
    expect(checks(planOf([...gone, sess("a", day(3)), late]))).toEqual([]);
  });
});

describe("reminderSchedule · what the ladder never holds against the runner", () => {
  const stages = (plan: Plan, ctx = {}) => reminderSchedule(plan, on, now, ctx).map(r => r.stage);
  const gone = Array.from({length: CHECKIN_AFTER + 2}, (_, i) => sess("p" + i, day(-20 + i)));
  const ahead = [sess("a", day(2)), sess("b", day(4)), sess("c", day(6)), sess("d", day(8))];

  it("sessions from before reminders could reach them on this device", () => {
    expect(stages(planOf([...gone, ...ahead]))).toEqual([]);
    expect(stages(planOf([...gone, ...ahead]), {since: day(0)})).toEqual(["normal", "normal", "normal", "small"]);
  });

  it("a run logged on the session's own day", () => {
    const plan = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1)), sess("a", day(2))]);
    expect(stages(plan, {runs: [{date: day(-1)}]})).toEqual(["normal"]);
    expect(stages(plan, {runs: [{date: day(-2)}]})).toEqual(["normal"]);
    expect(stages(plan, {runs: [{date: day(-6)}]})).toEqual(["small"]);
  });

  it("reads the newest run, wherever it sits in the log", () => {
    const plan = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1)), sess("a", day(2))]);
    expect(stages(plan, {runs: [{date: day(-9)}, {date: day(-1)}, {date: day(-7)}]})).toEqual(["normal"]);
  });

  it("a session skipped ahead of time: it neither counts nor restarts the reminders", () => {
    const plan = planOf([...gone, sess("a", day(2)), sess("later", day(5), {skipped: true}), sess("b", day(7))]);
    expect(stages(plan)).toEqual([]);
  });

  it("can send the check-in again after the runner came back and drifted once more", () => {
    const back = sess("back", day(-1), {done: true});
    const plan = planOf([...gone, back, ...Array.from({length: 8}, (_, i) => sess("n" + i, day(2 + i)))]);
    expect(stages(plan).filter(s => s === "drift")).toHaveLength(1);
  });

  it("an unopened app, when runs arrive by import: the future is not assumed untouched", () => {
    const plan = planOf(Array.from({length: 10}, (_, i) => sess("s" + i, day(2 + i))));
    expect(stages(plan, {imports: true})).toEqual(Array(10).fill("normal"));
    // Nor do idle days run on into the future: two weeks from the first miss to a future session is not two idle weeks.
    const sparse = planOf([sess("p1", day(-9)), sess("p2", day(-7)), sess("p3", day(-4)), sess("p4", day(-2)),
      ...[2, 3, 5, 8, 10, 12].map(n => sess("f" + n, day(n)))]);
    expect(stages(sparse, {imports: true})).toEqual(Array(6).fill("small"));
    // What already went untouched still counts.
    const lapsed = planOf([sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1)), sess("a", day(2)), sess("b", day(4))]);
    expect(stages(lapsed, {imports: true})).toEqual(["small", "small"]);
  });
});

describe("reminderSchedule · quiet stays quiet", () => {
  const gone = Array.from({length: CHECKIN_AFTER + 2}, (_, i) => sess("p" + i, day(-20 + i)));

  it("skips the race's own reminder for a runner who stopped", () => {
    const race = sess("race", day(5), {type: "RACE", km: 10});
    expect(reminderSchedule(planOf([...gone, sess("a", day(2)), race]), on, now)).toEqual([]);
    expect(reminderSchedule(planOf([sess("a", day(2)), race]), on, now).map(r => r.sessionId)).toEqual(["a", "race"]);
  });

  it("does not announce the end of a recovery that never happened", () => {
    const plan = {...planOf([...gone, sess("race", day(-12), {type: "RACE", km: 10}), sess("r1", day(-10))]),
      recovery: {race: day(-12), km: 10, until: day(1)}} as unknown as Plan;
    expect(reminderSchedule(plan, on, now)).toEqual([]);
  });

  it("keeps the tip off the race and off cross-training", () => {
    const plan = planOf([sess("x", day(2), {type: "OTHER", km: 0}), sess("race", day(3), {type: "RACE", km: 10})]);
    for (const r of reminderSchedule(plan, on, now)) expect(r.largeBody.split("\n")).toHaveLength(2);
  });
});

describe("reminderSchedule · the runner's own reason", () => {
  const why = "finish with my brother";
  const lapsed = [sess("p1", day(-5)), sess("p2", day(-3)), sess("p3", day(-1))];

  it("is quoted on the smaller ask, in place of the generic line", () => {
    const plan = planOf([...lapsed, sess("a", day(2)), sess("b", day(4)), sess("race", day(8), {type: "RACE"})]);
    const r = reminderSchedule(plan, on, now, {why})[0]!;
    expect(r.body).toBe("It still counts. You said: “finish with my brother”.");
    expect(r.largeBody).toContain("you still get 2 runs in");
    expect(r.largeBody).toContain("You said: “finish with my brother”.");
  });

  it("is quoted on the check-in, in the one line iOS shows", () => {
    const drift = reminderSchedule(planOf(Array.from({length: 10}, (_, i) => sess("s" + i, day(2 + i)))), on, now, {why}).at(-1)!;
    expect(drift.stage).toBe("drift");
    expect(drift.body).toBe("Two taps to fit it to where you are now. You said: “finish with my brother”.");
    expect(drift.largeBody).toBe(drift.body);
  });

  it("does not double the runner's own full stop", () => {
    const r = reminderSchedule(planOf([...lapsed, sess("a", day(2))]), on, now, {why: "Do it for Dad."})[0]!;
    expect(r.body).toBe("It still counts. You said: “Do it for Dad”.");
  });

  it("stays out of a reminder to a runner who is training", () => {
    const r = reminderSchedule(planOf([sess("a", day(2))]), on, now, {why})[0]!;
    expect(r.body + r.largeBody).not.toContain("You said");
  });

  it("adds nothing when the runner gave none", () => {
    const r = reminderSchedule(planOf([...lapsed, sess("a", day(2))]), on, now, {why: "  "})[0]!;
    expect(r.body).toBe("It still counts.");
  });
});

