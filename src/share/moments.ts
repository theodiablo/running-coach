// Share cards that are not tied to one run (badge, stats, year). docs/share-card.md.
import type { Run } from "../types";
import type { Badge } from "../utils/badges";

export type MomentEntry = "finish" | "progress" | "toast" | "stats" | "story";
export type MomentStyle = "badge" | "badges" | "stats" | "year";

// Data only: the registry in momentCard.ts turns it into pixels.
export type ShareMoment =
  | { kind: "badge"; badge: Badge; unlocked: number; total: number }
  | { kind: "badges"; badges: Badge[] }
  // `today` is YYYY-MM-DD: the card reads no clock.
  | { kind: "stats"; runs: Run[]; today: string };

// What a "badge unlocked" toast shares: the one badge, or all of them when several landed at once.
export function unlockMoment(badges: Badge[], fresh: string[], unlocked: number): ShareMoment | null {
  if (fresh.length > 1) return { kind: "badges", badges };
  const badge = badges.find(b => b.id === fresh[0]);
  return badge ? { kind: "badge", badge, unlocked, total: badges.length } : null;
}
