const NUM = new Intl.NumberFormat("en");
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const STAMP = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const num = (n: number | null | undefined): string => (n === null || n === undefined ? "n/a" : NUM.format(n));
export const usd = (n: number): string => `$${n.toFixed(2)}`;
export const day = (s: string): string => DAY.format(new Date(`${s}T00:00:00Z`));
export const stamp = (iso: string): string => STAMP.format(new Date(iso));

// Scraped and runner-typed URLs are shown as links only when they are plain web addresses.
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

export const distances = (v: unknown): string =>
  Array.isArray(v) ? v.filter((d): d is number => typeof d === "number").map((d) => `${d} km`).join(", ") : "";
