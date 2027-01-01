import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { isAndroid, isIos } from "../native";
import { WIDGET_INVITE_SEEN_KEY, WIDGET_SEED_KEY, WIDGET_SINCE_KEY } from "../constants";
import { ladderSince, resetLadderSince } from "../notify/sessionReminders";
import { ymd } from "../utils/format";
import { buildWidgetPayload, type WidgetInput } from "../utils/homeWidget";
import { WIDGET_LINES, WIDGET_STATES, WIDGET_TARGETS, type WidgetPayload, type WidgetTap } from "../utils/homeWidgetTypes";

// Native seam for the home-screen widget (docs/home-widget.md), Android and iPhone:
// native-gated, never throws, serialised. The text is authored by buildWidgetPayload.

type HomeWidgetNative = {
  setPayload: (o: { json: string }) => Promise<unknown>;
  clear: () => Promise<unknown>;
  status: () => Promise<{ pinSupported: boolean; count: number }>;
  requestPin: (o: { size: WidgetPinSize }) => Promise<{ requested: boolean }>;
  addListener: (event: "widgetTap", cb: (e: unknown) => void) => Promise<PluginListenerHandle>;
};

// A plugin proxy: never resolve a promise with it.
const HomeWidget = registerPlugin<HomeWidgetNative>("HomeWidget");

export type WidgetPinSize = "small" | "medium" | "large";
export type HomeWidgetInput = Omit<WidgetInput, "since" | "seed">;
export type HomeWidgetStatus = { supported: boolean; pinSupported: boolean; count: number };

/** Both shells draw a widget; only Android can place one for the runner. */
export const widgetSupported = isAndroid || isIos;

const read = (key: string) => {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
};
const write = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
};

// Kept in memory too, so unwritable storage doesn't reshuffle on every sync.
let seed = 0;
const widgetSeed = () => seed ||= Number(read(WIDGET_SEED_KEY)) || 0;

/** The ladder's start day: the reminders' own, else the day this device first synced a widget. */
export const widgetLadderSince = (today: string): string => ladderSince() || read(WIDGET_SINCE_KEY) || today;

// The only writer of the two marks a payload is built on: never called from a render.
function createWidgetMarks(today: string): void {
  if (!ladderSince() && !read(WIDGET_SINCE_KEY)) write(WIDGET_SINCE_KEY, today);
  if (!widgetSeed()) {
    seed = 1 + Math.floor(Math.random() * 0x7ffffffe);
    write(WIDGET_SEED_KEY, String(seed));
  }
}

/** A check-in answered from the widget: both ladders start over from today. */
export function answerWidgetCheckin(): void {
  resetLadderSince();
  write(WIDGET_SINCE_KEY, ymd(new Date()));
}

export const widgetInviteSeen = () => read(WIDGET_INVITE_SEEN_KEY) === "1";
export const markWidgetInviteSeen = () => write(WIDGET_INVITE_SEEN_KEY, "1");

/** Exactly what a sync writes, so a preview matches the widget. Reads only. */
export const buildHomeWidgetPayload = (input: HomeWidgetInput): WidgetPayload =>
  buildWidgetPayload({ ...input, since: widgetLadderSince(input.today), seed: widgetSeed() });

let queue: Promise<void> = Promise.resolve();
let sent: string | null = null;

const enqueue = (step: () => Promise<void>) => {
  queue = queue.then(step).catch(() => { /* the widget must never break the app */ });
  return queue;
};

/** `after`: the reminder sync to wait for, since it may set the ladder's start day. */
export function syncHomeWidget(input: HomeWidgetInput, after?: Promise<unknown>): Promise<void> {
  if (!widgetSupported) return Promise.resolve();
  return enqueue(async () => {
    await after?.catch(() => {});
    createWidgetMarks(input.today);
    const json = JSON.stringify(buildHomeWidgetPayload(input));
    if (json === sent) return;
    await HomeWidget.setPayload({ json });
    sent = json;
  });
}

/** Sign-out: the payload quotes the account's plan and outlives the session. Queued behind a sync in flight. */
export function clearHomeWidget(): Promise<void> {
  if (!widgetSupported) return Promise.resolve();
  // A tap still waiting for a listener belongs to the account that is leaving.
  held = null;
  return enqueue(async () => {
    sent = null;
    try { localStorage.removeItem(WIDGET_SINCE_KEY); } catch { /* storage unavailable */ }
    await HomeWidget.clear();
  });
}

export async function homeWidgetStatus(): Promise<HomeWidgetStatus> {
  const none = { supported: false, pinSupported: false, count: 0 };
  if (!widgetSupported) return none;
  try {
    const s = await HomeWidget.status();
    return { supported: true, pinSupported: !!s.pinSupported, count: Number(s.count) || 0 };
  } catch { return none; }
}

/** Opens Android's own pin dialog; false when the launcher can't, and always on iPhone. */
export async function requestWidgetPin(size: WidgetPinSize): Promise<boolean> {
  if (!isAndroid) return false;
  try { return !!(await HomeWidget.requestPin({ size })).requested; } catch { return false; }
}

export function widgetTap(event: unknown): WidgetTap | null {
  const e = (event ?? {}) as { state?: unknown; line?: unknown; target?: unknown; at?: unknown };
  const state = WIDGET_STATES.find(x => x === e.state);
  const target = WIDGET_TARGETS.find(x => x === e.target);
  if (!state || !target) return null;
  const line = WIDGET_LINES.find(x => x === e.line);
  const at = typeof e.at === "number" && Number.isFinite(e.at) ? e.at : undefined;
  return { state, target, ...(line && { line }), ...(at !== undefined && { at }) };
}

// An old tap may belong to another account. Without `at` it counts as fresh.
const TAP_MAX_AGE_MS = 60_000;
const fresh = (tap: WidgetTap) => tap.at === undefined || Date.now() - tap.at <= TAP_MAX_AGE_MS;

// One native listener for the page's life: the plugin hands a retained cold-start tap over once,
// so it is held here until someone is listening.
let subscriber: ((tap: WidgetTap) => void) | null = null;
let held: WidgetTap | null = null;
let attached = false;

export function listenWidgetTaps(onTap: (tap: WidgetTap) => void): () => void {
  if (!widgetSupported) return () => {};
  subscriber = onTap;
  if (!attached) {
    attached = true;
    HomeWidget.addListener("widgetTap", event => {
      const tap = widgetTap(event);
      if (!tap) return;
      if (!subscriber) held = tap;
      else if (fresh(tap)) subscriber(tap);
    }).then(() => {}, () => { attached = false; });
  }
  if (held) {
    const tap = held;
    held = null;
    if (fresh(tap)) onTap(tap);
  }
  return () => { if (subscriber === onTap) subscriber = null; };
}
