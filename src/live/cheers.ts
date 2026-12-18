// Cheers from the public watch page: taps gather in memory and leave in one POST. Nothing here touches device storage
// or the auth session (the page is a leaf, docs/live-sharing.md), and it never learns a total. docs/cheers.md.

import { useEffect, useState, useSyncExternalStore } from "react";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../config";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as sharedCheer from "../../supabase/functions/_shared/liveCheer.mjs";

type CheerExports = { CHEERS_PER_REQUEST: number; CHEERS_PER_LOAD: number };
export const { CHEERS_PER_REQUEST, CHEERS_PER_LOAD } = sharedCheer as CheerExports;

// Quiet time after the last tap before the batch leaves.
export const CHEER_BATCH_MS = 1200;

export type SendResult = "ok" | "error";

// True only for the function's 202: a 429, any failure or an unreachable server never reads as a cheer that went out.
export async function sendCheer(token: string, n: number): Promise<SendResult> {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/live-cheer`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ t: token, n }),
    });
    return res.status === 202 ? "ok" : "error";
  } catch {
    return "error";
  }
}

export type CheerState = {
  // Cheers the server accepted this page load, and taps still waiting to leave.
  sent: number;
  pending: number;
  failed: boolean;
  // Counts every tap, so the icon's pop can re-fire.
  taps: number;
  atLimit: boolean;
};

type Slot = { sent: number; pending: number; failed: boolean; taps: number; inFlight: boolean; timer: ReturnType<typeof setTimeout> | null };

// One batcher per page load, keyed by token so the follow list keeps a runner's count while another is in focus.
export function createCheers(send: (token: string, n: number) => Promise<SendResult> = sendCheer) {
  const slots = new Map<string, Slot>();
  const listeners = new Set<() => void>();
  let version = 0;
  let alive = true;
  const changed = () => { version += 1; for (const l of listeners) l(); };
  const slot = (token: string): Slot => {
    let s = slots.get(token);
    if (!s) { s = { sent: 0, pending: 0, failed: false, taps: 0, inFlight: false, timer: null }; slots.set(token, s); }
    return s;
  };

  async function flush(token: string): Promise<void> {
    const s = slot(token);
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (s.inFlight || s.pending === 0 || !alive) return;
    const n = Math.min(s.pending, CHEERS_PER_REQUEST);
    s.inFlight = true;
    const res = await send(token, n);
    s.inFlight = false;
    if (res === "ok") { s.sent += n; s.pending -= n; s.failed = false; } else s.failed = true;
    if (!alive) return;
    changed();
    // More taps arrived while it was out: they leave next, unless the link just failed (the next tap retries).
    if (res === "ok" && s.pending > 0) void flush(token);
  }

  return {
    tap(token: string) {
      if (!alive) return;
      const s = slot(token);
      if (s.sent + s.pending < CHEERS_PER_LOAD) { s.pending += 1; s.taps += 1; }
      // A tap after a failure is the retry; five waiting taps leave without the quiet time.
      if (s.failed || s.pending >= CHEERS_PER_REQUEST) void flush(token);
      else if (s.pending > 0) {
        if (s.timer) clearTimeout(s.timer);
        s.timer = setTimeout(() => { void flush(token); }, CHEER_BATCH_MS);
      }
      changed();
    },
    stateFor(token: string): CheerState {
      const s = slots.get(token);
      return { sent: s?.sent ?? 0, pending: s?.pending ?? 0, failed: s?.failed ?? false, taps: s?.taps ?? 0, atLimit: (s?.sent ?? 0) >= CHEERS_PER_LOAD };
    },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    version: () => version,
    revive() { alive = true; },
    dispose() { alive = false; for (const s of slots.values()) if (s.timer) clearTimeout(s.timer); },
  };
}

export type Cheers = ReturnType<typeof createCheers>;

export function useCheers(): Cheers {
  const [store] = useState(() => createCheers());
  useSyncExternalStore(store.subscribe, store.version);
  useEffect(() => { store.revive(); return () => store.dispose(); }, [store]);
  return store;
}
