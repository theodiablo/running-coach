import { useEffect } from "react";
import { STORAGE_KEYS } from "../constants";
import { db, isStoreLoaded, isStoreReconciled, subscribeStoreReconciled } from "../db";
import type { Run } from "../types";
import { sweepOrphanedCards } from "./shareLinkPublish";

export const SWEEP_OK_MS = 30 * 60_000;
export const SWEEP_RETRY_MS = 5 * 60_000;

// Card pages whose run is gone (a failed removal, another device) are removed once the log is trustworthy. The run ids
// come from the store cache, which is authoritative after the reconcile (hub state can lag it); a failure waits a
// while, so a persistent one is not retried on every foreground.
export function useCardSweep(uid: string | null | undefined, loading: boolean) {
  useEffect(() => {
    // The hub's own load is not finished: nothing says which runs exist yet.
    if (!uid || loading) return;
    let running = false;
    let nextAt = 0;
    const sweep = () => {
      if (running || Date.now() < nextAt || !isStoreLoaded() || !isStoreReconciled()) return;
      running = true;
      void (async () => {
        let clean = false;
        try {
          const stored = await db.get<Run[]>(STORAGE_KEYS.RUNS);
          // Not in the cache is unknown, never "no runs".
          if (Array.isArray(stored)) {
            const ids = new Set(stored.map(r => r.id).filter((id): id is string => !!id));
            clean = await sweepOrphanedCards(ids);
          }
        } catch { /* retried after the back-off */ }
        nextAt = Date.now() + (clean ? SWEEP_OK_MS : SWEEP_RETRY_MS);
        running = false;
      })();
    };
    const onVisible = () => { if (document.visibilityState === "visible") sweep(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", sweep);
    const unsub = subscribeStoreReconciled(sweep);
    sweep();
    return () => { unsub(); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("online", sweep); };
  }, [uid, loading]);
}
