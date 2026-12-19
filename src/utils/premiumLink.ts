import type { SettingsPage } from "../types";

/** The "see Premium" link for a surface: absent unless this account may see premium at all (no paywall outside the flag). */
export function premiumLink(canSee: boolean, openSettings: ((page?: SettingsPage) => void) | undefined, beforeOpen: () => void): (() => void) | undefined {
  if (!canSee || !openSettings) return undefined;
  return () => { beforeOpen(); openSettings("premium"); };
}
