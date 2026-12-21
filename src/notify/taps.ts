import { LocalNotifications } from "@capacitor/local-notifications";
import { isNative } from "../native";
import { notifKindOf, type NotifKind } from "./kinds";

// Where a tapped notification leads. Anything unknown still opens the app on Home.
export type NotifTarget = "session" | "whatsNext";
export type NotifTap = { kind: NotifKind; target: NotifTarget };

export function notifTap(extra: unknown): NotifTap | null {
  const kind = notifKindOf(extra);
  if (!kind) return null;
  const target = (extra as { target?: unknown }).target;
  return { kind, target: target === "whatsNext" ? "whatsNext" : "session" };
}

// Taps on OUR notifications, a cold-start tap included (the plugin retains it until a listener exists).
export function listenNotifTaps(onTap: (tap: NotifTap) => void): () => void {
  if (!isNative) return () => {};
  let off = false;
  const handle = LocalNotifications.addListener("localNotificationActionPerformed", e => {
    const tap = e.actionId === "tap" ? notifTap(e.notification?.extra) : null;
    if (tap && !off) onTap(tap);
  });
  return () => { off = true; void handle.then(h => h.remove(), () => {}); };
}
