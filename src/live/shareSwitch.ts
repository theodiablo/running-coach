import { LIVE_SHARE_KEY } from "../constants";
import { track } from "../telemetry";

// The per-device "share live" switch (docs/live-sharing.md): off means a race would show nothing on the link.
export const liveShareArmed = (): boolean => {
  try { return localStorage.getItem(LIVE_SHARE_KEY) === "1"; } catch { return false; }
};

// The one writer of the switch (recorder toggle, race-week card).
export const setLiveShareArmed = (on: boolean) => {
  try { localStorage.setItem(LIVE_SHARE_KEY, on ? "1" : "0"); } catch { /* quota — non-fatal */ }
  track(on ? "live_share_enabled" : "live_share_disabled", {});
};
