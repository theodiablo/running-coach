// Share cards that are not tied to one run (badge, stats, year). docs/share-card.md.
export type MomentEntry = "finish" | "progress" | "toast" | "stats" | "story";
export type MomentStyle = "badge" | "badges" | "stats" | "year";

// Data only: the registry in momentCard.ts turns it into pixels. Narrowed to a real union as cards land.
export type ShareMoment = { kind: MomentStyle } & Record<string, unknown>;
