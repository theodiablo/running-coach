import { useEffect, useState } from "react";
import { SESSION_NOTIF_DISCLOSED_KEY } from "../constants";
import { prefsFrom } from "../utils/sessionReminders";
import { hasReminderGrant, refreshReminderGrant, requestReminderPermission, resetLadderSince } from "../notify/sessionReminders";
import { channelMuted } from "../notify/kinds";
import { track } from "../telemetry";
import type { SettingsState } from "../types";

const marker = (key: string) => {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
};
const setMarker = (key: string) => {
  try { localStorage.setItem(key, "1"); } catch { /* storage unavailable */ }
};

// The one path to turning reminders on: disclosure primer, then the OS permission, then the synced preference
// (docs/reminders.md). Settings and onboarding's summary both run it.
export function useSessionReminders(settings: SettingsState, saveSettings: (settings: SettingsState) => void, from: "settings" | "onboarding") {
  const [showDisclosure, setShowDisclosure] = useState(false);
  const [denied, setDenied] = useState(false);
  // Cached for first paint, then reconciled against the OS: the runner may have revoked notifications in system settings.
  const [granted, setGranted] = useState(hasReminderGrant);
  // Android: the runner muted the reminders channel in system settings, which the app cannot undo.
  const [muted, setMuted] = useState(false);
  // Re-read on every return to the app: both can change in system settings while it is in the background.
  useEffect(() => {
    const read = () => {
      if (document.visibilityState !== "visible") return;
      void refreshReminderGrant().then(setGranted);
      void channelMuted("session").then(setMuted);
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, []);

  const prefs = prefsFrom(settings);
  // The synced preference alone is NOT enough to call these on: it arrives true on a fresh second phone with no
  // OS grant and nothing scheduled, where "on" would offer only "turn off" and no way to reach the permission prompt.
  const on = prefs.enabled && granted && !muted;

  const enable = async () => {
    setDenied(false);
    const ok = granted || await requestReminderPermission();
    setGranted(ok);
    if (!ok) { setDenied(true); return; }
    // A fresh opt-in starts the ladder today: sessions that never had a reminder are not counted.
    if (!prefs.enabled) { resetLadderSince(); saveSettings({ ...settings, sessionReminders: true }); track("session_reminders_toggled", { on: true, from }); }
  };

  const onToggle = () => {
    // Muted in system settings: the tap can only turn the preference off (check-ins ride it too).
    if (on || (prefs.enabled && granted)) { saveSettings({ ...settings, sessionReminders: false }); track("session_reminders_toggled", { on: false, from }); return; }
    if (!marker(SESSION_NOTIF_DISCLOSED_KEY)) { setShowDisclosure(true); return; }
    void enable();
  };

  const accept = () => { setMarker(SESSION_NOTIF_DISCLOSED_KEY); setShowDisclosure(false); void enable(); };
  const cancel = () => setShowDisclosure(false);
  // `checked` is the preference on this device; `on` is whether session reminders can actually fire.
  return { prefs, on, checked: prefs.enabled && granted, denied, muted: muted && prefs.enabled && granted, showDisclosure, onToggle, accept, cancel };
}
