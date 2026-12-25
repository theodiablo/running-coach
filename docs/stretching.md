# Stretching

Guided, running-specific stretching: four routines with a drawn figure, a hold
timer, side switches and voice cues, suggested on Home at the two moments that
make sense (right after a run, the day after a big one). **Free for
everyone** (see "Gating"). The proposal and the decisions behind it were
reviewed with the maintainer in October 2026.

## What the research supports (and what the copy must never claim)

- **Before a hard run:** dynamic drills, not long holds. Measured right after
  stretching, static stretching cost a little performance on average and
  dynamic gained a little (Behm et al. 2016, pooled: -3.7% / +1.3%), with the
  cost concentrated in holds over ~60 s per muscle. The warm-up is all movement.
- **After a run:** static holds, ~30 s a side. The easiest moment to make it a
  habit. It does **not** meaningfully reduce next-day soreness (Cochrane,
  Herbert et al. 2011; Afonso et al. 2021 found no effect, at very low certainty).
- **How often:** at least 2-3 days a week, ~60 s per muscle in total, daily is
  best (ACSM position stand, Garber et al. 2011).
- **Injuries:** stretching does **not** prevent them (Lauersen et al. 2014, RR
  0.96); strength training does (RR 0.32). That is why a strength routine is the
  natural next phase. Gradual load progression is common advice but has no
  trial support for runners (Buist 2008), so the FAQ doesn't claim it.
- The 45 s holds after hills or a hard session are the app's own call, not a
  research figure, and the FAQ says so.

So the copy says what holds (range of motion over weeks, a calm finish, it feels
good) and never "prevents injuries" or "recover faster". The same honesty rule
as best efforts and predictions. The user-facing version of this section is the
"About stretching" FAQ (`stretch.info.*`): the research, then "How the app
decides". Keep the two in step when a rule below changes.

## Shape

- `src/stretch/poses.ts`: each move as joint coordinates on a 200×200 side-view
  board, facing right; `far` limbs behind the body, `near` in front, `target` the
  stretched muscle (drawn teal, always on a near limb). A figure facing right
  shows its **right** side, so the unmirrored drawing is the right-side stretch
  and the left side is drawn mirrored (`mirrorFor`); getting this backwards
  shows the wrong leg for every two-sided move. The one front view is
  `standFigureFour` (side-on, its crossed shin points into the page and the "4"
  vanishes); it keeps the rule: unmirrored, the crossed leg is the runner's
  right, on the viewer's left. Drills have two key frames with identical shapes,
  interpolated by `poseAt`. No image files: ~1 KB a pose, nothing to translate,
  works offline. `src/components/StretchFigure.tsx` is the one renderer.
- `src/stretch/routines.ts`: the moves and the four routines (cool-down,
  recovery, warm-up, rest-day). **Each routine comes in versions**
  (`ROUTINE_VARIANTS`, the original first; `ROUTINES` is the originals): the
  cool-down has four (classic, standing, floor, mix), recovery and the rest day
  two, the warm-up one. Doing the same six holds after every run got
  repetitive, so a version is other moves for the same muscles, and the tests
  pin what makes it one (`stretchEngine.test.ts`): every cool-down covers all of
  `RUNNING_MUSCLES` (`MOVE_MUSCLES` tags each move, main muscle first), no
  version drops a muscle its original covers, no two versions of a routine
  share more than half their moves, and a rest day shares at most half its
  moves with any cool-down (two rounds: never the cool-down repeated, which
  made the two read as the same routine). **Which version is the one after the
  last one logged for that routine** (`nextVariant`; an entry from before
  versions reads as the original), so it changes each session, is derived from
  the log rather than stored, and the runner can pick another in the routine
  preview. `cooldownFor(focus, variant)` reshapes any version for the run it
  follows, by each move's main muscle: hilly (15+ m climb per km) puts calves
  first at 45 s; a tempo, interval or race session gives hip-flexor and
  hamstring moves 45 s.
- `src/utils/stretchEngine.ts`: pure. A routine flattens into steps (a prep +
  the hold, two-sided moves split left then right); `positionAt(steps, elapsed)`
  reads the position from elapsed time, never from counted ticks, so a screen
  that slept catches up.
  The prep is 5 s between moves in the same posture (and for the second side),
  plus 5 s per level crossed (`MOVE_POSTURE`: stand / kneel or sit / lie; a routine
  starts standing), so getting down to the floor or back up isn't rushed.
  A routine's round only goes down toward the floor, never back up (pinned in
  `stretchEngine.test.ts`).
- `src/utils/stretchSuggest.ts`: pure, **derived on every render, never stored**
  (the overdue-sessions rule). At most one suggestion a day, carrying the
  version `nextVariant` picks so the banner's minutes match the sheet:
  1. a run today (15+ min, some distance, not cross-training; one that ran past
     midnight counts for the day it ended) with no stretch logged after it ends
     (a hand-logged run has no `startedAt`, so any stretch today counts): the
     cool-down;
  2. else, a long run, a race or a 90+ min run yesterday, no hard session
     planned today and nothing logged today: recovery mobility.
  Saving a live (GPS) run opens the sheet straight on that cool-down, by the
  same rule, after the post-run reward sheet if one shows (`offerStretchAfterRun`
  in `RunningCoach`); closing it leaves the Home banner as the way back. The banner is Home's
  attention slot (CLAUDE.md, "Home shows one thing that needs attention"), ahead of open
  sessions; the always-on stretching row is the footer of Home's week card.
  Off when `settings.stretchSuggest === false`, when `stretchDismissed` is today
  ("Not today", whose toast links to Training profile), and while a recorder is
  open: the player's audio and screen lock would fight the recorder's, so
  `openStretch` refuses too.
- `src/modals/StretchSheet.tsx` (routine list + one routine's preview, where
  each move opens `StretchMovePreview`: the figure up close with a left/right
  toggle, the cues, and previous/next through the routine) and
  `src/modals/StretchPlayer.tsx`: one lazy chunk, loaded from `RunningCoach`
  behind `ChunkLoadBoundary`. A Home suggestion opens straight on its routine
  and says why; back from a routine picked in the list returns to the list.

## The player

- The clock is `{startedAt}` while running and `{elapsed}` while paused; the
  250 ms interval only re-renders. Completion and cues happen in that tick or in
  a handler, never in an effect, and completion is guarded to fire once. The
  "Stop this routine?" question pauses the clock, so it can't finish behind it.
- **What gets logged is the time actually played**, not the routine's length,
  and under 60 s (a tap-through on Skip) is not a session at all: nothing is
  logged and the done screen says so. Future readers of `sec` (the coach, a
  Health Connect / HealthKit export) can trust it.
- **The screen stays on while the routine runs** (`useKeepAwake`: the
  `@capacitor-community/keep-awake` plugin on native, `navigator.wakeLock` on
  web), never while paused or idle. The player is read while in use, the
  opposite of a recording: never reuse this for a recorder, which runs
  screen-off in a pocket.
- **Sound:** a short blip on each of a move's last 5 s, a beep at each change, and voice (on by default, `stretchVoice`)
  naming the next stretch and "switch sides". `stretchCue` in `src/cues`: iOS
  through `AudioCue`; web and Android beep through Web Audio, and Android speaks
  through the guide plugin's TTS (`playCue` is silent on Android on purpose,
  because the native workout guide owns sound during a run). `primeStretchCues`
  runs from the Start tap. Web speech is cancelled before each announcement so
  fast skips don't queue stale ones (Android's TTS flushes on its own; iOS may
  lag one), and the final "done" cue is not cut off by the player closing.
- Leaving a routine under way asks first (`ModalOverlay`, never `confirm`).

## Data

- `STORAGE_KEYS.STRETCH_LOG` (`rc_stretch_log`): `[{date, at, routine, variant, sec}]`,
  written when a routine completes, capped at 200. It feeds "already stretched
  today" and the weekly count. **A stretch is not a run**: it never enters
  `runs`, so it can't touch volume, PBs or predictions. Included in backup and
  restore.
- The week shows as a count of sessions since Monday against the usual 2-3,
  **never a streak** (the `badges.ts` stance).
- "History" beside that count (once anything is logged) opens `StretchHistory`:
  the log week by week (`stretchWeeks`), a tally and minutes per week, newest
  first. Empty weeks are skipped rather than shown as gaps, for the same reason.
- Progress → Stats has a `StretchStatsCard` (once anything is logged):
  sessions and minutes in the selected period, the weekly average against 2-3,
  and a link to the history. Its own card, no chart (bars would draw the empty
  weeks), and never part of the running totals, total time included.
- Five badges (`computeBadges`'s third argument, the log, or null for accounts
  without stretching, who get none): first session, 10 sessions, 4 and 12
  distinct weeks, all four routines tried. Cumulative like the running ones;
  `logStretch` reconciles them so an unlock toasts like any other.
- Settings → Training profile holds the two synced switches (suggestions,
  voice), so a dismissed banner always has a visible way back on.

## The morning-after notification (shells)

Designed in `docs/motivation.md` (Part 3). Home's recovery suggestion only
exists if the runner opens the app; this is the same suggestion as one
notification.

- **One rule.** `stretchReminderDue` (`src/utils/stretchReminder.ts`) asks
  `stretchSuggestion` as of the next 08:30 (today's if still ahead, else
  tomorrow's) and schedules only a `recovery` answer. So everything that hides
  Home's suggestion (stretched, "Not today", a hard session that day,
  suggestions off) drops the notification on the next sync, and it can never
  fire the day of the run.
- **Its own kind** (`stretch`, channel `stretching`, silent), synced by its own
  effect in `RunningCoach` through `syncStretchReminder`; it never touches the
  training reminders, and sign-out cancels it with them.
- **Off until asked for** (`settings.stretchReminders`). Offered once per
  account (`stretchReminderOffered`; absent means not offered yet, a deliberate
  exception to the seeded-`false` signpost rule so existing runners get it) on
  the cool-down sheet after a recorded run that qualifies (an imported run
  never opens that sheet, so those runners find it in Settings),
  and always in Settings' Notifications card; turning it on turns suggestions
  back on, since it follows them. If stretching is the first notification
  switch a runner turns on, the disclosure uses its stretching wording.
- **Tap** opens the stretch sheet on today's suggestion, or the routine list if
  there is none any more.
- Copy stays inside this doc's claims: "feels good", nothing about soreness,
  recovery speed or injury.

## Gating

- **Free for everyone, out of beta** (opened October 2026 after the test on
  premium accounts). No `isPremium` check anywhere on it: the Record row, the
  Home row and suggestion, the Stats card, the badges, Help and the Training
  profile switches all show for every account. No beta pill, no beta note, no
  "Testing" notice.
- It stays free: the house rule is never to claw back something already free,
  so stretching is no longer a premium candidate (`docs/monetization.md`).

## Next

Phase 2: warm-up drills offered on tempo/interval/race session cards and in the
recorder before Start; a rest-day suggestion when fewer than 2 sessions in 7
days. Phase 3: a runner strength routine, the coach reading the stretch log,
Health Connect / HealthKit flexibility sessions.
