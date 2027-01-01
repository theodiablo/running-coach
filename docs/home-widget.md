# Home-screen and lock-screen widget

**Status: the Android home-screen widget is built and seen on a phone; the
iPhone widget (home and lock screen) is built and not yet seen on a device.**
Decided by the maintainer on 2026-12-28 after a design round and a copy review.
"How it is built" at the end holds the Android implementation, "iPhone" the
iOS one, and what each leaves out.

## Why

A notification scrolls away; a widget stays. The runner this must work for is
the one `docs/motivation.md` is written around: a plan, reminders on, zero
runs. A widget that only looks good for someone already running misses him.

## The design

- **Layout:** the next run. Label ("Today"), distance, kind of run, then one
  spot under the number. Sizes as first placed: small and medium are one
  row (label, distance, kind, and one stat line or the effort dots where the
  row is tall enough; a stat line too long for the widget keeps its value),
  large is two rows (adds the coach's phrase and what comes after). Start run
  is on medium and large: under the text when its own row fits, else beside
  the title on medium. Resized taller, each shows more.
- **Colour of the run:** the widget takes a deep tint of the session's colour,
  so the kind of day reads before any word does.

  | Day | Ground | Label |
  |---|---|---|
  | Easy | `#073b2e` | `#6ee7b7` |
  | Long | `#0b2b47` | `#7dd3fc` |
  | Tempo | `#3a2c05` | `#fde047` |
  | Intervals | `#4a1d0b` | `#fdba74` |
  | Race | `#4c0f14` | `#fca5a5` |
  | Walk | `#073a44` | `#67e8f9` |
  | Cross-training | `#2a1a52` | `#c4b5fd` |
  | Rest day, no plan | `#1e293b` | `#cbd5e1` |
  | Smaller ask, come back | `#45123a` | `#f9a8d4` |

  Android can tint a widget from the wallpaper and iOS can render every widget
  in one colour. In both the run's colour is gone, so no meaning may rest on
  colour alone: the kind of run is always written.
- **The spot follows the runner.** How it should feel by default (effort out of
  five and the talk test, "You can chat"); the heart-rate band once they have
  recorded heart rate; pace once they have GPS runs. Intervals show the fast
  parts and the jogs. On a day without a run the coach's phrase takes the whole
  widget.
- **Race day** names the race (the runner's label without its year, "Race" when
  it would wrap beside the Start button, which
  the widget would then drop), shows the goal the runner set for it and
  its pace (the main race's is `settings.goalSec`, another race's is its
  participation's), never a projected time, then Start run, a race-day phrase,
  what comes after and how many runs are in the bank (in the goal's spot when
  no goal is set).
- **The runner's own reason is rare.** "You said: …" shows on the smaller ask
  and as one line of the come-back pool, never on an ordinary run day.
- **iPhone leads with the lock screen**, where reminders land: the rectangle
  carries the same states in three short lines (one sentence per line), plus
  the circle (runs left) and the line above the clock. Most Android phones have
  no lock-screen widgets; the small home-screen size does that job there.

## What it says on other days

The widget follows the reminder ladder (`docs/motivation.md`, 2a), because it
is always on screen while notifications can go quiet.

| State | Shows | Tap |
|---|---|---|
| Rest day | "Rest day. That's training too." and the next session | Home |
| Run done | the run, "See you {{day}}." | Home |
| A run still open | "From {{day}}" with "Today works too." as its caption, so a small widget keeps the day (amber label); large adds what comes next | Home |
| Skipped | "Skipped. Next: {{day}}" | Home |
| The night before | "Tomorrow · {{session}}. When will you go?" | pick a time |
| Their answer | "Tomorrow {{time}}" and one night-before tip | Home |
| The picked time passed | "Later works too." Never names the time | Home |
| Smaller ask (3 to 5 untouched) | "Just 15 minutes. It still counts." and the reason | a short run |
| After the check-in | one come-back line a day | a short run, or change plan |
| Before week 1 | "Your plan starts Monday. A walk before then?" | Home |
| No plan | "Pick a goal and get your first week." | the app |

- **Today's run stays on show until it is done**: a cross-training session
  logged the same day does not replace it.
- **A weekday that would mislead is replaced.** An open run a week old reads
  "From last week"; a plan starting a week or more out shows its date. "Next"
  and "See you" still name a bare weekday however far out (a known gap).
- **A finished plan** (the days after its last session, the race included) asks
  "What's next?", never "your first week".
- A session the phone cannot record (a swim) has no Start button.
- A rest day is never shown to a runner on the smaller ask or later.
- Never a list of open sessions or a count of what was skipped.
- "Runs left" follows `docs/motivation.md` 2b: only with a main race within 8
  weeks. Otherwise (an open plan, or a race further out) the week number takes
  its place, the lock-screen circle included; every `{{race}}` line has a
  fallback.

## Come-back lines

After the plan check-in, one line a day from a pool, **shuffled per runner and
rotating forever** (maintainer's decision; the copy review argued for two weeks
then one still line). Each is forgiving and one tap from a short run.

Pool: Ten minutes counts. · Nothing to catch up on. · Got 15 minutes? · the
runner's reason, quoted · Still your plan. · Shoes on. See what happens. · Five
minutes out, five back. · Slow is welcome here. · Slow counts. So does slower.
· The plan fits around you. · One run this week? · Too much plan?

The quoted reason is left out of the pool when it is longer than 45 characters
(it would not fit a small widget); it still shows under the smaller ask.

Copy rules, on top of `docs/motivation.md`'s:

- **Nothing waits for the runner.** No object, plan or app that misses them or
  is bored. Humour sides with the runner about running being hard.
- **Don't define the app by what it won't do** ("no streak here").
- **Nothing that can go stale.** The text is written ahead like a reminder: no
  weather, no time of day, no "there's still time", no finish-time projection.
- **It must fit in three languages.** Small: a headline of about 22 characters
  over two lines. French and Spanish run 20 to 30% longer, and idioms are
  written natively, not translated.

## The invitation

- **Once**, on Home's attention slot, phones only, whichever comes first: after
  the first saved run, or, for a runner with a plan and reminders on who has
  not run, at the latest when reminders move to the smaller ask.
- **A runner who had the app before the widget** (a run dated before
  `WIDGET_RELEASED`, or `WIDGET_RELEASED_IOS` on iPhone) is told in a bottom sheet instead, with a sample widget
  (always the "Shoes on. See what happens." line, so it looks right whatever today holds), as soon as Home opens: it waits for no slot. Same conditions
  (a phone, no widget placed, no recorder), same per-device marker, so nobody
  gets both, and a runner who already answered the card is not asked again.
- Android places the widget through the system's pin dialog. iOS has no such
  API, so the Settings page teaches the steps, lock screen first, and the
  card's button opens that page.
- "Not now" removes the card for good and says where the widget lives. The way
  back is a permanent Settings page (previews, the same Add flow), named in the
  notification settings too, and the phone's own widget list.

## Tap counts

Every tap on the widget adds one to an anonymous total, by state and, for a
come-back line, by line id. A non-personal server counter under
`docs/telemetry.md`'s five rules: no consent, no ids, enums only
(`widget_tap_counts`, raised by `widget_tap_count()` from
`src/widget/tapCount.ts`). **The bucket is weekly:** a tap can lead straight to
a run or a plan change, which the account's own data dates, and that is the
case telemetry's "wider bucket than a day" rule is for. Views are not counted
(a widget cannot report being seen); the per-device shuffle keeps exposure
even. A tap is counted even when it is not routed (a recorder or sheet is
open). A tap made while signed out, or more than a minute before the app could
hear it, is dropped: it must never open something in the next account.

## Follow-ups (not in the first version)

- **Match lines to what holds the runner back** instead of shuffling, once the
  "what gets in the way" checklist exists (`docs/motivation.md`, "Later"):
  "hard to get out the door" gets "Shoes on. See what happens.", "short on
  time" gets "Got 15 minutes?". Matched lines are no longer shown equally
  often, so tap counts stop being comparable across lines.
- **Buttons on the widget:** "Start" and "Not today" on a come-back line. "Not
  today" quiets the widget until tomorrow. Android, and iOS 17 and later; older
  iPhones keep the plain tap.
- **More to do inside the widget:** see the rest of the week, or more detail on
  the session, without opening the app.
- **A "Pause for a week" tap** on the come-back lines: an off switch for a
  runner who is sick or away, without asking about health.
- **"Your week" as a second widget** for runners on track (seven bars: filled
  is done, outlined is to run). Never the one offered: for a runner who has not
  started it is seven empty bars.
- **A one-row widget on a rotated home screen** is about 50dp tall, which
  leaves no room for the title. Phone launchers rarely rotate; if one does,
  drop the label and tighten the padding at very short heights.

## Checking it on a phone

Nothing here is verified by tests alone: the launcher decides the size, the
add dialog and where the widget lands. After a widget change reaches closed
testing (the maintainer installs the store update), on a tall-cell grid
(5 columns) and a squarer one if available:

1. Remove every placed widget, then add Small, Medium and Large from
   Settings. Each add dialog shows today's real widget; accepting lands on
   the home screen with the widget in view.
2. The shapes are 2x1, 4x1 and 4x2, with no empty space around the text.
3. Add one from the launcher's own widget picker: three entries, each with
   its name and preview.
4. Resize each one row taller and one shorter: rows appear and drop, the
   title never clips.
5. Tap the body and the Start run button: each opens the right place.
6. Change the system font size to the largest, then repeat step 2.

## How it is built (Android)

**Everything is baked ahead, like a reminder.** The widget cannot run the app's
code, so the app writes every day's finished text and the widget only picks
today's entry and draws it.

- **The contract is `src/utils/homeWidgetTypes.ts`**: a `WidgetPayload` of
  consecutive `days` (one `WidgetEntry` each) plus an `after` rotation for the
  days past the last baked one. Every string in it is final and already in the
  runner's language; the widget holds no copy of its own beyond "Open Running
  Coach" (no payload: signed out, or never synced).
- **`buildWidgetPayload` (`src/utils/homeWidget.ts`) is the one author**, pure
  and clock-free. Today is read from the real plan and run log; each later day
  is written *assuming the sessions before it stay untouched*, on the reminder
  ladder's own rungs (`sessionRungs`, the same walk `reminderSchedule` does), so
  an unopened app walks down to the smaller ask and the come-back lines by
  itself. Runners whose runs arrive by import are not assumed idle.
- **The ladder's start day** is the reminders' own (`ladderSince`) when
  reminders are on; otherwise the day this device first synced a widget.
- **The come-back pool is shuffled per device** (a random seed in local
  storage, never synced, never sent) and reshuffled each time it runs out.
- **The seam is `src/widget/`**: `homeWidget.ts` wraps the `HomeWidget` plugin
  (`setPayload`, `clear`, `status`, `requestPin`, the `widgetTap` event) and is
  a no-op off Android and iPhone (`widgetSupported`). `RunningCoach` syncs on the same triggers as reminders
  and clears on sign-out: the payload quotes the account's plan and outlives the
  session.
- **Native** (`android/.../HomeWidget*.kt`): the payload is one JSON string in
  the app's private `SharedPreferences`. `HomeWidgetProvider` draws it with
  `RemoteViews`, choosing small, medium or large from the widget's current size,
  and redraws just after midnight (an inexact alarm, no permission), on a time
  or time-zone change, and every 3 hours as a backstop. Nothing in it starts
  the app's process work, a service or the WebView.
- **A tap** is a `PendingIntent` to `MainActivity` carrying the entry's state,
  line and target. The plugin hands it to the app (`widgetTap`, retained across
  a cold start); `RunningCoach` routes it like a notification tap and never over
  an open recorder or sheet.
  A come-back tap that opens `ChangePlanSheet` answers the check-in, like its
  notification: the ladder starts over.
- **Three providers, one per size**, all
  subclasses of `HomeWidgetProvider`: Android's pin dialog and the launcher's
  widget list place a provider at its own default size and offer no size
  choice, so one provider can only ever be added as 2x2. The Settings page
  picks the size and `requestPin({size})` pins that provider.
- **Default sizes are rows, not squares** (`targetCell*`: small 2x1, medium
  4x1, large 4x2; `minResizeHeight` 40dp so one row is in range). Cells are
  taller than wide on most phones, so 2x2 and 4x4 came out as tall slabs. A
  Launcher3-style launcher takes the largest span over portrait AND landscape
  cells from `minHeight`, so dp alone cannot ask for one row; it honours
  `targetCell*` only inside the resize range. One row is 100dp on a short-cell
  grid: the layouts are tested there.
- **The pin dialog draws today's real entry** (`EXTRA_APPWIDGET_PREVIEW`,
  planned for the smallest default size), and once the launcher reports the widget placed
  (`ACTION_PINNED`) the provider shows the home screen, so the runner sees it.
- **The layout still follows the real size**, whichever provider was placed, so
  resizing works: small under 200dp wide, large from 200dp wide and 200dp tall,
  medium otherwise. Within a size a row is drawn only if it fits at the phone's
  font size; the title always survives, the rest drops in a fixed order.
- **One fixture ties the two sides:**
  `android/app/src/test/resources/widget-payload.fixture.json` is the real
  builder's output, asserted in Vitest and parsed in the Kotlin tests. A
  contract change that reaches only one side fails the other's suite.
- **The tests run on the JVM** (Robolectric: parsing, row fitting, taps, and
  PNGs it renders into the build folder's `widget-shots`). A launcher, the pin
  dialog and the midnight alarm under Doze are checked on a device.

**Left out of this version**

- **The night-before question** ("When will you go?", the picked time): the app
  has no sheet to pick a time in. A rest day names the next session instead.
- **Wallpaper tinting** (Android's themed widgets): the run's colour is the
  design.
- Everything under "Follow-ups".

## iPhone

**Not seen on a device yet.** Nothing here can be compiled or run outside
macOS: the `ios-pr` workflow compiles it for the Simulator, and a TestFlight
tester looks at it after `/ship`.

### The platform's rules

From Apple's WidgetKit documentation (developer.apple.com/documentation/widgetkit)
and the iPhone User Guide (support.apple.com/guide/iphone):

- **The system picks the size, in families.** Home screen: `systemSmall`
  (a square, two icons wide), `systemMedium` (four wide, same height),
  `systemLarge` (four wide, twice as tall). Lock screen: `accessoryRectangular`
  (about three text lines), `accessoryCircular`, and `accessoryInline` (one
  line of text above the clock). The runner picks the family in the widget
  gallery; a widget cannot be resized by dragging before iOS 18.
- **A widget is a separate process that only draws.** It gets a timeline of
  dated entries and the system shows each at its date. It cannot run the app's
  code, so the app shares data through an App Group's `UserDefaults`.
- **Reloads are budgeted** (a few dozen a day) except those the app asks for
  while it is in the foreground (`WidgetCenter.reloadTimelines`).
- **The lock screen draws every widget in one colour** ("vibrant" rendering),
  and the home screen can too (tinted, iOS 18). `widgetAccentable()` marks what
  takes the accent.
- **Taps:** the whole widget opens the app with `widgetURL`. `Link` adds
  separate tap areas on medium and large only; small and the lock-screen
  families have one. Buttons that act without opening the app need iOS 17.
- **From iOS 17 the system owns the background and the margins**
  (`containerBackground(for: .widget)`); a widget that skips it shows an error
  in place of its content. On iOS 16 the view pads and fills itself.
- **No API places a widget.** Lock screen: touch and hold it, Customize, Lock
  Screen, then the row under the clock. Home screen: touch and hold an empty
  spot, Edit (iOS 18; a + before), Add Widget.
- **App Groups are a capability of both App IDs** (the app and the extension),
  granted in the Developer portal and carried by each provisioning profile;
  both targets declare the group in their entitlements.

### How it is built

- **One widget, six families**, added to the existing extension
  (`ios/App/LiveActivityWidget/HomeWidget.swift`, next to the Live Activity).
  The home-screen families draw the same entry as Android: small shows the
  label, the title, the kind and one stat; medium adds the Start
  button on the label's row (about 116pt of height on the smallest iPhone, so
  the tip shows only on a day without stats); large adds the tip, what comes
  next and the footer. Each family has a fixed set of rows that fits; SwiftUI
  only shrinks text within a row, it never drops one.
- **Lock screen:** the rectangle is three short lines (label, "5 km · Easy
  run", the first stat; a day without a run gets its phrase over two lines).
  The circle is the runs left before the race (`runsLeft` on the entry), or a
  runner. The line above the clock is "5 km · Easy run" or the day's phrase.
- **The payload is the same JSON string** as Android's, written by the
  `HomeWidget` plugin (`ios/App/App/HomeWidgetPlugin.swift`) into the App
  Group `group.solutions.camboulive.run`. The timeline holds one entry per day
  for 14 days, switching at local midnight, picked the way `HomeWidgetStore.kt`
  picks (the baked day, else the `after` rotation); the app reloads it on every
  sync and on sign-out. An unreadable payload shows "Open Running Coach" and is read again
  within the hour. Dates are matched on the Gregorian calendar, whatever the
  phone's own.
- **Outside full colour** (the tinted and clear home screens) the system
  flattens every colour to one tint, so the Start button turns into a
  translucent pill with white text instead of dark on orange.
- **A tap** opens `solutions.camboulive.run://widget/<state>/<target>[/<line>]`.
  `SceneDelegate` hands it to the plugin (`widgetTap`, held until the bridge
  has loaded on a cold start) and keeps it from Capacitor's `appUrlOpen`; the
  path has no query, so the auth classifier reads it as nothing if it ever
  gets there. From then on it is the Android path: routing, the one-minute
  rule, the weekly count.
- **`status()` counts placed widgets** (`getCurrentConfigurations`, lock screen
  included); `requestPin` always answers false, so the invitation card opens
  the Settings page.
- **Tests:** `src/utils/homeWidgetIos.test.ts` pins what the Swift side copies
  from the contract (states, lines, targets, tints, version, the group in both
  entitlements). The drawing itself is checked on a device.

**Left out:** buttons that act without opening the app (iOS 17), StandBy and
Apple Watch layouts, and a localized widget-gallery name beyond the three
languages picked from the phone's language.
