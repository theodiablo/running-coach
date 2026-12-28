# Motivation: notifications that help a runner start, and keep going

**Status: Parts 1 to 4 are built (`docs/reminders.md` and `docs/stretching.md`
hold how); Part 5 was built, reviewed and taken out (its section says why);
"Later" is design only.** Shipped in v2.0.32. The open questions were decided
by the maintainer on 2026-12-21; each is marked **Decided** where it sits.
Where the build departed from the first design, the text below says what
shipped.

## Why

Feedback from a beta runner (Dec 2026), training for a race with session
reminders on:

- The reminders help "about 5%", but he has not run yet.
- A countdown would help more: "30 days to go", or better, "10 run opportunities
  left" (counting only the days he said he can run).
- "You want 2h, but at this pace of training you'll do 3h."
- Practical help the night before: plan the route, free up the time, put the
  clothes out.
- Training is hard; a good personal trainer knows your situation and adapts the
  encouragement and the practical help to it.

Before this work a reminder stated *what* the session was ("Training tomorrow ·
Easy · 5 km · ~32 min") and nothing else. It was the same message whether the
runner had done every session or ignored the last ten, a tap only opened the
app, and every notification we sent shared one switch.

**The runner this must work for has a plan, reminders on, and zero runs.** A
design that only improves the message for someone already running misses him:
a projection needs runs he does not have, and a countdown alone just counts
down. So the centre of this doc is what a reminder does when it is being
ignored, not how it reads when it is working.

The numbers this targets are the ones in `docs/reminders.md`: `plan_generated`
→ `run_logged`, and 7-day activity. With about 10 active runners a week nothing
here can be A/B tested; success is those two numbers moving and the runners who
asked telling us it helped.

## What stays true (the constraints)

- **No guilt.** `docs/reminders.md`'s stance holds: amber, never red; "still
  open", never "missed"; no streaks. Every line must read well to the runner who
  is skipping, because that is who sees it.
- **An ignored notification is a cost.** Each one teaches the runner to ignore
  the next. Sending fewer, and going quiet, are features.
- **Everything is local.** Notifications are scheduled on-device from the plan
  and the run log. No server push, no model call.
- **The runner owns what the app knows about them**: stored in their own blob,
  visible and editable, written only on their tap.
- **Stretching copy claims only what `docs/stretching.md` allows**: it feels
  good, range of motion, a calm finish. Never "recover faster", "less sore" or
  "prevents injury".
- **No health labels in this round** (see "Later").

## Part 1: notification kinds

One kind per purpose, each with its own switch, so a runner can keep the ones
that help and mute the rest.

| Kind | What it carries | Android channel (id · name · importance) | Default |
|---|---|---|---|
| Training reminders | the nudge before a planned session (Part 2) | `session-reminders` · "Training reminders" · default (exists today) | as today: off until turned on |
| Plan check-ins | rare, plan-level: "your plan has drifted", "the race is in two weeks", "what's next" after recovery | `plan-checkins` · "Plan check-ins" · default | follows Training reminders |
| Stretching | after a long run (Part 3) | `stretching` · "Stretching" · low (silent) | off until turned on |

The live-run, indoor and guided-workout notifications are ongoing-activity
notifications on their own channels and are not part of this.

**How the switches work**

- **In-app switches are the one truth on both platforms.** iOS has no channels,
  only one switch per app, so the choice has to live in the app. One
  "Notifications" card in Settings → Training profile replaces today's
  reminders card: a switch for Training reminders (with the reminder time and
  lead under it) and one for Stretching. Plan check-ins have no switch of
  their own; the card says they follow Training reminders.
- **Android channels are a second, OS-level mute.** A runner who mutes
  "Stretching" in system settings silences it without opening the app. A switch
  shows on when the preference and the OS grant are both on (`docs/reminders.md`,
  "Turning them off"); a muted channel adds a line saying so, and the switch
  can still turn the preference off. The plugin's `listChannels` reads the live channel, so a
  user-blocked one reports importance 0 (`channelMuted`).
- **Preference synced, grant per device**, unchanged: `settings.sessionReminders`
  stays; new `settings.stretchReminders`. Plan check-ins have no separate
  preference in v1 (they exist only as part of the reminder ladder); the
  Android channel is their mute.
- **One permission prompt.** The OS grant covers every kind. Turning any kind on
  runs the existing primer + prompt (`useSessionReminders`, generalised).
- **Two syncs.** Training reminders and check-ins are one plan-derived sync
  (a check-in takes the place of a reminder); stretching has its own. Each
  cancels only its own kinds (`extra.kind`), so turning stretching off never
  touches a pending reminder, and the reverse.
- **Budget.** iOS keeps 64 pending. Training reminders and check-ins share
  `MAX_PENDING = 32`; stretching adds one.

**Channel ids are permanent.** Android never lets an app change a channel's
importance after creation, and a deleted channel shows up in system settings as
deleted. So the list above is deliberately short, and "what's next" moves from
the reminders channel to check-ins simply by being scheduled there.

**A tap goes somewhere.** One listener routes by kind: a training reminder and
"what's next" land on Home, where the next session or the sheet is waiting; the
drift and race check-ins open `ChangePlanSheet`; stretching opens the routine.
A tap does nothing beyond opening the app while the recorder or any sheet is
open. Not built: putting the reminded session itself in front (`sessionId` is
stamped on the notification for it).

**Not in v1:** buttons on the notification itself ("Move to tomorrow"). Needs a
check of what the plugin can do without opening the app on both platforms.

A fourth kind, "Friends" (race group, cheers), is likely later. Named here only
so the list is designed with it in mind; nothing schedules it.

## Part 2: training reminders that notice

### 2a. The ladder

The reminder changes with how many planned sessions in a row have gone
untouched (neither done nor skipped) with no run logged since.

| Sessions in a row untouched | What is sent | Kind |
|---|---|---|
| 0–2 | the normal reminder (2b–2d) | Training reminders |
| 3–5 | **a smaller ask**: "Tomorrow: just 15 minutes. It still counts." plus the runner's own reason (Part 4), or "still time" (2c) when they gave none; the expanded text carries both | Training reminders |
| 6, or 14 days without a run once the smaller ask has gone out | **one check-in**, instead of that reminder: "Still your plan. Two taps to fit it to where you are now." (reworded from "Your plan has moved on without you": "without you" read as a reproach) Opens `ChangePlanSheet` | Plan check-ins |
| after the check-in | **quiet.** No more reminders until the runner does something: logs a run, marks a session, rebuilds the plan, or opens the check-in | none |

- A session marked **skipped** is not untouched: the runner answered.
- "Changes the plan" means a rebuild (goal, availability, style): it is what the
  check-in opens, and the only plan change the schedule can see without storing
  anything. Moving one session by hand does not reset the ladder.
- Sessions from before reminders could reach the runner are never counted:
  turning reminders on, installing this version, or opening a check-in starts
  the count from that day (`docs/reminders.md`).
- Runners whose runs arrive by import are not assumed idle while the app is
  closed.
- Quiet also silences the race's own reminder and "what's next".
- **It works offline.** The whole schedule is written ahead
  (up to 32 reminders). Each future reminder is written *assuming the sessions
  before it stay untouched*: if the runner does run, they open the app, the
  schedule is rebuilt and the ladder resets. If they don't, the notifications
  already on the phone walk down the ladder and stop by themselves.
- The stage is derived from the plan, the run log and the date in
  `reminderSchedule`. The one stored thing is per device: the day the count
  starts (above), so two phones can sit on different rungs for a while.
- The smaller ask is copy only. It does not edit the session: a 15-minute run
  can be logged against it with "I did it" as today.
- "Just 15 minutes" is a floor we can honestly offer for any running session;
  cross-training sessions keep the normal reminder.

**Decided:** the thresholds are 3 sessions, 6 sessions, 14 days. A runner who
never starts, at 3 sessions a week, gets about two weeks of pings, then one
check-in, then silence.

**Decided:** quiet has one exception. A last check-in fires two weeks before
race day ("San Sebastián is in two weeks. Want a plan for the time left?"),
exactly once, because the date is the one thing that changes while the app is
closed. Only when the reminders were quiet, or on the drift check-in, by that
day.

### 2b. Runs left before the race

- **Number:** untouched running sessions from the reminded one up to the race,
  not counting the race itself or cross-training. Derived from the plan, so it counts only days the
  runner said they can train.
- **When:** a plan with a main race (`mainRace(plan)`) within
  **8 weeks**. Open/block plans never show it.
- **Where:** the reminder title ("Run tomorrow · 10 to race day"; the last
  one: "Tomorrow · last run before race day"), **and Home**, under the
  existing "days to go" ("10 runs left"), so web runners get it too. One
  helper, both surfaces. The title never carries the race's name: it truncated
  in every language. The name (trailing year stripped, 20 characters or
  fewer) appears only in "still time" and in the race check-in's title.

**Decided:** 8 weeks.

### 2c. "Still time"

On the smaller-ask rung, the countdown is reframed so it does not read as a
reproach: "Start now and you still get 9 runs in before San Sebastián."
It is a count, not a promise: the app has no credible model of whether 9 runs
are *enough* for a goal, so it never says so. When the plan no longer fits, the
answer is the check-in into `ChangePlanSheet`, where a rebuild already flags a
steep plan honestly (`plan.horizon`).

### 2d. One practical tip (the night before)

- Only on evening-before reminders: in the expanded body on Android, and on a
  second line of the short body on iOS, which shows nothing else.
- A small pool, rotated deterministically by session id (stable across
  re-syncs): lay your kit out tonight; pick your route now; block the time in
  your calendar; tell someone you're running tomorrow. Long runs: plan water
  and a loop past home. Intervals/Tempo: find a flat stretch.
- Plain text. No link into the route finder: it is premium, and a free runner
  must not hit a locked door (`docs/monetization.md`).

## Part 3: stretching after a long run

The cool-down already opens by itself when a recorded run is saved, and Home
suggests recovery mobility the day after a long run (`docs/stretching.md`). The
second one only exists if the runner opens the app. That is the gap.

- **Trigger: a run that happened, never a planned one.** When a saved run makes
  tomorrow a recovery-mobility day by `stretchSuggest`'s own rule (a long run,
  a race, or 90+ minutes), one notification is scheduled for the next morning.
  The rule stays in `src/utils/stretchSuggest.ts`; the notification never has
  its own.
- **Dropped when it no longer applies**, on any sync: a stretch was logged, the
  runner said "Not today", a hard session is planned that day, or the switch is
  off (`settings.stretchReminders`, and the existing `settings.stretchSuggest`
  off turns this off too).
- **At most one per qualifying run**, and never the same day as the run: the
  cool-down sheet already owns that moment.
- **Copy:** "Recovery mobility · 8 min" / "Yesterday's long run is still in
  your legs. A few easy moves feel good." (a race has its own line). Tap opens
  the routine. Nothing about soreness,
  recovery speed or injuries.
- **Turning it on:** off by default; offered once per account, in context, on
  the stretch sheet after a recorded long run ("Remind me tomorrow morning"),
  and always available in the Notifications card. An imported run never opens
  that sheet, so watch runners find it in Settings. Turning it on turns
  stretching suggestions back on, since it follows them.

**Decided:** 08:30 local, fixed, not the training-reminder time (which is
usually an evening). A setting only if someone asks.

**Decided:** no same-evening nudge when the cool-down was closed without
stretching. The runner just declined it on screen.

## Part 4: the runner's own reason

One optional line, asked where the goal is set: **"Why this race?"** (race
plans) or **"Why are you training?"** (open plans). Played back when it matters
most: on the smaller-ask rung and the check-in ("You said: finish with my
brother").

- `settings.why?: string`, ≤ 80 characters, editable wherever the goal is, and
  saved even when the runner keeps the plan as it is.
- It belongs to the goal it was written for (`settings.whyFor`): a new race,
  or no race, stops it being quoted until the runner writes one again. A date
  move of the same race (by the runner or the organiser) carries it.
- An optional field on onboarding's goal step (the race goal, or "Your
  training" without a race) and in plan setup, not a new onboarding step.
- It is not quoted once the race it was written for has been run.
- The field says where it shows: "We'll remind you of this when training gets
  hard. It appears in your notifications." (in a browser: "If you use the
  phone app, …")
- **Decided:** it is not sent to the coach in v1. It lives in the runner's own
  synced settings (`app_state`), like the rest of them. Adding it to the
  coach's context (as untrusted runner-provided text, like Coach memory) is a
  later call.

## Part 5: where the training is heading (not built)

The idea: the projection against the goal on a reminder ("Current estimate
2:14, goal 2:00. 9 runs to close the gap."), for runners with the runs to
support it. A first version was built on Stats' models and removed after
review, because a reminder is a bad place for this number:

- **It is baked days ahead.** A break, or a run logged since, leaves "On
  course" on the lock screen when Stats no longer says so.
- **The models are noisy at this grain.** One hard run or one heart-rate spike
  read as "gained 28 min this month", then the line vanished or flipped.
- **A beginner's estimate barely moves**, so the same gap repeated on every
  reminder for weeks, and "N runs to close the gap" promised what the plan
  cannot.
- **iOS shows only the collapsed line**, where there is no room for it.

**Decided (maintainer, 2026-12-22):** it stays out. If it comes back it belongs on a screen that is computed when it is read
(Home's race card, beside runs left), with the positive-only rule kept: a gain
or "on course", never a bare finish time, never a promise about closing a gap.

## Later (designed in outline, not scheduled)

- **"What gets in the way" checklist.** A slim list (3–4 items) where every item
  changes the *plan or the ladder*, not only tip text: short on time (offer
  shorter sessions through `ChangePlanSheet`), changing schedule (offer moving
  days), hard to get out the door (smaller ask from the first reminder),
  running for my head (no times or projections in notifications). Fixed ids in
  `settings.barriers`, nothing pre-ticked.
- **The coach proposes checklist changes; the runner confirms.** Same pattern
  as Coach memory's `remember_runner_context`: a `suggest_barriers_change`
  tool limited to the fixed ids, a confirm card per item quoting what the
  runner said, never inferred from run data, one offer per 28 days when the
  list is empty, with its own eval scenarios. Built only once runners are
  ticking boxes.
- **Calendar export** of the plan's sessions (the "free up your time" ask;
  works on web too).
- **People.** A friend's run or cheer is a stronger nudge than any copy, but it
  sends one runner's data to another: a new door, with its own design and
  security review (`docs/social.md`).
- **Health and life situations** (mental health, a crisis, weight). Health data
  under GDPR art. 9, sent to the model provider, and a runner in crisis needs a
  coach with a safety posture. Its own design and privacy review first. Until
  then Coach memory, which the runner controls, is where it can be said.

## Known gaps (shipped, not yet addressed)

- **A runner whose runs are imported can go quiet without the check-in.** For
  them idle time is measured to today, and an evening-before reminder goes out
  before its session's day, so the slot the check-in would take has sometimes
  already been sent as a smaller ask. Settings still says "Paused until your
  next run", and the race check-in still comes. Fixing it needs stored state.
- **iOS shows only the short body**, so "How to run it" (the expanded text) is
  Android-only. The tip and the reason are in the short body; "still time" is
  there only when no reason is set.
- **A tap lands on Home, not on the reminded session.**
- **The first ask, "you want 2h but you'll do 3h", is unanswered** (Part 5).
- **Stretching's one-time offer never reaches watch-only runners.**
- **Onboarding's header Skip drops a reason typed on that step.**
- The wiring in `RunningCoach` (the two sync effects, tap routing, the stretch
  offer) has no test of its own.

## Delivery

| PR | Scope |
|---|---|
| 1 | Notification kinds: channels, the Notifications card, per-kind sync, tap routing. No new content; "what's next" moves to check-ins |
| 2 | Training reminders: the ladder, runs left (reminder and Home), "still time", night-before tips, the check-in |
| 3 | Stretching notification |
| 4 | The runner's own reason (the projection line was removed, see Part 5) |

No PR here adds a model call or a server change. All copy ships in en/fr/es
(`tu` / `tú`, no em dashes in fr/es). `docs/reminders.md` is updated by the PR
that changes what it describes.

## Measuring it

- `plan_generated` → `run_logged`, and 7-day activity, for runners with
  reminders on.
- New, analytics consent only: `notification_opened` `{kind}`, and one toggle
  event per kind (`session_reminders_toggled`, `stretch_reminders_toggled`,
  `{on, from}`). Which rung a reminder was on
  rides `notification_opened` as `{stage}`: whether the smaller ask and the
  check-in get opened is the first thing to learn.
- The runners who asked for this.
