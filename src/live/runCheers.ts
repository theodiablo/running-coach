// The runner's own read of the cheers their broadcast collected. Kept apart from cheers.ts, which the public
// watch page imports and which must never reach the auth client. docs/cheers.md.
import { isStoreLoaded, isStoreReconciled } from "../db";
import { supabase } from "../supabase";
import type { Run } from "../types";
import { shownCheers } from "./cheerCount";

export const CHEER_READ_TIMEOUT_MS = 3000;

// The total for the broadcast started at `startedAtIso`, or null when nothing answered (offline, slow, no row).
// A failed read is not a zero: callers keep whatever they last had.
export async function fetchRunCheers(startedAtIso: string): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(res => { timer = setTimeout(() => res(null), CHEER_READ_TIMEOUT_MS); });
  const read = (async () => {
    try {
      const { data, error } = await supabase.from("live_broadcasts").select("cheers").eq("started_at", startedAtIso).maybeSingle();
      if (error || !data) return null;
      const n = (data as { cheers?: unknown }).cheers;
      return typeof n === "number" && Number.isFinite(n) ? shownCheers(n) : null;
    } catch {
      return null;
    }
  })();
  try { return await Promise.race([read, timeout]); } finally { clearTimeout(timer); }
}

// Cheers keep arriving for 24 h after the start; a little slack covers the clock and the save delay.
const CHEERS_OPEN_MS = 25 * 3600 * 1000;
// Whether opening this run should ask the ledger again (docs/cheers.md): a published run, a loaded and
// reconciled store (a read before that could write an unreconciled blob back), online, and either still
// counting or never counted.
export function shouldReadCheers(run: Pick<Run, "liveStartedAt" | "cheers">, now = Date.now()): boolean {
  if (!run.liveStartedAt || !isStoreLoaded() || !isStoreReconciled()) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const started = Date.parse(run.liveStartedAt);
  if (Number.isNaN(started)) return false;
  return run.cheers == null || now - started < CHEERS_OPEN_MS;
}
