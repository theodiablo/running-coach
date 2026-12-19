// Live run sharing, the watcher half: follows the user's own `live_runs` row. Mounted ONCE
// (RunningCoach). A private Broadcast channel is held only while visible AND the account has
// broadcast before or a run is live now; otherwise one read on activation and on each return.
// docs/live-sharing.md.

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "../supabase";
import { RESUME_MAX_AGE_MS } from "../constants";
import type { LiveRunRow } from "../live/publisher";

// Matches the publisher's cadence: reading faster than the phone writes can only
// return what we already have.
const POLL_MS = 30000;
// With nothing live there is nothing to follow, only a start to notice — so keep
// checking (a run can begin at any time and Realtime is what would have told us),
// just rarely enough that a broken websocket isn't expensive.
const IDLE_POLL_MS = 120000;

// Past this, a row is treated as leftover rather than live — an app killed
// mid-run leaves one behind, and only the recording device can sweep it.
// Mirrors the tracker's own resume window.
const MAX_AGE_MS = RESUME_MAX_AGE_MS;

export type LiveRun = {
  row: LiveRunRow | null;
  // Whether a row is present, not ended, and fresh enough to be worth showing.
  active: boolean;
  refresh: () => Promise<void>;
};

// The owner's private Broadcast topic; the live_runs trigger pings it on every write.
export const liveRunTopic = (uid: string) => `live_runs:${uid}`;

// Never lets a stalled token read hold the subscription (and every one queued behind it).
const AUTH_BUDGET_MS = 5000;
const settled = (p: Promise<unknown>, ms: number) => new Promise<void>(resolve => {
  const t = setTimeout(resolve, ms);
  const done = () => { clearTimeout(t); resolve(); };
  p.then(done, done);
});

// The previous channel's leave, which the next subscription waits for (module-wide: mounted once).
let leaving: Promise<unknown> = Promise.resolve();

export function useLiveRun(uid: string | null | undefined, sharesLive = true): LiveRun {
  const [fetched, setFetched] = useState<LiveRunRow | null>(null);
  // Derived, not cleared in an effect: a sign-out must hide the row on the very
  // next render, without a cascading setState.
  const row = uid ? fetched : null;
  // Realtime is the happy path; polling only fills in when the channel can't be
  // established (blocked websocket, project without Realtime).
  const [realtimeOk, setRealtimeOk] = useState(true);
  const aliveRef = useRef(true);
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");

  // Pings overlap: only the newest read may land, or a slow one resurrects a deleted row.
  const readSeq = useRef(0);
  const fetchRow = useCallback(async () => {
    if (!uid) return;
    const seq = ++readSeq.current;
    try {
      const { data, error } = await supabase
        .from("live_runs")
        .select("user_id, status, started_at, updated_at, points, stats")
        .eq("user_id", uid)
        .maybeSingle();
      if (error || !aliveRef.current || seq !== readSeq.current) return;
      setFetched((data as LiveRunRow) || null);
    } catch {
      /* offline — the next refresh picks it up */
    }
  }, [uid]);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  // Once this session has seen the account live it keeps following, so a later broadcast still
  // arrives before the synced flag does. Latched during render (the uid it was seen for).
  const [sawLiveFor, setSawLiveFor] = useState<string | null>(null);
  if (row && uid && sawLiveFor !== uid) setSawLiveFor(uid);

  // Every open session holds a Realtime connection, and the plan caps them: none while hidden,
  // none for an account that has never gone on air unless a read found its run live.
  const subscribe = !!uid && visible && (sharesLive || sawLiveFor === uid || !!row);

  // The activation read, which a session holding no channel otherwise never makes.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetchRow sets state only after an awaited network read
    if (uid) void fetchRow();
  }, [uid, fetchRow]);

  // Broadcast subscription plus its snapshot read. The read runs from the subscribe callback
  // so a change between snapshot and subscription can't slip through; it also runs on a
  // FAILED status so a blocked websocket (or a project without the topic policy yet) still
  // gets its initial read before the fallback poll takes over.
  useEffect(() => {
    if (!subscribe || !uid) return;
    // A channel torn down on purpose reports CLOSED; that must not read as Realtime failing.
    let disposed = false;
    let channel: RealtimeChannel | null = null;
    let failed = false;
    const topic = liveRunTopic(uid);
    // The topic is fixed (the database sends to it), so wait out the previous leave:
    // channel() would otherwise hand back the same-topic channel still mid-leave.
    const start = leaving.then(async () => {
      if (disposed) return;
      const stale = supabase.getChannels().find(c => c.topic === `realtime:${topic}`);
      if (stale) await supabase.removeChannel(stale);
      // Private channels authorise with the session's JWT.
      await settled(supabase.realtime.setAuth(), AUTH_BUDGET_MS);
      if (disposed) return;
      channel = supabase
        .channel(topic, { config: { private: true } })
        // The ping carries nothing: the row is read back through live_runs' own RLS.
        .on("broadcast", { event: "changed" }, () => {
          if (aliveRef.current && !disposed) void fetchRow();
        })
        .subscribe(status => {
          if (!aliveRef.current || disposed) return;
          if (status === "SUBSCRIBED") {
            failed = false;
            setRealtimeOk(true);
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            setRealtimeOk(false);
            // The client keeps rejoining; read once per outage, then the poll owns the cadence.
            if (failed) return;
            failed = true;
          } else return; // still connecting — nothing settled yet
          void fetchRow();
        });
    }).catch(() => {
      // A subscription that never started sends no status: hand over to the poll.
      if (!aliveRef.current || disposed) return;
      setRealtimeOk(false);
      void fetchRow();
    });
    return () => {
      disposed = true;
      leaving = start
        .then(() => (channel ? supabase.removeChannel(channel) : undefined))
        .catch(() => undefined);
    };
  }, [subscribe, uid, fetchRow]);

  const active = isActive(row);

  // Cheap catch-up when the user comes back to the app: one read, no timer. The
  // visibility is also held in state, because it gates the channel and the poll.
  useEffect(() => {
    if (!uid) return;
    const onVis = () => {
      const now = document.visibilityState === "visible";
      setVisible(now);
      if (now) void fetchRow();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [uid, fetchRow]);

  // Fallback polling for when Realtime can't be established. NOT gated on `active`:
  // with Realtime down, `active` only becomes true through this poll. Cadence instead:
  // 30s while a run is live, slow otherwise, paused while the tab is hidden.
  useEffect(() => {
    if (!subscribe || realtimeOk) return;
    const id = setInterval(() => { void fetchRow(); }, active ? POLL_MS : IDLE_POLL_MS);
    return () => clearInterval(id);
  }, [subscribe, realtimeOk, active, fetchRow]);

  return { row, active, refresh: fetchRow };
}

// Exported for tests: a row is worth surfacing while it isn't ended and hasn't
// gone stale. "Stale" is generous on purpose — a runner standing still emits no
// GPS fixes and so publishes nothing, and that must never read as "not running".
export function isActive(row: LiveRunRow | null, now: number = Date.now()): boolean {
  if (!row || row.status === "ended") return false;
  const t = Date.parse(row.updated_at);
  return Number.isFinite(t) && now - t < MAX_AGE_MS;
}
