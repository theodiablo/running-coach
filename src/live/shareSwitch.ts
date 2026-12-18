import { LIVE_SHARE_KEY } from "../constants";

// The per-device "share live" switch (docs/live-sharing.md): off means a race would show nothing on the link.
export const liveShareArmed = (): boolean => {
  try { return localStorage.getItem(LIVE_SHARE_KEY) === "1"; } catch { return false; }
};
