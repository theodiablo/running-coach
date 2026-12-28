# Home-screen and lock-screen widget

**Status: design only, nothing is built.** Decided by the maintainer on
2026-12-28 after a design round and a copy review. The mock-ups live on the
maintainer's design canvas; this file is the record of what was chosen and why.

## Why

A notification scrolls away; a widget stays. The runner this must work for is
the one `docs/motivation.md` is written around: a plan, reminders on, zero
runs. A widget that only looks good for someone already running misses him.

## The design

- **Layout:** the next run. Label ("Today"), distance, kind of run, then one
  spot under the number. Sizes: small, medium (adds the coach's phrase and
  Start run), large (adds what comes after and runs left).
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
| A run still open | "From {{day}}. Today works too." (amber label) | Home |
| Skipped | "Skipped. Next: {{day}}" | Home |
| The night before | "Tomorrow · {{session}}. When will you go?" | pick a time |
| Their answer | "Tomorrow {{time}}" and one night-before tip | Home |
| The picked time passed | "Later works too." Never names the time | Home |
| Smaller ask (3 to 5 untouched) | "Just 15 minutes. It still counts." and the reason | a short run |
| After the check-in | one come-back line a day | a short run, or change plan |
| Before week 1 | "Your plan starts Monday. A walk before then?" | Home |
| No plan | "Pick a goal and get your first week." | the app |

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
- Android places the widget through the system's pin dialog. iOS has no such
  API, so a sheet teaches the steps, lock screen first.
- "Not now" removes the card for good and says where the widget lives. The way
  back is a permanent Settings page (previews, the same Add flow), named in the
  notification settings too, and the phone's own widget list.

## Tap counts

Every tap on the widget adds one to an anonymous total, by state and, for a
come-back line, by line id. A non-personal server counter under
`docs/telemetry.md`'s five rules: no consent, no ids, enums only. **The bucket
is weekly unless the security review clears a daily one:** a tap can lead
straight to a run or a plan change, which the account's own data dates, and
that is the case telemetry's "wider bucket than a day" rule is for. Views are not
counted (a widget cannot report being seen); the per-runner shuffle keeps
exposure even. Needs its own migration and security review when built.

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
