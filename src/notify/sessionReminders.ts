import { LocalNotifications } from "@capacitor/local-notifications";
import { isNative, isAndroid } from "../native";
import { SESSION_NOTIF_AUTH_KEY, REMINDER_LADDER_SINCE_KEY } from "../constants";
import { ymd } from "../utils/format";
import { requestRunNotifications } from "../geo/notifications";
import { reminderSchedule, type ReminderContext, type ReminderPrefs } from "../utils/sessionReminders";
import { NOTIF_KINDS, cancelKinds, ensureChannel, type NotifKind } from "./kinds";
import type { Plan } from "../types";

// Native seam for plan-session reminders; decisions live in the pure reminderSchedule
// (src/utils/sessionReminders.ts). Mirrors src/geo/notifications.ts: native-gated, never
// throws, never blocks. Scheduling is deliberately INEXACT: SCHEDULE_EXACT_ALARM /
// USE_EXACT_ALARM invite a Play policy review for nothing.

// The plan-derived schedule spans two kinds: the per-session reminder and the rare plan check-in.
const OURS: NotifKind[] = ["session", "checkin"];

const readMarker = (key: string) => {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
};
// Fired when this install's OS grant appears: whatever was waiting on it can be scheduled now.
export const REMINDER_GRANT_EVENT = "rc-reminder-grant";

// What this session last saw, so a marker that cannot be written (full storage) never re-announces.
let grantSeen: boolean | null = null;

const writeMarker = (key: string, on: boolean) => {
  const isGrant = key === SESSION_NOTIF_AUTH_KEY;
  const gained = isGrant && on && !(grantSeen ?? readMarker(key));
  if (isGrant) grantSeen = on;
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch { /* storage unavailable */ }
  if (gained) window.dispatchEvent(new Event(REMINDER_GRANT_EVENT));
};

// Last known state of THIS install's OS grant (the synced preference says nothing about
// this phone). Synchronous, first render only: a CACHE that goes stale when the runner
// revokes notifications, so every acting path reconciles via refreshReminderGrant() first.
export const hasReminderGrant = () => readMarker(SESSION_NOTIF_AUTH_KEY);

// Ask the OS what the grant actually is right now and re-cache it. This is what
// makes "revoke in system settings" a real opt-out route rather than a claim:
// without it the app would keep scheduling into a permission it no longer has
// and keep promising a next reminder that can never fire.
export async function refreshReminderGrant(): Promise<boolean> {
  if (!isNative) return false;
  try {
    const granted = (await LocalNotifications.checkPermissions()).display === "granted";
    writeMarker(SESSION_NOTIF_AUTH_KEY, granted);
    return granted;
  } catch {
    return hasReminderGrant();
  }
}

// Ask the OS. Android reuses the POST_NOTIFICATIONS path already built for the
// run-recording notification; iOS prompts through the plugin.
export async function requestReminderPermission(): Promise<boolean> {
  if (!isNative) return false;
  try {
    const granted = isAndroid
      ? await requestRunNotifications()
      : (await LocalNotifications.requestPermissions()).display === "granted";
    writeMarker(SESSION_NOTIF_AUTH_KEY, granted);
    return granted;
  } catch {
    writeMarker(SESSION_NOTIF_AUTH_KEY, false);
    return false;
  }
}

const cancelOurs = () => cancelKinds(OURS);

// The day the ladder starts counting on this device: sessions before reminders could reach the
// runner here (before the first sync, a fresh opt-in, an answered check-in) are never held against them.
export function ladderSince(): string {
  try { return localStorage.getItem(REMINDER_LADDER_SINCE_KEY) ?? ""; } catch { return ""; }
}
const clearLadderSince = () => {
  try { localStorage.removeItem(REMINDER_LADDER_SINCE_KEY); } catch { /* storage unavailable */ }
};
export function resetLadderSince(): void {
  try { localStorage.setItem(REMINDER_LADDER_SINCE_KEY, ymd(new Date())); } catch { /* storage unavailable */ }
}

async function doSync(plan: Plan | null, prefs: ReminderPrefs, ctx: ReminderContext): Promise<void> {
  try {
    // Off, or not granted on this device: make sure nothing is left pending.
    // The grant is re-read from the OS, not trusted from the cache, so a
    // revoked permission tears the schedule down instead of scheduling silently.
    // Not deliverable: the ladder's start day goes too, so sessions from this stretch never count.
    if (!prefs.enabled || !(await refreshReminderGrant())) { await cancelOurs(); clearLadderSince(); return; }

    await cancelOurs();

    if (!ladderSince()) resetLadderSince();
    const due = reminderSchedule(plan, prefs, new Date(), {...ctx, since: ladderSince(), bodyOnly: !isAndroid});
    if (!due.length) return;
    for (const kind of OURS) if (due.some(r => r.kind === kind)) await ensureChannel(kind);

    await LocalNotifications.schedule({
      notifications: due.map(r => ({
        id: r.id,
        title: r.title,
        body: r.body,
        largeBody: r.largeBody,
        smallIcon: "ic_stat_notify",
        iconColor: "#F97316",
        channelId: NOTIF_KINDS[r.kind].channel,
        // Exact is the plugin's default, and it opens the system "Alarms & reminders" screen.
        schedule: {at: r.at, allowWhileIdle: false},
        isExactNotification: false,
        extra: {kind: NOTIF_KINDS[r.kind].tag, target: r.target, stage: r.stage, sessionId: r.sessionId},
      })),
    });
  } catch { /* diagnostics only — a reminder must never break the app */ }
}

// Serialised because cancel-then-schedule is only atomic against ITSELF: overlapping
// syncs can interleave cancel-A, cancel-B, schedule-B, schedule-A and reinstate a
// reminder for a done session. One chain makes each sync see the previous one's result.
let queue: Promise<void> = Promise.resolve();

// Recompute the whole pending set from the plan and hand it to the OS. Cancel-then-
// schedule, not a diff: a full replace is the only version that cannot leave a reminder
// behind for a session that was rebuilt, completed or deleted.
export function syncSessionReminders(plan: Plan | null, prefs: ReminderPrefs, ctx: ReminderContext = {}): Promise<void> {
  if (!isNative) return Promise.resolve();
  queue = queue.then(() => doSync(plan, prefs, ctx));
  return queue;
}

// Sign-out: drop every notification of ours, whatever its kind. They carry the account's plan.
// Queued behind a sync in flight, whose schedule would otherwise land after the cancel.
export function clearSessionReminders(): Promise<void> {
  if (!isNative) return Promise.resolve();
  queue = queue.then(() => { clearLadderSince(); return cancelKinds([...OURS, "stretch"]).catch(() => {}); });
  return queue;
}
