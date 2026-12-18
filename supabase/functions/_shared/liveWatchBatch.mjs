// The pure half of "follow several runners", shared by live-watch (Deno) and Vitest. The function owns the DB calls; what an
// entry says lives here, so the uniform `{ live: false }` rule is tested once.
// Detail: docs/live-sharing.md ("Following several runners").

import { isValidShareToken } from "./liveShare.mjs";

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
export function parseBatchBody(text) {
  if (typeof text !== "string" || text.length > BATCH_MAX_BODY) return null;
  let body;
  try { body = JSON.parse(text); } catch { return null; }
  const list = body && Array.isArray(body.tokens) ? body.tokens : null;
  if (!list || !list.length || list.length > BATCH_MAX) return null;
  return list.map(e => ({
    t: typeof e?.t === "string" ? e.t : "",
    full: e?.full === true,
    since: typeof e?.since === "string" ? e.since : null,
  }));
}

// The watch page's per-load viewer id (metrics only, docs/product-metrics.md). Anything else is ignored, never refused.
const VIEWER_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validViewer = (v) => (typeof v === "string" && VIEWER_RE.test(v) ? v.toLowerCase() : null);

export function parseBatchViewer(text) {
  try { return validViewer(JSON.parse(text)?.v); } catch { return null; }
}

export const validTokens = (entries) => [...new Set(entries.map(e => e.t).filter(isValidShareToken))];

export function pickHead(row) {
  for (const p of [row?.h1, row?.h2, row?.h3]) if (Array.isArray(p)) return p;
  return null;
}

// The gates a row must pass to be shown at all — the same ones the single read
// applies. `requireShare` is the ledger path's per-run opt-in; the legacy path
// carries its own (the token is on the row).
export function rowVisible(row, { requireShare, now, maxAgeMs }) {
  if (!row) return false;
  if (requireShare && row.share_public !== true) return false;
  const updated = Date.parse(String(row.updated_at));
  return Number.isFinite(updated) && now - updated <= maxAgeMs;
}

// A full trace is owed to the focused runner, and to any runner whose run has
// ended: Save deletes the row seconds after Stop, so a finished route not taken
// now is gone for good.
export const wantsFull = (entry, row) => entry.full || row.status === "ended";

// A select that names `column`, which may not be migrated yet (42703): retried without it, never failed. Once the plain
// select works the gap is remembered for `reprobeMs`, so a deploy gap costs one failed statement a minute, not one per poll.
// `run(columns)` resolves `{ data, error }`; the result's rows simply lack the column. Detail: docs/cheers.md.
export function optionalColumn(column, { reprobeMs = 60000 } = {}) {
  let missingSince = null;
  return {
    async select(base, run, now = Date.now()) {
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

// The cheer flag, present only when the row carries it (a legacy or pre-migration row has none and shows no button).
const cheerFlag = (row) => (typeof row.accepts_cheers === "boolean" ? { accepts_cheers: row.accepts_cheers } : {});

// One entry's answer. `row` is the summary row (heads, no points), `fullRow`
// the points row when one was read. Both are re-gated: the two reads are
// separate statements, and the run may have been hidden in between.
export function answerEntry(entry, row, fullRow, gate) {
  if (!rowVisible(row, gate)) return { live: false };
  const base = { status: row.status, started_at: row.started_at, updated_at: row.updated_at, stats: row.stats ?? {}, ...cheerFlag(row) };
  if (!wantsFull(entry, row)) return { live: true, run: { ...base, head: pickHead(row) } };
  if (entry.since !== null && entry.since === row.updated_at) return { live: true, unchanged: true };
  if (!rowVisible(fullRow, gate)) return { live: false };
  return {
    live: true,
    run: {
      status: fullRow.status, started_at: fullRow.started_at, updated_at: fullRow.updated_at,
      stats: fullRow.stats ?? {}, points: fullRow.points ?? [], ...cheerFlag(fullRow),
    },
  };
}
