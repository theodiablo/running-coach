// How a stored cheer count reads on every runner-side surface. docs/cheers.md.
import * as sharedCheer from "../../supabase/functions/_shared/liveCheer.ts";

export const CHEERS_MAX = (sharedCheer as { CHEERS_MAX: number }).CHEERS_MAX;

// A count worth showing: whole and above zero. Anything else (absent, 0, junk) says nothing.
export const shownCheers = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), CHEERS_MAX) : 0);
