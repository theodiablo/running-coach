import { LocalNotifications } from "@capacitor/local-notifications";
import { isNative } from "../native";
import { t } from "../i18n";
import { NOTIF_KINDS, cancelKinds, ensureChannel } from "./kinds";
import { refreshReminderGrant } from "./sessionReminders";
import type { StretchReminder } from "../utils/stretchReminder";

// Native seam for the stretching notification; the rule is the pure stretchReminderDue.
// Its own kind, so it is scheduled and cancelled without touching the training reminders.
const { channel, tag } = NOTIF_KINDS.stretch;

async function doSync(due: StretchReminder | null): Promise<void> {
  try {
    await cancelKinds(["stretch"]);
    if (!due || !(await refreshReminderGrant())) return;
    await ensureChannel("stretch");
    await LocalNotifications.schedule({
      notifications: [{
        id: due.id,
        title: t("stretch.notif.title", { min: due.min }),
        body: t(due.race ? "stretch.notif.bodyRace" : "stretch.notif.bodyLong"),
        smallIcon: "ic_stat_notify",
        iconColor: "#F97316",
        channelId: channel,
        schedule: { at: due.at, allowWhileIdle: false },
        isExactNotification: false,
        extra: { kind: tag, target: "stretch" },
      }],
    });
  } catch { /* a reminder must never break the app */ }
}

let queue: Promise<void> = Promise.resolve();

// Replace the pending stretching notification with `due` (null = none wanted). Serialised like the session sync.
export function syncStretchReminder(due: StretchReminder | null): Promise<void> {
  if (!isNative) return Promise.resolve();
  queue = queue.then(() => doSync(due));
  return queue;
}
