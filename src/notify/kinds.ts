import { LocalNotifications } from "@capacitor/local-notifications";
import { isAndroid, isNative } from "../native";
import { t } from "../i18n";

// One kind per purpose, each with its own Android channel so the OS can mute it
// alone (docs/motivation.md, "Notification kinds"). Channel ids are permanent.
export type NotifKind = "session" | "checkin" | "stretch";

type KindSpec = { channel: string; tag: string; importance: 2 | 3 };

export const NOTIF_KINDS: Record<NotifKind, KindSpec> = {
  session: { channel: "session-reminders", tag: "session-reminder", importance: 3 },
  checkin: { channel: "plan-checkins", tag: "plan-checkin", importance: 3 },
  // Low importance: no sound. A stretch is an offer, not an appointment.
  stretch: { channel: "stretching", tag: "stretch-reminder", importance: 2 },
};

const KINDS = Object.keys(NOTIF_KINDS) as NotifKind[];

// The kind a delivered or pending notification belongs to, from the tag we stamped on it.
export function notifKindOf(extra: unknown): NotifKind | null {
  const tag = (extra as { kind?: unknown } | null | undefined)?.kind;
  return KINDS.find(k => NOTIF_KINDS[k].tag === tag) ?? null;
}

export async function ensureChannel(kind: NotifKind): Promise<void> {
  if (!isAndroid) return;
  const { channel, importance } = NOTIF_KINDS[kind];
  try {
    await LocalNotifications.createChannel({ id: channel, name: t(`reminders.kinds.${kind}`), importance, visibility: 1 });
  } catch { /* the API is unavailable */ }
}

// Android only: the runner muted this kind in system settings. A channel never created is not muted.
export async function channelMuted(kind: NotifKind): Promise<boolean> {
  if (!isNative || !isAndroid) return false;
  try {
    const { channels } = await LocalNotifications.listChannels();
    return channels.some(c => c.id === NOTIF_KINDS[kind].channel && Number(c.importance) === 0);
  } catch {
    return false;
  }
}

// Drop what WE scheduled for these kinds, leaving every other pending notification alone.
export async function cancelKinds(kinds: NotifKind[]): Promise<void> {
  try {
    const pending = await LocalNotifications.getPending();
    const ours = pending.notifications.filter(n => { const k = notifKindOf(n.extra); return !!k && kinds.includes(k); });
    if (ours.length) await LocalNotifications.cancel({ notifications: ours.map(n => ({ id: n.id })) });
  } catch { /* nothing pending, or the bridge is unavailable */ }
}
