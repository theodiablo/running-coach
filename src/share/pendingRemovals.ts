import { PENDING_CARD_REMOVALS_KEY } from "../constants";

type Pending = { userId: string; runIds: string[] };

// Run ids whose card pages a failed removal left behind, for this user only.
export function readPending(userId: string): string[] {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_CARD_REMOVALS_KEY) ?? "null") as Partial<Pending> | null;
    return p?.userId === userId && Array.isArray(p.runIds) ? p.runIds.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function writePending(userId: string, runIds: string[]) {
  try {
    if (runIds.length) localStorage.setItem(PENDING_CARD_REMOVALS_KEY, JSON.stringify({ userId, runIds }));
    else localStorage.removeItem(PENDING_CARD_REMOVALS_KEY);
  } catch { /* storage unavailable: the age-floored sweep is still the net */ }
}

// Account data: gone with the sign-out, like the offline mirror.
export const clearPendingCardRemovals = () => writePending("", []);
