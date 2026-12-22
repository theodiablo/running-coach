import { useEffect, useState } from "react";
import { SESSION_NOTIF_DISCLOSED_KEY } from "../constants";
import { prefsFrom } from "../utils/sessionReminders";
import { hasReminderGrant, refreshReminderGrant, requestReminderPermission, resetLadderSince, REMINDER_GRANT_EVENT } from "../notify/sessionReminders";
import { channelMuted, type NotifKind } from "../notify/kinds";
import { stretchRemindersOn } from "../utils/stretchReminder";
import { track } from "../telemetry";
import type { SettingsState } from "../types";

const marker = (key: string) => {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
};
const setMarker = (key: string) => {
  try { localStorage.setItem(key, "1"); } catch { /* storage unavailable */ }
};

// The one path to turning a notification kind on: disclosure primer, then the OS permission, then the synced
// preference (docs/reminders.md). `enabled` is the preference; `save` writes it once the grant is in hand.
export function useNotifSwitch(kind: NotifKind, enabled: boolean, save: (on: boolean) => void) {
  const [showDisclosure, setShowDisclosure] = useState(false);
  const [denied, setDenied] = useState(false);
  // Cached for first paint, then reconciled against the OS: the runner may have revoked notifications in system settings.
  const [granted, setGranted] = useState(hasReminderGrant);
  // Android: the runner muted this kind's channel in system settings, which the app cannot undo.
  const [muted, setMuted] = useState(false);
  // Re-read on every return to the app: both can change in system settings while it is in the background.
  useEffect(() => {
    const read = () => {
      if (document.visibilityState !== "visible") return;
      void refreshReminderGrant().then(setGranted);
      void channelMuted(kind).then(setMuted);
    };
    read();
    // The other switch on the same card may be what obtained the grant.
    const onGrant = () => setGranted(true);
    document.addEventListener("visibilitychange", read);
    window.addEventListener(REMINDER_GRANT_EVENT, onGrant);
    return () => {
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener(REMINDER_GRANT_EVENT, onGrant);
    };
  }, [kind]);

  // The synced preference alone is NOT enough to call it on: it arrives true on a fresh second phone with no
  // OS grant and nothing scheduled, where "on" would offer only "turn off" and no way to reach the permission prompt.
  const on = enabled && granted && !muted;

  const enable = async () => {
    setDenied(false);
    const ok = granted || await requestReminderPermission();
    setGranted(ok);
    if (!ok) { setDenied(true); return; }
    if (!enabled) save(true);
  };

  const onToggle = () => {
    // Muted in system settings: the tap can only turn the preference off.
    if (enabled && granted) { save(false); return; }
    if (!marker(SESSION_NOTIF_DISCLOSED_KEY)) { setShowDisclosure(true); return; }
    void enable();
  };

  const accept = () => { setMarker(SESSION_NOTIF_DISCLOSED_KEY); setShowDisclosure(false); void enable(); };
  const cancel = () => setShowDisclosure(false);
  // `checked` is the preference on this device; `on` is whether this kind can actually fire.
  return { on, checked: enabled && granted, denied, muted: muted && enabled && granted, showDisclosure, onToggle, accept, cancel };
}

// Training reminders: Settings and onboarding's summary both run it.
export function useSessionReminders(settings: SettingsState, saveSettings: (settings: SettingsState) => void, from: "settings" | "onboarding") {
  const prefs = prefsFrom(settings);
  const sw = useNotifSwitch("session", prefs.enabled, on => {
    // A fresh opt-in starts the ladder today: sessions that never had a reminder are not counted.
    if (on) resetLadderSince();
    saveSettings({ ...settings, sessionReminders: on });
    track("session_reminders_toggled", { on, from });
  });
  return { prefs, ...sw };
}

// The stretching notification: the Notifications card, and the stretch sheet after a long run.
export function useStretchReminders(settings: SettingsState, saveSettings: (settings: SettingsState) => void, from: "settings" | "sheet") {
  return useNotifSwitch("stretch", stretchRemindersOn(settings), on => {
    // Turning it on also turns suggestions back on: the notification follows Home's own rule.
    saveSettings({ ...settings, stretchReminders: on, ...(on && { stretchSuggest: true }) });
    track("stretch_reminders_toggled", { on, from });
  });
}
