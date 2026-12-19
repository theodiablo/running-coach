// Three-way merge of the app_state blob when another device wrote since this one last read it;
// `base` is the row both sides started from (CLAUDE.md "Persistence").
import { STORAGE_KEYS } from "../constants";

export type Blob = Record<string, unknown>;
type Item = { id: string | number } & Record<string, unknown>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

const isIdList = (v: unknown): v is Item[] =>
  Array.isArray(v) && v.every(x => !!x && typeof x === "object" && (typeof (x as Item).id === "string" || typeof (x as Item).id === "number"));

// Per item: a side's addition or edit survives, a deletion wins only over an item the other side left untouched.
function mergeById(base: Item[], local: Item[], server: Item[]): Item[] {
  const map = (xs: Item[]) => new Map(xs.map(x => [String(x.id), x]));
  const b = map(base), l = map(local), s = map(server);
  const out: Item[] = [];
  for (const id of new Set([...l.keys(), ...s.keys()])) {
    const li = l.get(id), si = s.get(id), bi = b.get(id);
    if (!bi) { out.push((li ?? si)!); continue; }
    if (!li) { if (si && !same(si, bi)) out.push(si); continue; }
    if (!si) { if (!same(li, bi)) out.push(li); continue; }
    out.push(same(li, bi) ? si : li);
  }
  return out;
}

const byDateDesc = (xs: Item[]) => [...xs].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));

export function mergeBlobs(base: Blob, local: Blob, server: Blob): Blob {
  const out: Blob = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(server)])) {
    const localChanged = !same(local[k], base[k]);
    const serverChanged = !same(server[k], base[k]);
    let v: unknown;
    if (!localChanged) v = server[k];
    else if (!serverChanged) v = local[k];
    else if (isIdList(local[k]) && isIdList(server[k])) {
      const merged = mergeById(isIdList(base[k]) ? base[k] : [], local[k], server[k]);
      v = k === STORAGE_KEYS.RUNS ? byDateDesc(merged) : merged;
    } else v = local[k]; // both edited one value: this device's newer edit wins, as before
    if (v !== undefined) out[k] = v;
  }
  return out;
}
