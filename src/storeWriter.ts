// The hub's licence to write the store: a write is refused once the hub that holds it is
// unmounted, the store is no longer the loaded one it was opened on, or the write would
// empty a collection the hub knows to hold several items. CLAUDE.md "Persistence".
import { useEffect, useState } from "react";
import { db, isStoreLoaded, storeGeneration } from "./db";
import { STORAGE_KEYS } from "./constants";
import { captureError, getCrashConsent } from "./telemetry";

export type Refusal = "closed" | "unloaded" | "stale" | "collapse";
export type StoreWriter = {
  get<T = unknown>(k: string): Promise<T | null>;
  /** False when refused. `shrink` is the runner's own wholesale replacement (a backup restore). */
  set(k: string, v: unknown, opts?: { shrink?: boolean }): boolean;
  live(): boolean;
};

const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
const field = (v: unknown, k: string): unknown => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined);
// How many items a key holds, for the keys that are collections.
const SIZE: Record<string, (v: unknown) => number> = {
  [STORAGE_KEYS.RUNS]: len,
  [STORAGE_KEYS.STRETCH_LOG]: len,
  [STORAGE_KEYS.RACES]: v => len(field(v, "participations")),
  [STORAGE_KEYS.PLAN]: v => len(field(v, "weeks")),
};
// Items go one at a time (a deleted run, a removed race): several to none in one write is a bug, not
// a runner. Measured against what this hub read, so it is a second net: a hub that booted on an
// emptied cache is stopped by the checks in refusal(). Settings: an onboarded account never goes back.
export function collapses(k: string, prev: unknown, next: unknown): boolean {
  if (k === STORAGE_KEYS.SETTINGS) return field(prev, "onboarded") === true && field(next, "onboarded") !== true;
  const size = SIZE[k];
  return !!size && size(prev) >= 2 && size(next) === 0;
}

function report(reason: Refusal, key: string) {
  const err = new Error(`store write refused (${reason}): ${key}`);
  console.error(err.message);
  // A late callback in an unmounted hub is ordinary; the other refusals mean something is wrong.
  if (reason !== "closed" && getCrashConsent()) captureError(err, { reason, key });
}

export function openStoreWriter(): StoreWriter & { open(): void; close(): void } {
  // A writer opened before its store loaded stays dead: its hub booted on nothing.
  const born = isStoreLoaded() ? storeGeneration() : null;
  let closed = false;
  // What this hub last read or wrote under each key: the baseline a collapse is measured against.
  const known = new Map<string, unknown>();
  const refusal = (): Refusal | null =>
    closed ? "closed" : born === null || !isStoreLoaded() ? "unloaded" : storeGeneration() !== born ? "stale" : null;
  return {
    open() { closed = false; },
    close() { closed = true; },
    live: () => refusal() === null,
    async get<T = unknown>(k: string) {
      const v = await db.get<T>(k);
      known.set(k, v);
      return v;
    },
    set(k, v, opts) {
      const why = refusal() ?? (!opts?.shrink && collapses(k, known.get(k), v) ? "collapse" : null);
      if (why) { report(why, k); return false; }
      known.set(k, v);
      // oxlint-disable-next-line seams/store-writes-through-writer -- the writer is the seam
      db.set(k, v);
      return true;
    },
  };
}

/** One writer per mounted hub, closed for good when it unmounts. */
export function useStoreWriter(): StoreWriter {
  const [writer] = useState(openStoreWriter);
  // Reopened on mount: StrictMode runs the cleanup once before the hub is really up.
  useEffect(() => { writer.open(); return () => writer.close(); }, [writer]);
  return writer;
}
