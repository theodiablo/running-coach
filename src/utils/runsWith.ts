// "What do you run with?": one answer, one recommended way to connect it (docs/health-integrations.md).
import type { RunsWith, WatchBrand } from "../types";

export const RUNS_WITH: readonly RunsWith[] = ["phone", "watch", "strap", "none"];
export const WATCH_BRANDS: readonly WatchBrand[] = ["garmin", "polar", "suunto", "coros", "apple", "other"];
export type RunsWithPlatform = "android" | "ios" | "web";

const CLOUD_BRANDS = ["garmin", "polar", "suunto", "coros"] as const;
export type GuideVendor = "garmin" | "zepp";

export type RunsWithPath =
  | { kind: "cloud"; provider: (typeof CLOUD_BRANDS)[number] }
  | { kind: "healthStore" }
  | { kind: "ble" }
  | { kind: "fileImport"; guide?: GuideVendor }
  // `need` says what the mobile app is for: a sensor link, or an Apple Watch (iPhone only).
  | { kind: "getTheApp"; need: "ble" | "iphone" }
  | { kind: "nothing" };

export const isRunsWith = (v: unknown): v is RunsWith => RUNS_WITH.includes(v as RunsWith);
export const isWatchBrand = (v: unknown): v is WatchBrand => WATCH_BRANDS.includes(v as WatchBrand);

// `cloudAvailable` is the provider registry's own answer for this build; never a hardcoded list.
// A watch with no brand yet has no path (null): the picker asks the follow-up first.
export function recommendedPath(
  answer: RunsWith, brand: WatchBrand | undefined, platform: RunsWithPlatform, cloudAvailable: ReadonlySet<string>,
): RunsWithPath | null {
  const native = platform !== "web";
  if (answer === "phone" || answer === "none") return { kind: "nothing" };
  if (answer === "strap") return native ? { kind: "ble" } : { kind: "getTheApp", need: "ble" };
  if (!brand) return null;
  if (brand === "apple") return platform === "ios" ? { kind: "healthStore" } : { kind: "getTheApp", need: "iphone" };
  const cloud = CLOUD_BRANDS.find(b => b === brand);
  if (cloud && cloudAvailable.has(cloud)) return { kind: "cloud", provider: cloud };
  if (native) return { kind: "healthStore" };
  return { kind: "fileImport", ...(brand === "garmin" ? { guide: "garmin" as const } : brand === "other" ? { guide: "zepp" as const } : {}) };
}
