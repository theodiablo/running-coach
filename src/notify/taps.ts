import { LocalNotifications } from "@capacitor/local-notifications";
import { isNative } from "../native";
import { notifKindOf, type NotifKind } from "./kinds";
import type { ReminderStage } from "../utils/sessionReminders";

// Where a tapped notification leads. Anything unknown still opens the app on Home.
export type NotifTarget = "session" | "whatsNext" | "changePlan" | "stretch";
export type NotifTap = { kind: NotifKind; target: NotifTarget; stage: ReminderStage };

const TARGETS: readonly NotifTarget[] = ["session", "whatsNext", "changePlan", "stretch"];
const STAGES: readonly ReminderStage[] = ["normal", "small", "drift", "race", "whatsNext"];

export function notifTap(extra: unknown): NotifTap | null {
  const kind = notifKindOf(extra);
  if (!kind) return null;
  const { target, stage } = extra as { target?: unknown; stage?: unknown };
  return { kind, target: TARGETS.find(x => x === target) ?? "session", stage: STAGES.find(x => x === stage) ?? "normal" };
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
