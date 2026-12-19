import { describe, expect, it } from "vitest";
import { MOVE_MUSCLES, MOVE_POSTURE, ROUTINES, ROUTINE_VARIANTS, RUNNING_MUSCLES, cooldownFor, nextVariant, routineVariant } from "../stretch/routines";
import type { CooldownFocus, Routine } from "../stretch/routines";
import stretchCopy from "../i18n/locales/en/stretch.json";
import { POSTURE_LEVEL, PREP_SEC, backTarget, isSideSwitch, positionAt, prepSec, routineMinutes, routineSteps, stepStartMs, totalMs } from "./stretchEngine";

describe("routineSteps", () => {
  it("splits two-sided moves into left then right", () => {
    const steps = routineSteps(ROUTINES.cooldown);
    expect(steps).toHaveLength(12);
    expect(steps.slice(0, 2)).toEqual([
      { move: "calfWall", sec: 30, side: "left", prepSec: 5 },
      { move: "calfWall", sec: 30, side: "right", prepSec: 5 },
    ]);
  });

  it("repeats rounds before the tail", () => {
    const steps = routineSteps(ROUTINES.restday);
    expect(steps).toHaveLength(15);
    expect(steps[7]).toEqual({ ...steps[0], prepSec: 10 });
    expect(steps[14]).toEqual({ move: "child", sec: 60, side: null, prepSec: 10 });
  });

  it("quotes the minutes the routine cards promise", () => {
    expect(routineMinutes(ROUTINES.cooldown)).toBe(7);
    expect(routineMinutes(ROUTINES.recovery)).toBe(9);
    expect(routineMinutes(ROUTINES.warmup)).toBe(3);
    expect(routineMinutes(ROUTINES.restday)).toBe(10);
  });

  it("gives the rest day its own moves, not the cool-down again", () => {
    const moves = (r: Routine) => new Set(r.items.map(i => i.move));
    for (const rest of ROUTINE_VARIANTS.restday) {
      for (const cool of ROUTINE_VARIANTS.cooldown) {
        const shared = [...moves(rest)].filter(m => moves(cool).has(m));
        expect(shared.length, `${rest.variant} rest day vs ${cool.variant} cool-down`).toBeLessThanOrEqual(moves(rest).size / 2);
      }
    }
  });
});

describe("prep time", () => {
  it("is short between moves in the same posture, longer per level crossed", () => {
    expect(prepSec("calfWall", "quad")).toBe(5);
    expect(prepSec("quad", "hipFlexor")).toBe(10);
    expect(prepSec("hipFlexor", "hamStrap")).toBe(10);
    expect(prepSec("kneeChest", "calfWall")).toBe(15);
    expect(prepSec(null, "catCow")).toBe(10);
  });

  it("gives the second side the short prep, the posture already being there", () => {
    const steps = routineSteps(ROUTINES.cooldown);
    const ham = steps.filter(s => s.move === "hamStrap");
    expect(ham.map(s => s.prepSec)).toEqual([10, PREP_SEC]);
  });

  it("times a posture change's prep in the position read", () => {
    const steps = routineSteps(ROUTINES.cooldown);
    const i = steps.findIndex(s => s.move === "hamStrap");
    expect(positionAt(steps, stepStartMs(steps, i) + 7000)).toMatchObject({ index: i, phase: "prep", phaseMs: 10000, remainingMs: 3000 });
    expect(backTarget(steps, positionAt(steps, stepStartMs(steps, i) + 20000))).toBe(stepStartMs(steps, i) + 10000);
  });
});

const ALL_VARIANTS = Object.values(ROUTINE_VARIANTS).flat();
const FOCUSES: CooldownFocus[] = ["standard", "hills", "hard"];
const muscles = (r: Routine) => new Set([...r.items, ...(r.tail ?? [])].flatMap(i => MOVE_MUSCLES[i.move]));

describe("routine order", () => {
  // Each round only goes down toward the floor: getting back up mid-routine costs prep and breaks the flow.
  const downOnly = (r: Routine) => {
    const levels = r.items.map(i => POSTURE_LEVEL[MOVE_POSTURE[i.move]]);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
  };
  it.each(ALL_VARIANTS)("$id ($variant) never gets back up within a round", downOnly);
  it.each(ROUTINE_VARIANTS.cooldown.flatMap(r => FOCUSES.map(f => [r.variant, f] as const)))("the %s cool-down tuned for %s stays down-only", (v, f) => {
    downOnly(cooldownFor(f, v));
  });
});

describe("versions", () => {
  it.each(ROUTINE_VARIANTS.cooldown)("the $variant cool-down stretches every muscle running works hardest", r => {
    for (const m of RUNNING_MUSCLES) expect(muscles(r)).toContain(m);
  });

  it.each(ALL_VARIANTS)("$id ($variant) drops no muscle its original covers", r => {
    for (const m of muscles(ROUTINES[r.id])) expect(muscles(r)).toContain(m);
  });

  // A version that is mostly the same moves isn't variety.
  it("no two versions of a routine share more than half their moves", () => {
    const moves = (r: Routine) => new Set(r.items.map(i => i.move));
    for (const variants of Object.values(ROUTINE_VARIANTS)) {
      variants.forEach((a, i) => variants.slice(i + 1).forEach(b => {
        const shared = [...moves(a)].filter(m => moves(b).has(m)).length;
        expect(shared, `${a.id}: ${a.variant} vs ${b.variant}`).toBeLessThanOrEqual(Math.min(moves(a).size, moves(b).size) / 2);
      }));
    }
  });

  it("stays within a few minutes of the original, so the banner's promise holds", () => {
    for (const r of ALL_VARIANTS) {
      expect(Math.abs(routineMinutes(r) - routineMinutes(ROUTINES[r.id])), `${r.id} ${r.variant}`).toBeLessThanOrEqual(2);
    }
  });

  it("rotates to the version after the last one done, the original for a first or a pre-version entry", () => {
    const e = (routine: string, at: number, variant?: string) => ({ routine, at, ...(variant !== undefined && { variant }) });
    expect(nextVariant("cooldown", [])).toBe("classic");
    expect(nextVariant("cooldown", [e("cooldown", 1)])).toBe("standing");
    expect(nextVariant("cooldown", [e("cooldown", 2, "mix"), e("cooldown", 1, "floor")])).toBe("classic");
    expect(nextVariant("cooldown", [e("cooldown", 1, "floor"), e("restday", 5, "wall")])).toBe("mix");
    expect(nextVariant("warmup", [e("warmup", 1, "classic")])).toBe("classic");
  });

  it("names and describes every version the picker can show (es/fr parity is the i18n test's)", () => {
    const copy = stretchCopy.variants as Record<string, Record<string, { name: string; desc: string }>>;
    for (const [id, variants] of Object.entries(ROUTINE_VARIANTS)) {
      if (variants.length < 2) continue;
      for (const r of variants) expect(copy[id]?.[r.variant], `${id}.${r.variant}`).toMatchObject({ name: expect.any(String), desc: expect.any(String) });
    }
  });

  it("reads an unknown version as the original", () => {
    expect(routineVariant("cooldown", "nope")).toBe(ROUTINES.cooldown);
    expect(routineVariant("cooldown", undefined)).toBe(ROUTINES.cooldown);
  });
});

describe("positionAt", () => {
  const steps = routineSteps(ROUTINES.cooldown);

  it("starts in the prep of the first step", () => {
    expect(positionAt(steps, 0)).toMatchObject({ index: 0, phase: "prep", remainingMs: PREP_SEC * 1000, done: false });
  });

  it("moves to the hold after the prep", () => {
    expect(positionAt(steps, 6000)).toMatchObject({ index: 0, phase: "hold", phaseMs: 30000, remainingMs: 29000 });
  });

  it("catches up across several steps at once", () => {
    expect(positionAt(steps, stepStartMs(steps, 5) + 7000)).toMatchObject({ index: 5, phase: "hold", remainingMs: 28000 });
  });

  it("is done at the end", () => {
    expect(positionAt(steps, totalMs(steps))).toMatchObject({ index: 11, done: true, remainingMs: 0 });
  });
});

describe("cooldownFor", () => {
  it("puts calves first, held longer, after hills", () => {
    const items = cooldownFor("hills").items;
    expect(items.slice(0, 2).map(i => [i.move, i.sec])).toEqual([["calfWall", 45], ["calfBent", 45]]);
    expect(items).toHaveLength(6);
  });

  it("tunes every version, not only the original", () => {
    const hills = cooldownFor("hills", "floor").items;
    expect(hills[0]).toMatchObject({ move: "downDog", sec: 45 });
    const hard = Object.fromEntries(cooldownFor("hard", "standing").items.map(i => [i.move, i.sec]));
    expect(hard).toMatchObject({ standingHam: 45, quad: 30, calfBent: 30 });
    expect(cooldownFor("standard", "mix").variant).toBe("mix");
  });

  it("gives hips and hamstrings longer after a hard session", () => {
    const secs = Object.fromEntries(cooldownFor("hard").items.map(i => [i.move, i.sec]));
    expect(secs).toMatchObject({ hipFlexor: 45, hamStrap: 45, calfWall: 30 });
  });
});

describe("navigation helpers", () => {
  const steps = routineSteps(ROUTINES.cooldown);

  it("reads the second side as a switch", () => {
    expect(isSideSwitch(steps, 1)).toBe(true);
    expect(isSideSwitch(steps, 2)).toBe(false);
    expect(isSideSwitch(steps, 0)).toBe(false);
  });

  it("back restarts a hold well under way, else returns to the previous step", () => {
    const start2 = stepStartMs(steps, 2);
    expect(backTarget(steps, positionAt(steps, start2 + 10000))).toBe(start2 + PREP_SEC * 1000);
    expect(backTarget(steps, positionAt(steps, start2 + 6000))).toBe(stepStartMs(steps, 1));
    expect(backTarget(steps, positionAt(steps, 1000))).toBe(0);
  });
});
