# The retention loop: overdue sessions and training reminders

Why the app tells you a session is still open, and how it pings you before the
next one. Read this before touching `src/utils/overdue.ts`,
`src/utils/sessionReminders.ts`, `src/notify/sessionReminders.ts`, or the
reminder copy.

## The problem this exists to solve

Measured on production (Supabase + PostHog, 2026-08-07): **17 of 19 users
generated a training plan, 9 ever logged a run, 4 logged three or more.** Average
active lifespan was 4.3 days, and of the 11 users who had a full 14-day window to
stick around, 3 were still active after a week.

Activation was never the problem; week-one retention was. And the app had
nothing to help:

- Nothing ever reached a user who was not already holding the app open. No
  scheduled notification, no calendar export, no digest.
- Worse, `Dashboard.tsx` filtered its next-session card to `date >= today`, so a
  session missed yesterday *silently vanished*. The card skipped to the next
  future session and the plan quietly drifted out of sync with reality.

Two halves, therefore: make the app honest about what you missed (universal),
and give it a way to call you back (native).

## Part A — Overdue sessions

**Overdue is derived, never stored.** `PlanSession` carries `done` / `skipped`
and nothing else, so a plan rebuild or a coach edit can never leave a stale
`missed` flag behind. `src/utils/overdue.ts` is the only definition:

- `overdueSessions(plan, today)` — untouched sessions dated before today and
  no older than `OVERDUE_LOOKBACK_DAYS` (14), **most recent first** (the
  freshest miss is the one worth acting on). Returns everything in the window;
  capping the count is the caller's job. The floor exists because a rebuild
  now keeps up to 8 elapsed weeks in the plan
  (`docs/training-plan.md`) — without it every session from every retained
  week would read as "still open" forever. Two weeks is the window where
  "still open" is still true; past that the plan has moved on. The coach's
  context window is sized to match (`docs/coach-agent.md`), so the coach can
  always see a session the app is still showing the runner as open.
  A RACE session is never overdue, and once the main race has passed neither is
  any session dated on or before it (`mainRace`, `docs/training-plan.md`): the
  post-race debrief owns that moment, not the backlog. The recovery sessions
  *after* the race are ordinary plan sessions: they appear here, in
  `nextSession` and in the reminder schedule like any other.
- `nextSession(plan, today)` — the soonest untouched session from today onward.
  Extracted from Dashboard so the two selectors are tested against each other:
  a session must never appear in both.
- `overdueByWeek(plan, today)` — per-week counts, used by PlanView's collapsed
  past-week headers. PlanView must NOT recompute this inline: an inline
  "untouched sessions in an ended week" count and this one disagree about the
  current week, which is exactly the kind of drift a single definition exists
  to prevent.

**Surfaces.** Dashboard renders an overdue card above the next-session card,
showing at most `OVERDUE_SHOWN` (3) rows plus an "N more" link into the plan — a
runner returning after a month must not be met with a wall of guilt. Each row
offers Done / Skip; the card offers one "Adjust my plan" button into the coach,
which already handles "I missed the whole week" through propose-and-confirm.
PlanView badges any past week that still holds untouched sessions.

**Copy stance, and it is load-bearing.** `src/utils/badges.ts` deliberately
avoids streaks ("never a fragile 'don't break the chain' streak"). The overdue
surfaces hold the same line: amber, never red; "still open", never "missed";
the framing is *adjust the plan*, not *you failed*. A guilt mechanic would buy
a week of compliance and cost the user.

## Part B — Scheduled local notifications (native shells only)

Web gets nothing here, and the card is **absent** rather than disabled — there is
nothing a browser user could do with it. Native reach is roughly 10 of 25 users
today; that limitation is understood and accepted for v1.

### The ladder, runs left, tips and check-ins

Designed in `docs/motivation.md` (Part 2); the rules live in
`reminderSchedule`:

- **The ladder.** Each session gets a rung from how many current-build
  sessions before it went untouched with no run logged since: normal, then
  (from `SMALL_ASK_AFTER`) "just 15 minutes", then one `drift` check-in (at
  `CHECKIN_AFTER`, or two idle weeks once a smaller ask has gone out) that
  opens `ChangePlanSheet`, then nothing. The check-in belongs to the one
  session where the threshold is first crossed.
- **The future is assumed untouched, except for importers.** The schedule is
  written ahead as if no session will be answered; opening the app rebuilds it.
  A runner whose runs arrive by import (`ctx.imports`: a watch, Health
  Connect, a file) can train for weeks without opening it, so for them only
  sessions already in the past count, and future ones never escalate.
- **What resets it**, all derived: a done session, a skipped one once its day
  has come (skipping ahead is not activity), a logged run on or after a
  session's date (`ctx.runs`), and a rebuild (carried sessions are `past-`
  prefixed, which after a mid-week rebuild includes the rest of that week).
- **What is never counted**: sessions before `ctx.since`, the one piece of
  state, per device (`REMINDER_LADDER_SINCE_KEY`). It is set to today by the
  first sync that can deliver on a device (so an update or a second phone
  never starts a runner in silence; it is dropped while reminders are off or
  the OS grant is gone, and at sign-out), by turning reminders on, and by
  tapping a check-in (opening it
  is an answer, whatever the runner then changes).
- **Quiet is quiet**: the race's own reminder and "what's next" are not sent
  into it. The one exception is a `race` check-in `RACE_CHECKIN_DAYS` before
  the main race, when the reminders were quiet or on the drift check-in by
  then. Settings' card says "Paused" rather than "nothing planned".
- **Runs left** (`src/utils/runsLeft.ts`, the one definition, also Home's race
  card): untouched training runs up to the main race, shown from
  `RUNS_LEFT_WINDOW_DAYS` out. The title carries the count but never the
  race's name (it truncates in every language); the name, when short, is in
  "still time" and the race check-in's title only. Cross-training is not
  counted.
- **The tip**: one line on evening-before reminders, picked by session id so a
  re-sync never changes it. It sits in the expanded text, and also in `body`
  where the platform shows nothing else (`ctx.bodyOnly`, iOS).
- The effect's key carries the newest run's date, the race's name and whether
  the runner imports, so a logged run re-syncs the schedule.

A runner who never starts therefore has six session notifications and one
check-in pending (plus a possible race check-in), not 32; `MAX_PENDING`
still caps an active runner's long plan.

### The runner's reason

`why` arrives through `ReminderContext` (`docs/motivation.md`, Part 4). It is
`whyNow(settings)` (`src/utils/why.ts`): the reason asked beside the goal by
`WhyField`, while the goal it was written for (`settings.whyFor`, a race date
or `""`) still stands. It is quoted back only where training has slipped: the
smaller ask and the drift and race check-ins, in `body` as well as the
expanded text, since iOS shows only `body`.

A grant arriving on this device (`REMINDER_GRANT_EVENT`) re-runs both syncs:
with the preference already on, nothing else would change.

### One non-session reminder: what's next

`reminderSchedule` appends one entry, id `reminderId("whatsnext:" + race date)`,
for a plan that carries a recovery (`plan.recovery.until`): the day after the last easy day at the
reminder time, whatever the lead (the evening before, Home still shows the
recovery, so a tap would find nothing to answer), only when reminders are on and the time is still ahead. It lives on
the plan that carries the recovery, so answering "what's next" with a new plan
drops it on the next sync; "Not now" leaves it, which is fine for a one-off.
Copy: `reminders.notif.whatsNext*`.

### The split: pure math, thin bridge

- `src/utils/sessionReminders.ts` — everything that can be got wrong, device-free
  and unit-tested. `reminderSchedule(plan, prefs, now, ctx)` returns the full
  pending set, soonest first.
- `src/notify/sessionReminders.ts` — talks to the OS and nothing else. Mirrors
  `src/geo/notifications.ts`: native-gated, never throws, never blocks the app.
- `src/notify/kinds.ts` — the notification kinds (`docs/motivation.md`): each
  has its own Android channel and its own `extra.kind` tag. Session reminders
  are `session`; the "what's next" entry is a `checkin`, so muting reminders in
  system settings leaves it alone. A channel is created only when something is
  scheduled on it. Channel ids are permanent: never rename or reuse one.
- `src/notify/taps.ts` — a tap on one of ours (`notifTap`, pure) switches to
  Home, where the session or the "what's next" sheet is waiting. A drift or race
  check-in opens Change my plan and restarts the ladder; a stretching tap opens
  the stretch sheet. A tab switch
  only, never `goHome`: its `dismissAll` would close an open sheet, and closing
  "what's next" answers it "later" for good. Nothing happens over a recording
  or while any overlay is open (`hasDismissable`). The plugin retains a cold-start tap until the listener
  registers, which `RunningCoach` does only once the store has loaded.

### Contracts worth not breaking

- **`MAX_PENDING = 32`.** iOS keeps at most **64** pending local notifications
  and silently drops the rest; a 12-week plan carries ~48 sessions. Half the
  budget leaves headroom, and since the set is re-synced on every plan change the
  tail is never far away.
- **`reminderId(sessionId)` must stay stable across launches.** Cancelling a
  reminder means re-deriving the same id later. It is a djb2-style hash folded
  into a positive 31-bit int because Android notification ids are Java ints.
  Collisions are possible in principle and harmless in practice — the worst case
  is one reminder replacing another, and the next sync restores it.
- **Cancel-then-schedule, never a diff.** A full replace is the only version that
  cannot leave a reminder behind for a session that was rebuilt, completed or
  deleted. It is only atomic against *itself*, so syncs are **serialised through
  a module-level promise chain**: two overlapping calls (marking a session done
  while a plan edit is in flight) could otherwise interleave as cancel-A,
  cancel-B, schedule-B, schedule-A, and the older call's schedule would reinstate
  a reminder for a session already done.
- **Scheduling is inexact on purpose.** A training reminder does not need minute
  precision, and `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` invite a Play policy
  review for no benefit. The plugin (8.3+) defaults to exact and, on Android
  12+, opens the system "Alarms & reminders" screen from `schedule()` when the
  app may not use them: every notification we schedule sets
  `isExactNotification: false`. Its manifest merges in `SCHEDULE_EXACT_ALARM`
  (unused by us), `RECEIVE_BOOT_COMPLETED`, which restores reminders after a
  reboot, plus `POST_NOTIFICATIONS` and `WAKE_LOCK`.

### What a reminder shows

The collapsed line is type · distance · expected time (`estMin`, the same
`~48 min` the Dashboard card shows); the expanded `largeBody` adds the session
sentence. Distance/time drop out when `km` is 0 (cross-training). Android's
small icon is `drawable/ic_stat_notify`, a white silhouette of the launcher mark
(the status bar renders alpha only); without it the plugin falls back to the
system "i" icon. It is only ever named from JS, so `res/raw/keep.xml` pins it
against `shrinkResources` — without that the release APK strips it and the "i"
comes back (the debug build, unshrunk, looks fine). The live-run, indoor and
guided-workout notifications use the same drawable.

### The one rescheduling seam

`plan` is mutated from six places in `src/RunningCoach.tsx` (boot, `savePlan`,
`applyCoachPlan`, `toggleSess`, `skipSess`, restore). Rather than call the sync
from each — where the seventh would be forgotten — a **single effect** keyed on
`[plan, reminderKey]` (plus the grant, check-in-answered and loading signals)
derives the schedule.

This does not violate the no-setState-in-effects rule: syncing an *external*
system is exactly what an effect is for, and no state is set. `reminderKey` is
the serialized prefs and what else the text depends on (the newest run's date,
the race's name, whether the runner imports, their reason) **plus
`i18n.language`** — the notification text is baked by
`t()` at schedule time, so without the language in the key up to 32 pending
reminders would keep the language they were written in after a switch.

**The effect must stay gated on `loading`, and that guard is load-bearing.**
`App.tsx` gating on `storeReady` is not enough: `RunningCoach` hydrates its own
state in an effect, so the first commit has `plan === null` and the hardcoded
default settings. An unguarded run therefore takes the disabled branch and
**cancels every pending reminder on any launch**, with restoration depending on a
second run that is not guaranteed (killed or backgrounded before boot resolves,
or a bridge error the sync deliberately swallows). This is the same hazard
`CLAUDE.md` documents for the store: an unpopulated state must never become a
destructive write.

### Preference vs per-device grant

The usual doctrine (identical to `watchImport` / `hrMethod`):

| | Where | Key |
|---|---|---|
| Wants reminders, at what time, how far ahead | **Synced** (`app_state`) | `settings.sessionReminders` / `reminderTime` / `reminderLeadDays` |
| This install has the OS grant | **Per-device** | `SESSION_NOTIF_AUTH_KEY` |
| This install has shown the disclosure | **Per-device** | `SESSION_NOTIF_DISCLOSED_KEY` |

Enabling on a second phone re-runs the disclosure and the OS prompt there. A
preference synced from another device says nothing about a permission on this
one, so both the UI and the bridge gate on the grant — and the grant itself is
re-read from the OS (`refreshReminderGrant`) rather than trusted from the
localStorage cache, which goes stale the moment the runner revokes notifications
in system settings.

Android reuses the `POST_NOTIFICATIONS` path already built for the run-recording
notification (`requestRunNotifications` in `src/geo/notifications.ts`, backed by
the local `RunPermissions` plugin). iOS prompts through the plugin and needs **no
new entitlement** — local notifications are OS-scheduled, so `App.entitlements`
and `UIBackgroundModes` are untouched and the iOS 15 floor is unaffected.

### Turning them off

Three independent routes, none of which can strand a pending reminder:

1. **The in-app toggle** (Training Profile). Flipping it off writes
   `sessionReminders: false`, which changes `reminderKey`, which fires the sync,
   which cancels everything pending. One tap, no OS round-trip, and no
   permission re-prompt on the way out.

   The toggle renders `prefs.enabled && granted`, never the preference alone.
   The preference is synced, so it arrives **true** on a freshly installed second
   phone where no grant exists and nothing is scheduled; showing "on" there would
   offer only "turn off" and leave no route to the permission prompt, under a
   card promising a reminder that could never fire.
2. **The OS.** Reminders go out on their own Android channel
   (`session-reminders`, "Training reminders"), deliberately *not* the
   run-recording notification's channel — so muting them in system settings
   silences reminders only and leaves the live-run notification intact. On iOS
   the app-level notification switch does the same. The card reads the channel
   back (`channelMuted`): a muted channel keeps the switch on (it can still turn the preference off) with a line
   saying where to turn it back on, since the app cannot unmute it.
3. **Revoking the OS permission.** Every sync calls `refreshReminderGrant()`,
   which asks `LocalNotifications.checkPermissions()` and re-caches the answer,
   so the next sync after a revoke tears the schedule down. The localStorage
   marker is a first-paint cache only — trusting it would leave the app
   "scheduling" into a permission it no longer holds.

Cancellation is **scoped to our own notifications**: every reminder carries
its kind's tag in `extra.kind` and `cancelKinds()` filters on it, so turning
reminders off never clears something another feature scheduled. All three routes
are covered in `src/notify/sessionReminders.test.ts` and
`src/components/SessionRemindersCard.test.tsx`.

UI lives on the **Training Profile** settings sub-page
(`src/components/SessionRemindersCard.tsx`, the "Notifications" card: one row
per kind), next to HR zones and coach memory, because it is training behaviour
rather than an account setting.

It is also offered **once, where the plan has just been built**: a row on the
onboarding summary of the plan branches (`OnboardingReminderRow`), shells only,
off until the runner turns it on. It runs the same path as the card
(`useSessionReminders`: the disclosure primer, then the OS permission, then
`settings.sessionReminders`), and declining leaves it off with no further ask.
The live branch builds no plan and never shows it. `session_reminders_toggled`
carries `from` to tell the two doors apart.

## Measuring whether any of this worked

The feature exists to move two numbers, both already in PostHog:

1. `plan_generated` → `run_logged` conversion (was 17 → 9).
2. Share of users still active 7+ days after their first event (was 3 of 11,
   restricted to users with a full window — always correct for right-censoring
   before comparing).

`overdue_shown` / `overdue_resolved` (`docs/telemetry.md`) say whether the
backlog is being resolved or just displayed. If overdue cards are shown and never
resolved, the card is nagging rather than helping and the copy needs rethinking,
not amplifying.

## Rules summarised in CLAUDE.md

**Overdue plan sessions are derived, never stored** — `overdueSessions` /
`nextSession` (`src/utils/overdue.ts`) are the one definition, and a session
must never appear in both. Copy stays forgiving ("still open", amber, never
red): the anti-streak stance in `badges.ts` applies to every surface that
mentions a missed session. Session reminders schedule through the pure
`reminderSchedule` (`src/utils/sessionReminders.ts`) and one effect in
`RunningCoach.tsx` — never per plan-mutation site, and never with exact
alarms. Detail: `docs/reminders.md`.
