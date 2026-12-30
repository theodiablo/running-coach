// Three-way merge of the app_state blob when another device wrote since this one last read it;
// `base` is the row both sides started from (CLAUDE.md "Persistence").
import { STORAGE_KEYS } from "../constants";
import type { Plan } from "../types";
import { claimedRunIds, releaseRun } from "./sessionMatch";
import { STRETCH_LOG_CAP } from "./stretchSuggest";

export type Blob = Record<string, unknown>;
type Item = { id: string | number } & Record<string, unknown>;

const isPlain = (v: unknown): v is Blob => !!v && typeof v === "object" && !Array.isArray(v);

// Key order is not content: Postgres returns jsonb objects with their keys reordered.
const canon = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (isPlain(v)) return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "undefined";
};
const same = (a: unknown, b: unknown) => a === b || canon(a) === canon(b);

const isIdList = (v: unknown): v is Item[] =>
  Array.isArray(v) && v.every(x => isPlain(x) && (typeof x.id === "string" || typeof x.id === "number"));

// Per item: a side's addition or edit survives, a deletion wins only over an item the other side left untouched.
// `both` settles an item each side changed differently; without it the local one stands.
function mergeByKey<T>(base: T[], local: T[], server: T[], keyOf: (x: T) => string, both?: (b: T, l: T, s: T) => T): T[] {
  const map = (xs: T[]) => new Map(xs.map(x => [keyOf(x), x]));
  const b = map(base), l = map(local), s = map(server);
  const out: T[] = [];
  for (const id of new Set([...l.keys(), ...s.keys()])) {
    const li = l.get(id) as T, si = s.get(id) as T, bi = b.get(id) as T;
    if (!b.has(id)) { out.push(l.has(id) ? li : si); continue; }
    if (!l.has(id)) { if (!same(si, bi)) out.push(si); continue; }
    if (!s.has(id)) { if (!same(li, bi)) out.push(li); continue; }
    out.push(same(li, bi) ? si : same(si, bi) || !both ? li : both(bi, li, si));
  }
  return out;
}
const mergeById = (base: Item[], local: Item[], server: Item[]) => mergeByKey(base, local, server, x => String(x.id));

// A race on the list has no id: its edition names it, or its label and date when hand-entered.
const raceKey = (p: unknown) => (isPlain(p) ? String(p.editionId || `${String(p.label ?? "")}|${String(p.raceDate ?? "")}`) : canon(p));
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// How the race went is one fact: status, time, run and source come from one device, never a mix.
const OUTCOME = ["status", "timeSec", "runId", "source"];
function mergeRace(b: unknown, l: unknown, s: unknown): unknown {
  if (!isPlain(b) || !isPlain(l) || !isPlain(s)) return l;
  const out = mergeObjects(b, l, s, false);
  const from = OUTCOME.some(k => !same(l[k], b[k])) ? l : s;
  for (const k of OUTCOME) { if (k in from) out[k] = from[k]; else delete out[k]; }
  return out;
}

// The races list per race, so a race added on one device and another added (or logged) on the
// other both survive; the seen/thanked sets as sets. The rest of the object merges as usual.
function mergeRaces(base: Blob, local: Blob, server: Blob): Blob {
  const out = mergeObjects(base, local, server, false);
  if (Array.isArray(local.participations) && Array.isArray(server.participations))
    // A race changed on both devices merges field by field: a result logged here, a goal set there.
    out.participations = mergeByKey(asList(base.participations), local.participations, server.participations, raceKey, mergeRace);
  for (const k of ["seenBadges", "ackVerified"])
    if (Array.isArray(local[k]) && Array.isArray(server[k])) out[k] = mergeByKey(asList(base[k]), local[k], server[k], canon);
  return out;
}

const byDateDesc = (xs: Item[]) => [...xs].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));

// Entries carry no id and are only ever appended (then capped): union them in time order.
function mergeStretchLog(local: unknown[], server: unknown[]): unknown[] {
  const seen = new Map<string, unknown>();
  for (const e of [...server, ...local]) seen.set(canon(e), e);
  const at = (e: unknown) => (isPlain(e) && typeof e.at === "number" ? e.at : 0);
  return [...seen.values()].sort((a, b) => at(a) - at(b)).slice(-STRETCH_LOG_CAP);
}

// Local plan, except a session this device left as it was and the other device changed (a run
// linked, a session ticked or moved there). A rebuilt plan has new session ids and stays whole.
function mergePlan(base: Blob, local: Blob, server: Blob): Blob {
  const sessions = (p: Blob) => {
    const m = new Map<string, unknown>();
    for (const w of Array.isArray(p.weeks) ? p.weeks : [])
      for (const s of isPlain(w) && Array.isArray(w.sessions) ? w.sessions : []) if (isPlain(s) && s.id != null) m.set(String(s.id), s);
    return m;
  };
  const b = sessions(base), s = sessions(server);
  if (!Array.isArray(local.weeks)) return local;
  return {
    ...local,
    weeks: local.weeks.map(w => !isPlain(w) || !Array.isArray(w.sessions) ? w : {
      ...w,
      sessions: w.sessions.map(ls => {
        if (!isPlain(ls) || ls.id == null) return ls;
        const id = String(ls.id), bs = b.get(id), ss = s.get(id);
        return bs !== undefined && ss !== undefined && same(ls, bs) ? ss : ls;
      }),
    }),
  };
}

function mergeValue(key: string, base: unknown, local: unknown, server: unknown, top: boolean): unknown {
  if (same(local, base)) return server;
  if (same(server, base)) return local;
  if (isIdList(local) && isIdList(server)) {
    const merged = mergeById(isIdList(base) ? base : [], local, server);
    return top && key === STORAGE_KEYS.RUNS ? byDateDesc(merged) : merged;
  }
  if (top && key === STORAGE_KEYS.STRETCH_LOG && Array.isArray(local) && Array.isArray(server)) return mergeStretchLog(local, server);
  if (top && key === STORAGE_KEYS.PLAN && isPlain(local) && isPlain(server)) return mergePlan(isPlain(base) ? base : {}, local, server);
  if (top && key === STORAGE_KEYS.RACES && isPlain(local) && isPlain(server)) return mergeRaces(isPlain(base) ? base : {}, local, server);
  if (isPlain(local) && isPlain(server)) return mergeObjects(isPlain(base) ? base : {}, local, server, false);
  return local; // both edited one value: this device's newer edit wins, as before
}

function mergeObjects(base: Blob, local: Blob, server: Blob, top: boolean): Blob {
  const out: Blob = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(server)])) {
    const v = mergeValue(k, base[k], local[k], server[k], top);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function mergeBlobs(base: Blob, local: Blob, server: Blob): Blob {
  const out = mergeObjects(base, local, server, true);
  // A session keeps its runId only while the run survives the merge (sessionMatch: "a runId never outlives its run").
  const plan = out[STORAGE_KEYS.PLAN] as Plan | null | undefined;
  if (plan && isIdList(out[STORAGE_KEYS.RUNS] ?? [])) {
    const ids = new Set(((out[STORAGE_KEYS.RUNS] ?? []) as Item[]).map(r => String(r.id)));
    let next: Plan | null = plan;
    for (const id of claimedRunIds(plan)) if (!ids.has(id)) next = releaseRun(next, id);
    out[STORAGE_KEYS.PLAN] = next;
  }
  return out;
}
