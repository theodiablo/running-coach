import * as sharedFacts from "../supabase/functions/_shared/coach/runnerFacts.ts";
import type { PlanSessionInput } from "./utils/plan";
import type { HorizonCheck } from "./utils/horizon";

export type Intent = "race" | "fitness" | "live" | null;
// "healthconnect" is Android-only, "healthkit" iOS-only; the preference syncs
// across devices, so readers must degrade an off-platform value to "off"
// (getHrSource returns null for it) rather than assume it's usable locally.
export type HrMethod = "off" | "bluetooth" | "healthconnect" | "healthkit";
export type RunsWith = "phone" | "watch" | "strap" | "none";
export type WatchBrand = "garmin" | "polar" | "suunto" | "coros" | "apple" | "other";
export type RunType = "EASY" | "TEMPO" | "INTERVALS" | "LONG" | "RACE" | "WALK" | "OTHER";
// Which machine a cross-training session was done on (docs/indoor-sessions.md).
// Only ever set on type "OTHER"; old clients ignore the unknown field.
export type RunActivity = "bike" | "elliptical" | "rower" | "other";
export const RUN_ACTIVITIES: RunActivity[] = ["bike", "elliptical", "rower", "other"];

// Cross-training: a logged session that isn't running. "OTHER" is the plan's
// own cross-training type (buildPlan's optional bike/swim/elliptical day), and
// the type an indoor session saves as. The one definition (shared with the
// coach: _shared/coach/runnerFacts.ts), so every aggregate draws the same line.
export const isCrossTraining = sharedFacts.isCrossTraining as (run: { type?: string } | null | undefined) => boolean;

export type ReviewPromptState = { asks?: string[]; done?: "review" | "never" };

export type HealthAck = { v?: string | number; at?: string } | null;

export type SettingsState = Record<string, unknown> & {
  raceDate: string;
  goalSec: string | number;
  distanceKm: string | number;
  raceElevation: number;
  name: string;
  // Birth year (plain number, e.g. 1985 — deliberately not a full DOB, and no
  // gender). Age is derived at read time via runnerAge (src/utils/hr.ts) so it
  // never goes stale. Absent = unset.
  birthYear?: number;
  maxHR: number;
  restHR: number;
  onboarded: boolean;
  onboardStep: number;
  intent: Intent;
  healthAck: HealthAck;
  // One-time coach signposts, both seeded `false` when onboarding completes and
  // flipped to `true` once shown. Absent (every account that onboarded before
  // they existed) means "never show" on purpose: neither should surprise a
  // runner mid-training who already knows where the coach is.
  coachIntroSeen?: boolean;
  coachOverdueIntroSeen?: boolean;
  // The race field's Home intro: absent = not yet shown (deliberately reaches existing runners).
  raceFieldIntroSeen?: boolean;
  // The year whose in-review card on Home was opened, seen or dismissed; absent = never shown (reaches existing runners).
  yearStorySeen?: string;
  // The Garmin Connect announcement card: absent = not shown yet (only flagged accounts ever see it).
  garminIntroSeen?: boolean;
  feedbackIntroSeen?: boolean;
  // The Monday of the last week whose coach review was opened or declined.
  weeklyReviewSeen?: string;
  // The last coach signal on Home that was acted on or dismissed: its kind and the Monday of that week.
  coachSignalSeen?: { kind: string; week: string };
  // Set the first time this account goes on air; its other sessions hold a Realtime channel only then.
  liveShareUsed?: boolean;
  // Onboarded through "Let people follow my race": Home leads with the
  // race-day card instead of asking for a plan, until they build one.
  liveFirst?: boolean;
  // Whether the share link went out from onboarding or Home's race-day card.
  liveLinkSent?: boolean;
  // Race week's "who's following you?" prompt, for the latest race it was shown for: seen, sent from it, or declined.
  raceLinkAsk?: { key: string; outcome: "seen" | "sent" | "declined" };
  // The one-time race-first "What's next?" sheet after the race. Seeded `false`
  // on the live branch only, so it never reaches a runner who already has a plan.
  raceBridgeSeen?: boolean;
  // What the plan is for (plan.goal.kind mirror, for readers that only have
  // settings). Absent = a race plan; "block" and "open" have no raceDate.
  goalKind?: GoalKind;
  // Keep improving: what the blocks aim at, and the lighter (~2 easy runs a
  // week) variant. Absent = "healthy" / off.
  openTarget?: OpenTarget | undefined;
  lightPlan?: boolean;
  // The race key (utils/whatsNext.ts) the "What's next?" sheet was last
  // answered for, and the one the automatic start's Home notice was shown for.
  whatsNextFor?: string;
  autoStartNoticeFor?: string;
  // The recorder's audio-guidance preferences (AudioPrefs, read through
  // readAudioPrefs) and the last free run's "Today's run" setup (read through
  // readSpec). Both synced; docs/guided-workouts.md.
  audioGuide?: unknown;
  freeWorkout?: unknown;
  // The recorder's first-tempo walk-through. Absent counts as unseen, unlike
  // the coach signposts: it explains a behaviour change (guidance now talks by
  // default on tempo/intervals) to the runners who already had the recorder.
  guidanceTourSeen?: boolean;
  // Stretching: Home suggestions on/off, the player's voice, and the day of the last "Not today".
  stretchSuggest?: boolean;
  stretchVoice?: boolean;
  stretchDismissed?: string;
  // The runner's own reason for training, in their words (≤ WHY_MAX); played back in notifications.
  why?: string;
  // The raceDate ("" = no race) `why` was written for: src/utils/why.ts.
  whyFor?: string;
  // The morning-after-a-long-run notification (shells only). Absent = off; an explicit opt-in.
  stretchReminders?: boolean;
  // The sheet's "remind me tomorrow morning" offer was shown once; Settings keeps the switch.
  stretchReminderOffered?: boolean;
  // The Home review card: days it was seen, and the answer that ended it. Synced,
  // so a second device doesn't ask again; utils/storePrompts.ts.
  reviewPrompt?: ReviewPromptState | undefined;
  // True once this account has sent beta feedback: the pill drops its
  // label and collapses to an icon, because the word was recruitment.
  feedbackSent?: boolean;
  hrMethod: HrMethod;
  hrOptOut: boolean;
  // The generic "Train by heart rate?" sheet has been shown: it asks once, then the recorder's row stands in.
  hrSetupAsked?: boolean;
  // Opt-in preference (synced) for importing finished runs from a watch via
  // Health Connect (Garmin, Zepp/Amazfit etc.). Like hrMethod it's a *preference
  // only* — the per-device WATCH_HC_AUTH_KEY marker must also be present before
  // the native Health Connect bridge is touched on a given install.
  watchImport?: boolean;
  // Enable-flags for any later import providers (see src/imports/registry.ts);
  // Health Connect keeps its own watchImport key above.
  imports?: Record<string, boolean>;
  // Plan-session reminders (native shells only; docs/reminders.md). Preference
  // only, exactly like watchImport — the per-device SESSION_NOTIF_AUTH_KEY
  // marker must also be set before the notification bridge is touched. Absent
  // or false = off, which is what every web session sees.
  sessionReminders?: boolean | undefined;
  // "What do you run with?" (Settings → Integrations, onboarding): a preference only, it connects nothing.
  runsWith?: RunsWith;
  watchBrand?: WatchBrand | undefined;
  // One-time Home nudge to connect the watch they named: seeded false at onboarding only when they said "watch".
  watchConnectSeen?: boolean;
  // "HH:MM" local time the reminder fires at. Absent = 18:00.
  reminderTime?: string;
  // 0 = the morning of the session, 1 = the evening before. Absent = 1.
  reminderLeadDays?: 0 | 1;
  planSessions: PlanSessionInput[];
  // How the user configured their weekly availability on the Plan page. Metadata
  // only — planSessions stays the source of truth for buildPlan. "simple" means
  // the coach placed the days (availDays + availTime chosen); "custom" means the
  // user picked exact days/durations. Absent ⇒ infer "custom" from planSessions.
  availabilityMode?: "simple" | "custom";
  availDays?: number;
  availTime?: "short" | "med" | "long";
  targetEditionId?: string | null;
  // Training methodology style (see src/utils/planStyles.ts); absent = balanced.
  planStyle?: string;
  // Run/Walk style only: the LONGEST run interval the runner wants (seconds) and
  // the walk break beside it. The plan ramps up to runWalkRunSec and never past
  // it; absent = the 3 min / 1 min default. See docs/training-plan.md.
  runWalkRunSec?: number;
  runWalkWalkSec?: number;
  // UI language (synced preference; see src/i18n). Absent = device/browser
  // locale. The per-device rc_lang localStorage key covers pre-auth screens.
  language?: "en" | "es" | "fr";
  // Self-reported running volume from onboarding ("none" | "occasional" |
  // "regular" | "frequent") — the fitness signal before any runs are logged.
  trainingLevel?: string | null;
};

export type HrPending = { start: string | number; end: string | number; source: string };

// Structured session descriptor. English `desc` stays canonical (old clients, the coach);
// `sd` is rendered per-locale via renderSd (src/utils/sessionDesc.ts). Pace is NOT here:
// sentences read session.pace at render so a pace edit or locale switch can't desync.
// Stamped by buildPlan and the coach's sdFor; sessionDesc.test.ts proves both match `desc`.
export type SessionSd = {
  kind: "long" | "easy" | "recovery" | "tempo" | "intervals" | "runwalk" | "cross" | "crosswalk" | "crossActivity" | "race" | "raceday" | "checkpoint";
  activity?: "bike" | "elliptical" | "swim" | "rower"; // coach-converted cross-training
  variant?: string;      // sentence flavor within a kind (1:1 with the English templates)
  reps?: number;         // rep/set count
  repM?: number;         // rep length in metres (400 | 600 | 800 | 1000 | 3000)
  recover?: "90s" | "90sJog" | "1kmJog" | "jogs";
  offsetSec?: number;    // Hansons strength: "goal pace minus 10s"
  // Galloway ratio in seconds. Read through runwalkRatio (utils/sessionSteps.ts).
  runSec?: number;
  walkSec?: number;
  minutes?: number;      // lowfreq cross-training day budget
  km?: number;           // race / raceday / checkpoint sentence figures
  elevM?: number;
};

// Settings sub-pages (the hub's rows) — named here because views deep-link
// into them through the shared bag's openSettings.
// publicName is reached from Account, never listed in the hub.
export type SettingsPage = "account" | "integrations" | "training" | "help" | "publicName" | "sharedCards" | "premium" | "widget";

export type Run = Record<string, unknown> & {
  id?: string;
  date: string;
  type?: RunType | string;
  km: number;
  durationSec?: number;
  hr?: number | null | undefined;
  hrMax?: number | null | undefined;
  elevation?: number | null | undefined;
  effort?: number | null;
  notes?: string;
  source?: string;
  // Indoor/static cardio only (source:"indoor", or a hand-logged OTHER run):
  // which machine. Absent on runs — `type` already says what those were.
  activity?: RunActivity | undefined;
  routeId?: string;
  routeTmp?: string | undefined;
  routePending?: boolean;
  // A run_routes row holding ONLY a raw HR series (stats.hrSamples), no GPS: the watch-
  // import case. SEPARATE from routeId so History's "view route" button (gated on
  // routeId) never offers a blank map; RunDetailModal still fetches it for the HR chart.
  // deleteRun cascades it like routeId.
  hrRouteId?: string;
  hrPending?: HrPending | null | undefined;
  // The HealthKit twin of hrPending, deliberately SEPARATE: shipped Android builds' flushPendingHr
  // clears any hrPending whose source isn't "healthconnect", so an iOS marker stored there
  // would be destroyed through the synced blob by an old phone.
  hrPendingHk?: HrPending | null | undefined;
  // Fastest contiguous 1K/5K/10K/half/marathon in this run's GPS trace, in seconds, keyed
  // by BestEffortKey (src/utils/bestEfforts.ts). Extracted ONCE at save time. {} = measured,
  // covers no standard distance; absent = never measured (readers fall back to the
  // whole-run estimate via effortsFor()).
  bestEfforts?: Record<string, number> | undefined;
  // The premium coach's comment on this run (docs/coach-agent.md "Post-run debrief"), written by the app
  // when the debrief arrives. Plain text; never read by the coach, the safety detectors or any aggregate.
  debrief?: string;
  // Health Connect exercise-session id this run was imported from (source:"watch").
  // Used to dedupe repeated scans idempotently.
  hcId?: string;
  // Generic external id for other import providers (cloud APIs etc.) — same
  // dedupe role as hcId, one field per id-space so the two never collide.
  extId?: string;
  // The recording device as its vendor requires it attributed ("Garmin Forerunner 965"); cloud imports only.
  device?: string;
  // ISO start instant of the run, when known (GPS-tracked or watch-imported).
  // Powers time-overlap dedupe between phone-tracked and watch-imported runs.
  startedAt?: string;
  // ISO start of the broadcast this run published publicly (the cheers ledger key), and the last cheer count read
  // for it. Shown to the runner only; nothing server-side reads them (docs/cheers.md).
  liveStartedAt?: string;
  cheers?: number;
  wNum?: number;
  sId?: string;
};

export type PlanSession = Record<string, unknown> & {
  id: string;
  date: string;
  type: RunType | string;
  desc: string;
  sd?: SessionSd;
  km: number | string;
  pace: number;
  done?: boolean;
  skipped?: boolean;
  runId?: string | null;
  editionId?: string | null;
};

// A specific plan session handed to the coach chat so it opens "about this run"
// (the session's week + full session row). CoachChat derives both the localized
// display strings and the canonical-English context prefix from it.
export type CoachSessionContext = { session: PlanSession; weekNumber: number };

// Identity of the session a coach chat was opened about — what decides whether a
// retained conversation is the same one the runner is re-opening.
export function coachSessionKey(ctx?: CoachSessionContext | null): string | null {
  return ctx ? `${ctx.weekNumber}:${ctx.session.id}` : null;
}

// Which affordance opened the coach chat. Analytics only (`coach_opened`) — it
// never changes what the coach is told. Pass one at every call site so the
// entry points stay comparable; "other" is the defensive fallback for a bare
// `onClick={openCoach}` wiring that hands us a click event instead.
export type CoachSource = "header" | "dashboard" | "plan_session" | "change_plan" | "settings" | "recovery" | "weekly_review" | "signal" | "other";

export type PlanWeek = Record<string, unknown> & {
  weekNumber: number;
  startDate?: string;
  phase?: string;
  sessions: PlanSession[];
};

// What a plan is for. Absent = "race" (every plan written before goals existed);
// goalKind (utils/recovery.ts) is the one reader. docs/training-plan.md.
export type GoalKind = "race" | "block" | "open";
export type OpenTarget = "faster" | "further" | "healthy";
export type PaceSource = "goal" | "anchor" | "suggested";
// kind block = a fitness runner's first blocks, open = "Keep improving": one
// engine, different copy. startDate is the Monday block 1 began.
export type PlanGoal = {
  kind: GoalKind;
  target?: OpenTarget;
  distanceKm?: number;
  light?: boolean;
  blockWeeks?: number;
  startDate?: string;
  paceSource?: PaceSource;
  // The race key an automatic start was made for (utils/planAutomation.ts).
  autoFor?: string;
  // The last day the plan was extended through (idempotence stamp).
  extendedThrough?: string;
} & Record<string, unknown>;
// A recovery window after a race: easy-only through `until` (inclusive).
// Build-time facts like raceDate, never derived from the clock.
export type RecoveryWindow = { race: string; km: number; until: string };

export type Plan = Record<string, unknown> & {
  goal?: PlanGoal;
  // Written by buildPlan's opts.recovery when it appends the tail after race day.
  recovery?: RecoveryWindow;
  // Written when a new plan opens inside the previous race's recovery.
  openedAfter?: RecoveryWindow;
  raceDate?: unknown;
  goalSec?: unknown;
  distanceKm?: unknown;
  raceElevation?: number;
  targetPace?: number;
  racePace?: number;
  longRunPeakKm?: number;
  // The long run buildPlan would start this runner on; absent on plans built before it.
  startLongKm?: number;
  planSessions?: PlanSessionInput[];
  // Methodology style the plan was built with; absent on pre-styles plans.
  style?: string;
  // Present only when the build-up breaks the ramp rule (src/utils/horizon.ts).
  horizon?: HorizonCheck;
  weeks: PlanWeek[];
};

export type PlanPrefill = {
  raceDate: string;
  distanceKm: number;
  raceElevation: number;
  editionId: string;
  label: string;
  goalSec?: number | null;
};

// A suggested LOOP route from the "Find a route" finder. NOT a recorded trace: never
// touches run_routes / routeId, holds no timestamps, and lives in ephemeral client memory
// until dismissal. A starred favourite is copied into saved_routes (src/savedRoutes.ts).
export type SuggestedRoute = {
  id: string;                                 // local nonce, e.g. "sr" + seed
  points: [number, number, number | null][];  // [lat, lng, altM|null]
  km: number;                                 // measured via distanceKm()
  elevation: number;                          // measured via elevGainM()
  // i18n key SUFFIX for the one-line character ("mostlyPaths" | "mixed" |
  // "mostlyStreets"), resolved at render as t("routeFinder.character."+character).
  character?: string;
  // Scoring metadata (Phase 2), attached client-side; absent until scored.
  lengthErrorPct?: number;                    // |measured-target| / target, 0..1+
  overlapPct?: number;                        // self-overlap fraction, 0..1
};

export type RunPatch = Partial<Run>;
export type PlanProgress = Pick<PlanSession, "done" | "skipped" | "runId">;

export type RouteBackup = Record<string, unknown>;
export type UserContextState = { notes: string; lastLimitNoticeAt?: string | null };

export type ParticipationStatus = "wishlist" | "done" | "skipped" | string;

export type Participation = Record<string, unknown> & {
  editionId?: string | null;
  raceId?: string | null | undefined;
  label?: string;
  raceDate?: string;
  distanceKm?: number;
  status?: ParticipationStatus;
  inPlan?: boolean;
  timeSec?: number | null | undefined;
  runId?: string | null | undefined;
  source?: string | undefined;
  notes?: string;
  // The runner's goal finish time for this race; the training target's own goal stays settings.goalSec.
  goalSec?: number | null;
};

export type RacesState = Record<string, unknown> & {
  participations: Participation[];
  seenBadges: string[] | null;
  ackVerified?: string[];
  // editionId → catalogue date the user chose to keep their own date over.
  dateAcks?: Record<string, string>;
};

export type CatalogueEdition = Record<string, unknown> & {
  id: string;
  date: string;
  distanceKm: number;
  elevation?: number | undefined;
  createdBy?: string | null | undefined;
  verified?: boolean | undefined;
};

export type CatalogueRace = Record<string, unknown> & {
  id: string;
  slug?: string | undefined;
  name: string;
  city?: string | null | undefined;
  country?: string | null | undefined;
  lat?: number | null | undefined;
  lng?: number | null | undefined;
  distances?: number[] | undefined;
  url?: string | null | undefined;
  createdBy?: string | null | undefined;
  verified?: boolean | undefined;
  terrain?: "road" | "trail" | null | undefined;
  // Set on a search result only, from the coarse Near me point.
  distKm?: number | null | undefined;
  editions: CatalogueEdition[];
};

export type JoinedEdition = CatalogueRace & {
  raceId: string;
  edition: CatalogueEdition;
};

export type RaceCandidate = { editionId?: string | null; date?: string; distanceKm?: string | number };

export type ToastAction = { label: string; onClick: () => void };
// Transient "these runs just changed" marker used to scroll to and highlight
// specific runs in the History list (async HR relink, watch import). `label` is
// the already-translated pill text ("New", "❤ added"). Cleared on a timeout.
export type RunHighlight = { ids: string[]; label: string };
// `id` monotonically increments per showToast call so back-to-back toasts remount
// (via `key`) and re-run the enter animation instead of silently swapping text.
export type ToastState = { id: number; msg: string; type: string; action?: ToastAction | undefined };
