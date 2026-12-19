import type { SettingsState } from "../types";

// Home's one-time "connect your watch" card (docs/health-integrations.md). Seeded false only for a
// runner who answered "a watch" in onboarding; absent means never show, so no existing account is ambushed.
export function watchConnectDue(settings: Pick<SettingsState, "watchConnectSeen" | "runsWith" | "watchBrand" | "watchImport" | "imports">, cloudConnected: boolean): boolean {
  if (settings.watchConnectSeen !== false || settings.runsWith !== "watch" || !settings.watchBrand) return false;
  const importOn = !!settings.watchImport || Object.values(settings.imports ?? {}).some(Boolean);
  return !importOn && !cloudConnected;
}
