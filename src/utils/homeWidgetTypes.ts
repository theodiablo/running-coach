// The contract between the app and the home-screen widget (docs/home-widget.md, "How it is built").
// The app bakes every day's text ahead, like a reminder; the widget only picks today's entry and draws it.

export const WIDGET_PAYLOAD_VERSION = 1;

// Enums only: these two are what a tap is counted by (docs/telemetry.md, "Non-personal server counters").
export const WIDGET_STATES = ["run", "race", "rest", "done", "open", "skipped", "small", "comeback", "preplan", "noplan", "stale"] as const;
export type WidgetState = typeof WIDGET_STATES[number];

export const WIDGET_LINES = ["tenMinutes", "nothingToCatchUp", "got15", "reason", "stillYourPlan", "shoesOn", "fiveOutFiveBack",
  "slowWelcome", "slowCounts", "planFits", "oneRun", "tooMuchPlan"] as const;
export type WidgetLine = typeof WIDGET_LINES[number];

export const WIDGET_TINTS = ["easy", "long", "tempo", "intervals", "race", "walk", "other", "rest", "plum"] as const;
export type WidgetTint = typeof WIDGET_TINTS[number];

// Where a tap leads: Home, the recorder, or ChangePlanSheet.
export const WIDGET_TARGETS = ["home", "start", "changePlan"] as const;
export type WidgetTarget = typeof WIDGET_TARGETS[number];

export type WidgetStat = { value: string; caption?: string };
export type WidgetUpcoming = { day: string; text: string; tint: WidgetTint };

export type WidgetEntry = {
  state: WidgetState;
  // Only on a come-back line.
  line?: WidgetLine;
  tint: WidgetTint;
  // "Today", "Rest day", "Thursday".
  label: string;
  // The label reads amber: a run still open. Never red.
  amber?: boolean;
  // The big line: "5 km", or the whole phrase on a day without a run.
  title: string;
  // "Easy run"; the second line under a phrase.
  kind?: string;
  // The spot under the number. Small shows the first only.
  stats?: WidgetStat[];
  // 1 to 5 dots, when the spot says how the run should feel.
  effort?: number;
  // Medium and large.
  phrase?: string;
  // Medium and large: the pill's label. Tapping it leads to `ctaTarget`; the rest of the widget to `target`.
  cta?: string;
  ctaTarget?: WidgetTarget;
  // Large: what comes after, two rows at most.
  upcoming?: WidgetUpcoming[];
  // Large: "28 runs left", or the week number.
  footer?: string;
  // The iPhone lock-screen circle: runs left before the race, as a number.
  runsLeft?: number;
  target: WidgetTarget;
};

export type WidgetDay = WidgetEntry & { date: string };

export type WidgetPayload = {
  v: typeof WIDGET_PAYLOAD_VERSION;
  // Consecutive local dates (YYYY-MM-DD) from the day it was built.
  days: WidgetDay[];
  // Past the last baked day: entry `daysBetween(afterFrom, today) % after.length`. Never empty.
  afterFrom: string;
  after: WidgetEntry[];
};

// `at`: epoch ms when the native side received the tap.
export type WidgetTap = { state: WidgetState; line?: WidgetLine; target: WidgetTarget; at?: number };
