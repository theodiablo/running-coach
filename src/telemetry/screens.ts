import { track } from "./index";

// Module scope, not a ref: views remount on tab switches and the `homeNonce` reset (docs/telemetry.md).
let lastScreen: string | null = null;

export function nextScreenReport(last: string | null, screen: string): string | null {
  return screen === last ? null : screen;
}

export function reportScreen(screen: string) {
  const next = nextScreenReport(lastScreen, screen);
  if (!next) return;
  if (track("screen_viewed", { screen: next })) lastScreen = next;
}

export function screenForTab(tab: string): string {
  return tab === "log" ? "log_run" : tab;
}

export function resetScreenReport() {
  lastScreen = null;
}
