// The pure half of "follow several runners", shared by live-watch (Deno) and Vitest. The function owns the DB calls; what an
// entry says lives here, so the uniform `{ live: false }` rule is tested once.
// Detail: docs/live-sharing.md ("Following several runners").

import { isValidShareToken } from "./liveShare.ts";
import { watcherStats } from "./liveDeparture.ts";

export type BatchEntry = { t: string; full: boolean; since: string | null };
export type LiveRow = Record<string, unknown>;
export type SelectResult = { data: unknown; error: { code?: string } | null };
export type Gate = { now: number; maxAgeMs: number };
export type LiveAnswer =
  | { live: false }
  | { live: true; unchanged: true }
  | { live: true; run: Record<string, unknown> };

// One batch answers at most this many entries — the follow list's own cap.
export const BATCH_MAX = 10;
// Ten 64-char tokens plus a timestamp each fit in well under 2 KB.
export const BATCH_MAX_BODY = 4096;

// The last few points, read separately so a summary never drags the whole trace
// out of the database. A trace may END on a gap marker (recovery appends one),
// so the head is the last non-null of these; three covers a gap after a gap.
export const HEAD_COLUMNS = "h1:points->-1, h2:points->-2, h3:points->-3";

// Body → entries, or null for a malformed request (a 400, never a token answer).
// An entry with a bad token is kept: it answers `{ live: false }` like any miss.
export function parseBatchBody(text: unknown): BatchEntry[] | null {
  if (typeof text !== "string" || text.length > BATCH_MAX_BODY) return null;
  let body: { tokens?: unknown } | null;
  try { body = JSON.parse(text); } catch { return null; }
  const list: unknown[] | null = body && Array.isArray(body.tokens) ? body.tokens : null;
  if (!list || !list.length || list.length > BATCH_MAX) return null;
  return list.map((raw) => {
    const e = raw as { t?: unknown; full?: unknown; since?: unknown } | null;
    return {
      t: typeof e?.t === "string" ? e.t : "",
      full: e?.full === true,
      since: typeof e?.since === "string" ? e.since : null,
    };
  });
}

// The watch page's per-load viewer id (metrics only, docs/product-metrics.md). Anything else is ignored, never refused.
const VIEWER_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validViewer = (v: unknown): string | null => (typeof v === "string" && VIEWER_RE.test(v) ? v.toLowerCase() : null);

export function parseBatchViewer(text: string): string | null {
  try { return validViewer((JSON.parse(text) as { v?: unknown } | null)?.v); } catch { return null; }
}

export const validTokens = (entries: { t: string }[]): string[] => [...new Set(entries.map(e => e.t).filter(isValidShareToken))];

export function pickHead(row: LiveRow | null | undefined): unknown[] | null {
  for (const p of [row?.h1, row?.h2, row?.h3]) if (Array.isArray(p)) return p;
  return null;
}

// The gates a row must pass to be shown at all — the same ones the single read applies: the run's own opt-in
// (`share_public`) and the server-side age window.
export function rowVisible(row: LiveRow | null | undefined, { now, maxAgeMs }: Gate): boolean {
  if (!row || row.share_public !== true) return false;
  const updated = Date.parse(String(row.updated_at));
  return Number.isFinite(updated) && now - updated <= maxAgeMs;
}

// A full trace is owed to the focused runner, and to any runner whose run has
// ended: Save deletes the row seconds after Stop, so a finished route not taken
// now is gone for good.
export const wantsFull = (entry: BatchEntry, row: LiveRow): boolean => entry.full || row.status === "ended";

// A select that names `column`, which may not be migrated yet (42703): retried without it, never failed. Once the plain
// select works the gap is remembered for `reprobeMs`, so a deploy gap costs one failed statement a minute, not one per poll.
// `run(columns)` resolves `{ data, error }`; the result's rows simply lack the column. Detail: docs/cheers.md.
export function optionalColumn(column: string, { reprobeMs = 60000 }: { reprobeMs?: number } = {}) {
  let missingSince: number | null = null;
  return {
    async select(
      base: string,
      run: (columns: string) => PromiseLike<SelectResult>,
      now: number = Date.now(),
    ): Promise<SelectResult> {
      const probing = missingSince === null || now - missingSince >= reprobeMs;
      if (probing) {
        const first = await run(`${base}, ${column}`);
        if (first.error?.code !== "42703") { if (!first.error) missingSince = null; return first; }
      }
      const plain = await run(base);
      if (probing && !plain.error) missingSince = now;
      return plain;
    },
  };
}

// The cheer flag, present only when the row carries it (a pre-migration row has none and shows no button).
const cheerFlag = (row: LiveRow): { accepts_cheers?: boolean } => (typeof row.accepts_cheers === "boolean" ? { accepts_cheers: row.accepts_cheers } : {});

// One entry's answer. `row` is the summary row (heads, no points), `fullRow`
// the points row when one was read. Both are re-gated: the two reads are
// separate statements, and the run may have been hidden in between.
export function answerEntry(
  entry: BatchEntry,
  row: LiveRow | undefined,
  fullRow: LiveRow | undefined,
  gate: Gate,
): LiveAnswer {
  if (!row || !rowVisible(row, gate)) return { live: false };
  const base = { status: row.status, started_at: row.started_at, updated_at: row.updated_at, stats: watcherStats(row.stats), ...cheerFlag(row) };
  if (!wantsFull(entry, row)) return { live: true, run: { ...base, head: pickHead(row) } };
  if (entry.since !== null && entry.since === row.updated_at) return { live: true, unchanged: true };
  if (!fullRow || !rowVisible(fullRow, gate)) return { live: false };
  return {
    live: true,
    run: {
      status: fullRow.status, started_at: fullRow.started_at, updated_at: fullRow.updated_at,
      stats: watcherStats(fullRow.stats), points: fullRow.points ?? [], ...cheerFlag(fullRow),
    },
  };
}

// token -> owner for ledger rows that are still active. A token absent from it (unknown, retired or
// orphaned) never resolves: the ledger is the sole authority.
export function activeOwners(claims: { token: unknown; revoked_at?: unknown; user_id?: unknown }[]): Map<string, string> {
  const owners = new Map<string, string>();
  for (const c of claims) if (!c.revoked_at && c.user_id) owners.set(String(c.token), String(c.user_id));
  return owners;
}

// Every entry's answer, in request order. `byUser`/`fullByUser` are the rows read for the owners in `owners`.
export function answerBatch(
  entries: BatchEntry[],
  owners: Map<string, string>,
  byUser: Map<string, LiveRow>,
  fullByUser: Map<string, LiveRow>,
  gate: Gate,
): LiveAnswer[] {
  return entries.map(e => {
    const userId = isValidShareToken(e.t) ? owners.get(e.t) : undefined;
    if (!userId) return { live: false };
    return answerEntry(e, byUser.get(userId), fullByUser.get(userId), gate);
  });
}
