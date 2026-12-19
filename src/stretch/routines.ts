// The stretching content, as data: the moves and the routines built from them.
// Copy lives in the `stretch` locale files keyed by these ids. The research
// behind the choices (and what the copy must never claim): docs/stretching.md.

import type { TFunction } from "i18next";
import type { PoseId } from "./poses";

export type MoveId = PoseId;

/** "hold" counts down a static stretch; "drill" times a moving one. */
export const MOVE_KIND: Record<MoveId, "hold" | "drill"> = {
  calfWall: "hold", calfBent: "hold", calfToeWall: "hold", quad: "hold", standingHam: "hold", standFigureFour: "hold",
  hipFlexor: "hold", lizard: "hold", couch: "hold", seatedHam: "hold", figureFour: "hold",
  hamStrap: "hold", kneeChest: "hold", child: "hold", legsWall: "hold",
  downDog: "hold", pigeon: "hold", sideQuad: "hold",
  legSwing: "drill", lunge: "drill", highKnees: "drill", calfRaise: "drill", catCow: "drill",
};

/** How the body is placed for a move: getting between levels takes longer than between moves on the same one. */
export type Posture = "stand" | "kneel" | "sit" | "lie";

export const MOVE_POSTURE: Record<MoveId, Posture> = {
  calfWall: "stand", calfBent: "stand", calfToeWall: "stand", quad: "stand", standingHam: "stand", standFigureFour: "stand",
  hipFlexor: "kneel", lizard: "kneel", couch: "kneel", seatedHam: "sit", figureFour: "lie",
  hamStrap: "lie", kneeChest: "lie", child: "kneel", legsWall: "lie",
  downDog: "kneel", pigeon: "kneel", sideQuad: "lie",
  legSwing: "stand", lunge: "stand", highKnees: "stand", calfRaise: "stand", catCow: "kneel",
};

export type Muscle = "calves" | "quads" | "hipFlexors" | "hamstrings" | "glutes" | "back";

/** What each move stretches, the main muscle first: a run's focus reads the first one. */
export const MOVE_MUSCLES: Record<MoveId, Muscle[]> = {
  calfWall: ["calves"], calfBent: ["calves"], calfToeWall: ["calves"],
  quad: ["quads", "hipFlexors"], standingHam: ["hamstrings"], standFigureFour: ["glutes"],
  hipFlexor: ["hipFlexors"], lizard: ["hipFlexors", "glutes"], couch: ["quads", "hipFlexors"],
  seatedHam: ["hamstrings"], figureFour: ["glutes"],
  hamStrap: ["hamstrings"], kneeChest: ["glutes"], child: ["back"], legsWall: ["hamstrings"],
  downDog: ["calves", "hamstrings"], pigeon: ["glutes"], sideQuad: ["quads"],
  legSwing: ["hamstrings", "hipFlexors"], lunge: ["hipFlexors", "quads"], highKnees: ["hipFlexors"],
  calfRaise: ["calves"], catCow: ["back"],
};

/** The muscles running works hardest: every cool-down stretches all of them, whichever version. */
export const RUNNING_MUSCLES: Muscle[] = ["calves", "quads", "hipFlexors", "hamstrings", "glutes"];

/** One move in a routine: seconds per side, both sides or one. */
export type RoutineItem = { move: MoveId; sec: number; sides: 1 | 2 };

export type RoutineId = "cooldown" | "recovery" | "warmup" | "restday";

/** A version of a routine: the same muscles, other moves, so it isn't the same every time. */
export type VariantId = "classic" | "standing" | "floor" | "mix" | "hips" | "wall";

export type Routine = {
  id: RoutineId;
  variant: VariantId;
  items: RoutineItem[];
  /** Times `items` is repeated before `tail`. */
  rounds?: number;
  tail?: RoutineItem[];
};

const item = (move: MoveId, sec: number, sides: 1 | 2 = 2): RoutineItem => ({ move, sec, sides });

/** Every version of every routine, the original first. */
export const ROUTINE_VARIANTS: Record<RoutineId, Routine[]> = {
  cooldown: [
    { id: "cooldown", variant: "classic", items: [
      item("calfWall", 30), item("calfBent", 30), item("quad", 30),
      item("hipFlexor", 30), item("hamStrap", 30), item("kneeChest", 30),
    ] },
    { id: "cooldown", variant: "standing", items: [
      item("calfToeWall", 30), item("calfBent", 30), item("quad", 30), item("standingHam", 30), item("standFigureFour", 30),
    ] },
    { id: "cooldown", variant: "floor", items: [
      item("downDog", 45, 1), item("lizard", 30), item("pigeon", 30), item("couch", 30), item("seatedHam", 30),
    ] },
    { id: "cooldown", variant: "mix", items: [
      item("calfToeWall", 30), item("standingHam", 30), item("pigeon", 30), item("hipFlexor", 30), item("sideQuad", 30),
    ] },
  ],
  recovery: [
    { id: "recovery", variant: "classic", items: [
      item("calfWall", 30), item("catCow", 60, 1), item("child", 60, 1),
      item("hipFlexor", 45), item("kneeChest", 45), item("legsWall", 120, 1),
    ] },
    { id: "recovery", variant: "hips", items: [
      item("calfToeWall", 30), item("catCow", 60, 1), item("lizard", 45), item("figureFour", 45), item("legsWall", 120, 1),
    ] },
  ],
  warmup: [
    { id: "warmup", variant: "classic",
      items: [item("legSwing", 30), item("lunge", 40, 1), item("highKnees", 20, 1), item("calfRaise", 30, 1)] },
  ],
  restday: [
    { id: "restday", variant: "classic",
      items: [item("downDog", 30, 1), item("pigeon", 30), item("sideQuad", 30), item("hamStrap", 30)],
      rounds: 2, tail: [item("child", 60, 1)] },
    { id: "restday", variant: "wall",
      items: [item("calfToeWall", 30), item("couch", 30), item("seatedHam", 30), item("figureFour", 30)],
      rounds: 2, tail: [item("child", 60, 1)] },
  ],
};

/** Each routine's original version. */
export const ROUTINES: Record<RoutineId, Routine> = {
  cooldown: ROUTINE_VARIANTS.cooldown[0]!,
  recovery: ROUTINE_VARIANTS.recovery[0]!,
  warmup: ROUTINE_VARIANTS.warmup[0]!,
  restday: ROUTINE_VARIANTS.restday[0]!,
};

export const ROUTINE_ORDER: RoutineId[] = ["cooldown", "recovery", "warmup", "restday"];

/** One version of a routine; an unknown one (an old or hand-edited log) reads as the original. */
export function routineVariant(id: RoutineId, variant?: string | null): Routine {
  const all = ROUTINE_VARIANTS[id];
  return all.find(r => r.variant === variant) ?? all[0]!;
}

/** The version after the last one logged for this routine, so each session differs from the one before. */
export function nextVariant(id: RoutineId, log: readonly { routine: string; variant?: string; at: number }[]): VariantId {
  const all = ROUTINE_VARIANTS[id];
  const last = log.filter(e => e.routine === id).reduce<{ variant?: string; at: number } | null>((a, e) => (!a || e.at >= a.at ? e : a), null);
  if (!last) return all[0]!.variant;
  const i = Math.max(0, all.findIndex(r => r.variant === last.variant));
  return all[(i + 1) % all.length]!.variant;
}

/** Why a cool-down was tuned: the run it follows decides what gets more time. */
export type CooldownFocus = "standard" | "hills" | "hard";

const LONG_HOLD = 45;
const main = (i: RoutineItem) => MOVE_MUSCLES[i.move][0];

/** A cool-down reshaped for the run it follows: calves first after hills, more hips and hamstrings after a hard session. */
export function cooldownFor(focus: CooldownFocus, variant?: string | null): Routine {
  const base = routineVariant("cooldown", variant);
  if (focus === "hills") {
    const calves = base.items.filter(i => main(i) === "calves").map(i => ({ ...i, sec: Math.max(i.sec, LONG_HOLD) }));
    return { ...base, items: [...calves, ...base.items.filter(i => main(i) !== "calves")] };
  }
  if (focus === "hard") {
    return { ...base, items: base.items.map(i => (main(i) === "hipFlexors" || main(i) === "hamstrings" ? { ...i, sec: Math.max(i.sec, LONG_HOLD) } : i)) };
  }
  return base;
}

/** How long a routine item lasts, as the routine and the preview both write it. */
export function itemTime(t: TFunction, item: RoutineItem): string {
  if (item.sides === 2) return t("stretch.sheet.eachSide", { sec: item.sec });
  return item.sec >= 120 ? t("stretch.sheet.wholeMinutes", { min: item.sec / 60 }) : t("stretch.sheet.seconds", { sec: item.sec });
}
