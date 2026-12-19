import type { Run } from "../types";
import type { ImportedRun } from "./types";

// THE one duplicate-run rule set (watch scans, registry cross-provider pass, file imports);
// tiers and why the file path drops the loose one: docs/health-integrations.md.
const FUZZY_KM_TOLERANCE = 0.1;
const SAME_DURATION_MIN_SEC = 60;
const SAME_DURATION_TOLERANCE = 0.02;

type RunLike = Partial<Run>;

function windowOf(r: RunLike): { start: number; end: number } | null {
  if (!r.startedAt || !r.durationSec) return null;
  const start = +new Date(r.startedAt);
  if (!Number.isFinite(start)) return null;
  return { start, end: start + r.durationSec * 1000 };
}

function sameDuration(a: number, b: number): boolean {
  if (!(a > 0 && b > 0)) return false;
  return Math.abs(a - b) <= Math.max(SAME_DURATION_MIN_SEC, SAME_DURATION_TOLERANCE * Math.max(a, b));
}

export function isDuplicateRun(
  cand: ImportedRun,
  existing: RunLike[],
  seenIds: string[] = [],
  { fuzzy = true }: { fuzzy?: boolean } = {},
): boolean {
  if (cand.hcId && seenIds.includes(cand.hcId)) return true;
  const cw = windowOf(cand);
  const cKm = Number(cand.km) || 0;
  const cDur = Number(cand.durationSec) || 0;
  for (const r of existing) {
    if (cand.hcId && r.hcId === cand.hcId) return true;
    if (cand.extId && r.extId === cand.extId) return true;
    const rw = windowOf(r);
    if (cw && rw) {
      if (rw.start < cw.end && cw.start < rw.end) return true;
    } else if (cKm > 0 && r.date === cand.date) {
      const rKm = Number(r.km) || 0;
      if (Math.abs(rKm - cKm) > FUZZY_KM_TOLERANCE * Math.max(rKm, cKm)) continue;
      if (fuzzy || sameDuration(cDur, Number(r.durationSec) || 0)) return true;
    }
  }
  return false;
}
