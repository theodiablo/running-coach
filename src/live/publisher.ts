// Live run sharing, the recorder half: publishes the whole simplified trace to the caller's
// single `live_runs` row while recording; deleted on save or discard. NOTHING is timer-driven
// (backgrounded timers crawl): every publish rides an accepted GPS fix and the WATCHER owns
// staleness. NOTHING may break recording: calls are fire-and-forget. docs/live-sharing.md.

import { supabase } from "../supabase";
import { currentUserId } from "../db";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config";
import { LIVE_PUBLISHED_KEY, LIVE_RUN_KEY, RESUME_MAX_AGE_MS } from "../constants";
import { mintPublishToken, readPublishToken, storePublishToken } from "./publishToken";
import type { TrackPointOrGap } from "../utils/geo";

// Matches the watcher's poll cadence. Polling faster than the phone writes only
// buys reads that cannot contain anything new; publishing faster than this
// costs battery and rows for a position that has barely moved.
export const LIVE_PUBLISH_INTERVAL_MS = 30000;

// Each write re-sends the whole trace, so on a link that keeps failing (a crowded race start)
// the cadence stretches to 60s, then 120s, and snaps back on the first write that lands.
// The native uploader mirrors this (LivePublishPlugin.kt).
export const publishIntervalMs = (failures: number) =>
  LIVE_PUBLISH_INTERVAL_MS * 2 ** Math.min(Math.max(failures - 1, 0), 2);

export type LiveRunStatus = "live" | "paused" | "ended";
// `elevation` is the RECORDER's cumulative gain, published rather than left to
// the watcher: the trace on the wire is Douglas-Peucker simplified on horizontal
// geometry, which collapses a climb taken in a straight line into its endpoints
// and loses the ascent with it (a 231m run read as 181m out here).
export type LiveRunStats = { km: number; durationSec: number; elevation: number; avgPace: number; curPace: number };
export type LiveRunRow = {
  user_id: string;
  status: LiveRunStatus;
  started_at: string;
  updated_at: string;
  points: TrackPointOrGap[];
  stats: Partial<LiveRunStats>;
  share_public?: boolean;
  accepts_cheers?: boolean;
};

type PublishArgs = {
  status: LiveRunStatus;
  points: TrackPointOrGap[];
  stats: LiveRunStats;
  startedAt?: number | null;
  // Whether this run is readable at the runner's standing share link. Carried
  // on every write so hiding or unhiding a run mid-run takes effect on the next
  // publish rather than the next run. False is the closed direction: a row this
  // client opens without it reaches the runner's own sessions only.
  sharePublic?: boolean;
  // The WRITE capability for the native screen-off uploader (v3). Carried on
  // every write like the share token; null only for a run started before the
  // token existed. Scopes the continuing UPDATE to the row THIS device opened.
  publishToken?: string | null;
  // Called when `share_public` can't be written at all (the migration hasn't
  // landed yet). Nothing will reach the public link for the rest of this run,
  // so the UI must stop offering one.
  onSharePublicUnavailable?: () => void;
  // Called when the publish token had to be re-minted (a 23505 on ITS index —
  // astronomically unlikely, but a distinct index means a distinct branch).
  // The caller must re-seed the native uploader with the replacement.
  onPublishTokenChanged?: (token: string) => void;
};

// Per-run publishing state. Module-level rather than a hook: the decision has to
// survive every re-render of the tracker, and there is only ever one run.
let lastPublishAt = 0;
let lastStatus: LiveRunStatus | null = null;
let lastSharePublic: boolean | null = null;
let inFlight = false;
let inFlightWrite: Promise<void> | null = null; // so teardown can wait it out
let rowCreated = false; // this run's row exists — later writes are plain UPDATEs
let blocked = false; // a policy rejection — stop hammering the API for this run
let failures = 0; // consecutive writes that didn't land

// Whether this call should hit the network (pure, so the cadence is testable). A status
// transition (pause/resume/stop) and a change to the public flag always go through: a stationary
// runner emits no fixes to carry them later, and HIDING a run must take effect now.
export function shouldPublish(
  { now, lastAt, status, prevStatus, busy, sharePublic = false, prevSharePublic = false, failures = 0 }:
  { now: number; lastAt: number; status: LiveRunStatus; prevStatus: LiveRunStatus | null; busy: boolean;
    sharePublic?: boolean; prevSharePublic?: boolean | null; failures?: number },
): boolean {
  if (busy) return false;
  if (status !== prevStatus) return true;
  if (sharePublic !== prevSharePublic) return true;
  return now - lastAt >= publishIntervalMs(failures);
}

// Would a publish right now actually go out? Lets the caller skip the work of
// simplifying a long trace on the ~1/s renders that will be throttled anyway.
export function canPublishNow(status: LiveRunStatus, sharePublic = false): boolean {
  if (blocked) return false;
  return shouldPublish({ now: Date.now(), lastAt: lastPublishAt, status, prevStatus: lastStatus,
    busy: inFlight, sharePublic, prevSharePublic: lastSharePublic, failures });
}

// PostgREST surfaces an RLS refusal as 42501 (and PostgREST's own 401/403
// shapes). Live sharing has no premium gate, so a real user can only reach this
// by tampering — but retrying every 30s for the rest of the run over a refusal
// that will never clear is still pointless traffic.
const isPolicyError = (code?: string | null) => code === "42501" || code === "401" || code === "403";

export function publishLiveRun(args: PublishArgs): Promise<void> {
  if (blocked) return Promise.resolve();
  const user_id = currentUserId();
  if (!user_id) return Promise.resolve();
  const sharePublic = args.sharePublic ?? false;
  if (!shouldPublish({ now: Date.now(), lastAt: lastPublishAt, status: args.status, prevStatus: lastStatus,
    busy: inFlight, sharePublic, prevSharePublic: lastSharePublic, failures })) {
    return Promise.resolve();
  }
  // A transition that fails restarts the curve at 30s: the watcher must not sit 120s on a stale status.
  const carriesChange = lastStatus !== null && (args.status !== lastStatus || sharePublic !== lastSharePublic);

  inFlight = true;
  // Claim the slot up front: an upload that takes longer than the interval must
  // not let the next fix queue a second one the moment it lands.
  lastPublishAt = Date.now();
  lastStatus = args.status;
  lastSharePublic = sharePublic;
  const write: Promise<void> = writeRow(user_id, args).then((landed) => {
    failures = landed ? 0 : carriesChange ? 1 : failures + 1;
  }).finally(() => {
    inFlight = false;
    if (inFlightWrite === write) inFlightWrite = null;
  });
  inFlightWrite = write;
  return write;
}

// INSERT to open a broadcast, UPDATE to continue one, deliberately NOT an upsert: the update
// is scoped to OUR row via `publish_token`, which ON CONFLICT can't express (an upsert could
// stamp our tokens over another device's run). Any new column may be missing (migration
// applied by hand): on PGRST204 latch and degrade rather than going off the air.
let publishTokenColumnMissing = false;
let sharePublicColumnMissing = false;
let acceptsCheersColumnMissing = false;

type OptionalColumn = "accepts_cheers" | "share_public" | "publish_token";

type WriteError = { code?: string | null; message?: string } | null;

// Resolves whether the write reached the server (a refusal counts: it is not the link failing).
async function writeRow(user_id: string, args: PublishArgs): Promise<boolean> {
  const { status, points, stats, startedAt, onPublishTokenChanged, onSharePublicUnavailable } = args;
  const row = { status, points, stats };
  let share_public = sharePublicColumnMissing ? null : (args.sharePublic ?? false);
  let publish_token = publishTokenColumnMissing ? null : (args.publishToken ?? null);
  // Two distinct 23505s. The legacy share_token index can be hit by an OLDER bundle on another
  // device, so a conflict naming it is not our leftover row and must never make us delete one.
  // A publish-token collision is bad luck: re-mint, retry, and tell the caller to re-seed the
  // native uploader.
  const conflictIndex = (err: WriteError) =>
    err?.code === "23505"
      ? String(err.message || "").includes("live_runs_share_token_key") ? "share"
        : String(err.message || "").includes("live_runs_publish_token_key") ? "publish"
          : "row"
      : null;
  // PGRST204 names the column it couldn't find, which is the only thing that tells the pending
  // migrations apart. Latching share_public also has to reach the UI: a link offered over writes
  // that can't carry the flag would promise something nothing is publishing.
  // Only the insert sends accepts_cheers: an unnamed refusal on an update can't be about it.
  const missingColumn = (err: WriteError, onInsert: boolean): OptionalColumn | null => {
    if (err?.code !== "PGRST204") return null;
    const msg = String(err.message || "");
    if (msg.includes("accepts_cheers")) return "accepts_cheers";
    if (msg.includes("share_public")) return "share_public";
    if (msg.includes("publish_token")) return "publish_token";
    // Unnamed: drop the newest column first, since a deploy is most likely ahead of that one.
    if (onInsert && !acceptsCheersColumnMissing) return "accepts_cheers";
    if (!sharePublicColumnMissing) return "share_public";
    return publishTokenColumnMissing ? null : "publish_token";
  };
  // `onSharePublicUnavailable` fires only for share_public itself: a missing cheers column never switches sharing off.
  const dropColumn = (which: OptionalColumn) => {
    if (which === "accepts_cheers") {
      acceptsCheersColumnMissing = true;
    } else if (which === "share_public") {
      sharePublicColumnMissing = true;
      share_public = null;
      onSharePublicUnavailable?.();
    } else {
      publishTokenColumnMissing = true;
      publish_token = null;
    }
  };
  const remintPublishToken = () => {
    publish_token = mintPublishToken();
    storePublishToken(publish_token);
    onPublishTokenChanged?.(publish_token);
  };
  const extras = () => ({
    ...(share_public === null ? {} : { share_public }),
    ...(publish_token === null ? {} : { publish_token }),
  });
  // A fresh broadcast says it will show cheers afterwards; continuing writes never touch it.
  const insertExtras = () => ({ ...extras(), ...(acceptsCheersColumnMissing ? {} : { accepts_cheers: true }) });
  try {
    if (rowCreated) {
      // Scoped to OUR tokened row: if another device's broadcast replaced it,
      // this must match nothing (and re-open via insert) rather than silently
      // stamping our tokens over their live run.
      const update = () => {
        let q = supabase.from("live_runs").update({ ...row, ...extras() }).eq("user_id", user_id);
        if (publish_token) q = q.eq("publish_token", publish_token);
        return q.select("user_id");
      };
      let { data, error } = await update();
      for (let retry = 0; retry < 3; retry++) {
        const missing = missingColumn(error, false);
        if (!missing) break;
        dropColumn(missing);
        ({ data, error } = await update());
      }
      if (error) {
        if (isPolicyError(error.code)) blocked = true;
        return false; // retried on the next fix, never before the interval
      }
      // Nothing matched: the row was swept from under us (another session ended
      // the run). Re-open it on the next fix rather than publishing into a void.
      if (!data?.length) rowCreated = false;
      return true;
    }
    // A fresh broadcast stamps its own start instant, so a row left by a killed
    // app gets its clock reset rather than inherited.
    const started_at = new Date(startedAt || Date.now()).toISOString();
    const insert = () =>
      supabase.from("live_runs").insert({ user_id, ...row, started_at, ...insertExtras() });
    let { error } = await insert();
    for (let retry = 0; retry < 3; retry++) {
      const missing = missingColumn(error, true);
      if (!missing) break;
      dropColumn(missing);
      ({ error } = await insert());
    }
    // Our OWN leftover row from a killed app is in the way — this run replaces
    // it wholesale. Checked against the index name so another device's token
    // conflict isn't "fixed" by deleting a perfectly good row of ours.
    if (conflictIndex(error) === "row") {
      await supabase.from("live_runs").delete().eq("user_id", user_id);
      ({ error } = await insert());
    }
    if (conflictIndex(error) === "publish") {
      remintPublishToken();
      ({ error } = await insert());
    }
    if (error) {
      if (isPolicyError(error.code)) blocked = true;
      return false;
    }
    rowCreated = true;
    markPublished(started_at);
    return true;
  } catch {
    return false; // offline — the next accepted fix republishes the full trace
  }
}

// Take the run off the air. Best-effort by design: this is called from save and
// discard, neither of which may fail because of it. If the delete doesn't land,
// the watcher falls back to its staleness display and the marker keeps the boot
// sweep on the hook for it.
export async function endLiveRun(): Promise<void> {
  const user_id = currentUserId();
  // Let a write already on the wire land FIRST. A delete that overtakes it is
  // undone the moment it completes — putting the whole trace back on the air
  // after the run was saved or discarded, which is the one thing the privacy
  // page promises can't happen. (writeRow never rejects; this can't throw.)
  await inFlightWrite;
  resetLivePublisher();
  // The publish token dies with the broadcast, whether or not the delete below
  // lands: a write capability that outlived its run would be re-used by the
  // NEXT one. The STANDING share link is deliberately untouched — it belongs to
  // the account, not to this run.
  const publishToken = readPublishToken();
  storePublishToken(null);
  if (!user_id) {
    // Signed out at save (an expired session must still be able to take the
    // run off the air): teardown by capability through the edge function.
    if (publishToken) {
      try {
        await fetch(`${SUPABASE_URL}/functions/v1/live-publish`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          },
          body: JSON.stringify({ token: publishToken, end: true }),
        }).then((res) => { if (res.ok) clearPublishedMarker(); });
      } catch { /* best effort — the boot sweep stays on the hook */ }
    }
    return;
  }
  try {
    // Scoped to the row this run's token opened, so finishing on device A can
    // never take down a broadcast device B has since started (their insert
    // replaced ours and stamped THEIR token). No token known (a pre-token run,
    // or storage lost): fall back to the old own-row delete.
    let q = supabase.from("live_runs").delete().eq("user_id", user_id);
    if (publishToken && !publishTokenColumnMissing) q = q.eq("publish_token", publishToken);
    const { error } = await q;
    if (!error) clearPublishedMarker();
  } catch {
    /* best effort */
  }
}

// Take down a broadcast THIS DEVICE left on the air, and only that one. The row is per-account,
// so an unscoped delete would let a watching session delete the run it came to follow: only a
// device holding the marker sweeps, and only when the row still carries the `started_at`
// it published.
export async function sweepOwnLiveRun(): Promise<void> {
  const mine = readPublishedMarker();
  // A sweep also spends the publish token, up front and unconditionally: a token left here was
  // minted for a run that never started and the NEXT run must not inherit it. The standing
  // share link is account state and is never touched here.
  storePublishToken(null);
  if (!mine) return;
  const user_id = currentUserId();
  if (!user_id) return;
  try {
    const { data, error } = await supabase.from("live_runs")
      .select("started_at").eq("user_id", user_id).maybeSingle();
    if (error) return; // offline — retried next boot, marker intact
    // Already gone, or replaced by a newer broadcast from another device. Either
    // way this device's row is off the air and the marker has done its job.
    if (!data || Date.parse(data.started_at) !== Date.parse(mine)) { clearPublishedMarker(); return; }
    const { error: delError } = await supabase.from("live_runs").delete().eq("user_id", user_id);
    if (!delError) clearPublishedMarker();
  } catch {
    /* best effort — retried next boot */
  }
}

// Boot sweep for a row left behind by an app that was killed mid-run. Called
// once on boot, alongside flushPendingRoutes. Skipped while a recoverable buffer
// exists: that run can still be resumed, and a watcher may be following it right
// now. Discarding the recovery instead is what takes it down (LiveRunTracker).
export async function clearStaleLiveRun(): Promise<void> {
  if (hasRecoverableRun()) return;
  await sweepOwnLiveRun();
}

function hasRecoverableRun(): boolean {
  try {
    const raw = localStorage.getItem(LIVE_RUN_KEY);
    if (!raw) return false;
    const buf = JSON.parse(raw) as { points?: unknown[]; savedAt?: number };
    if (!Array.isArray(buf?.points) || buf.points.length === 0) return false;
    // The same cutoff useRunTracker applies before it offers the resume. Without
    // it an expired buffer — one that will never be offered, and is dropped on
    // the tracker's next mount — would block the sweep forever.
    return Date.now() - (buf.savedAt || 0) < RESUME_MAX_AGE_MS;
  } catch {
    return false;
  }
}

const markPublished = (startedAtIso: string) => {
  try { localStorage.setItem(LIVE_PUBLISHED_KEY, startedAtIso); } catch { /* quota — non-fatal */ }
};
const clearPublishedMarker = () => {
  try { localStorage.removeItem(LIVE_PUBLISHED_KEY); } catch { /* ignore */ }
};
const readPublishedMarker = (): string | null => {
  try { return localStorage.getItem(LIVE_PUBLISHED_KEY); } catch { return null; }
};

// Forget per-run state so the next run publishes immediately and re-stamps its
// own started_at. Deliberately does NOT clear the published marker: that is
// cleared only by a confirmed delete, so a teardown that never landed still gets
// swept later.
export function resetLivePublisher(): void {
  lastPublishAt = 0;
  lastStatus = null;
  // Only the module's memory of what was last written. A recovered run comes
  // back at the visibility the runner left it at because LIVE_SHARE_KEY is
  // persisted on every flip of the switch, not from anything held here.
  lastSharePublic = null;
  inFlight = false;
  inFlightWrite = null;
  rowCreated = false;
  blocked = false;
  failures = 0;
  // Re-probe once per run: if the migration landed mid-session the next run
  // picks the columns back up; if not, the first write re-latches for free.
  publishTokenColumnMissing = false;
  sharePublicColumnMissing = false;
  acceptsCheersColumnMissing = false;
}
