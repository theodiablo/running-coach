# UI flows: onboarding, signposts, run entry, Home, Settings

Per-flow rules for the screens a runner passes through most. `CLAUDE.md` keeps
the one-line version of each; the full invariants are here. Plan semantics:
`docs/training-plan.md`; design tokens and primitives: `docs/design-system.md`.

## Onboarding

**Onboarding (`src/modals/OnboardingWizard.tsx`):** branches on
`settings.intent` (`"race"` | `"fitness"` | `"live"`) via the pure `onboardingSteps`
(`src/utils/onboarding.ts`). A plan branch asks "you" (level, which it
requires because it sets the starting volume, and the goal) then "your week"
(days, with the style pre-picked behind "Change"): one screen for both ran past
two screens. The **Health & safety** step is the unskippable
medical gate — "Skip" jumps *to* it, never around it; only the last step
(the plan branches' summary, the live branch's gate) calls `onComplete`
(records `settings.healthAck`). The `"live"` branch builds **no plan**: its
race is a participation, never `targetEditionId`, and `settings.liveFirst`
puts Home in race-day mode until a plan exists (`src/utils/raceDay.ts`,
`docs/live-sharing.md`). The `"fitness"` branch builds a `block` plan (no race
date, 4-week blocks, no recovery tail) and asks no horizon. The screening
answer is GDPR health data — never persisted. Nor is the optional "How did you
find us?" answer: it is counted once at completion as an anonymous monthly total
(`countSignupSource`), never in progress saves or the blob. The kind of link that brought them is counted beside it (`countSignupLink`, `docs/link-source.md`) under the same rule. Progress persists
per-step via `onSaveProgress`, capped at the health step; clear
`onboardStep`/`intent` on complete/skip, and set `onboarded: true` on any
first-run completion/dismissal.

## One-time signposts

**One-time signposts are seeded `false`, and absent means never show.**
`coachIntroSeen` (the `Coachmark` pointing at the header's Coach pill) and
`coachOverdueIntroSeen` (the explainer on the first overdue card) are both
written `false` when onboarding completes and `true` once shown — so they only
ever reach accounts that onboarded after they shipped, and an existing runner
is never ambushed mid-training. The one deliberate exception is a *feature
intro* meant for existing runners (`raceFieldIntroSeen`: absent = show, last in
Home's slot; `docs/race-field.md`). Any future one-time hint follows this: seed at
onboarding, mark seen the moment it *actually* has been, and read `=== false`,
never `!flag`. Copy captured at mount (`Dashboard`) so persisting "seen" can't
yank it out from under the reader. "Actually" is the load-bearing word, and it
differs per shape: an in-page hint spends itself through `useSeenOnScreen`
(`src/hooks/`), because a card below the fold is otherwise burned unread by a
visit that never scrolled; a full-screen pointer spends on leaving its surface
too, because not every exit is one of its own dismiss controls (`BottomNav`
sits at the header's `z-20`, above the coachmark's dimmer, so a tab tap
unmounts it without running `onDismiss`). The widget invitation's marker is per
device (local storage), not synced, because a widget is per install.

## One screen, one job (log, review, plan-session verbs)

**One screen, one job.** `LogView` is the manual form (and, alone on its own
screen, the file importer) — never a chooser: it is only reached once
`RecordSheet` has settled *how*, so it offers no recorder. It accepts a
`prefill` prop and an `onSaved` callback (fires only on a real manual save),
used to log a run straight from a plan session and auto-tick it; a prefilled
arrival says which session it will tick off rather than doing it silently.
A run a device measured (`isRecordedArrival`: tracker, indoor, watch import)
goes to `RunReview` instead: the measurement is shown, not asked; changing it
is a deliberate "Correct a number" step that warns on an impossible pace
(`paceWarning`, never blocks); and it asks only what the runner knows (kind of
run, effort, notes). The recorders' stopped-screen button is "Continue", so
"Save run" is pressed once. A plan session offers the same two verbs everywhere (Dashboard card and
`PlanSessionRow`): **Start run** opens a recorder, **I did it** opens
`DidItSheet` (add the run's details → the form, pick a saved run →
`ReconcileSheet`, just tick it off) — a new surface must not invent a third
word for either, nor put those choices back on the card.

## Home shows one thing that needs attention

**Home shows one thing that needs attention at a time.** The page is the
phase card, today's session, ONE attention `slot` (in `Dashboard.tsx`, most
pressing first: race date change, race-week link ask, stretch suggestion, open sessions, update,
review ask; a Play download the runner already started tops them all, since its Restart
tap is the only way it installs; the widget invitation sits low, just above the
Garmin intro, `docs/home-widget.md`), the week card (`WeekStripCard`, with the next badge and the
stretching row as its footer) and recent runs. A new Home card joins the
slot's order; it never stacks as another always-on card. Badges also show on
the finish screen (`docs/run-celebration.md`).

## Duration is one masked field

**Duration is one masked field, not h/m/s boxes.** `RunFormValues.dur` is the
raw digit string, filling right to left (`4300` → 43:00, `15207` → 1:52:07) —
the order a watch face is already written in, and one keyboard on a phone
instead of three. Read it with `durToSec`, render with `formatDur`, seed with
`secToDur` (`src/utils/runForm.ts`); the field only ever appends or pops a
digit, with the caret pinned to the end, so there is no caret arithmetic to
get wrong. Every digit string is a valid duration, which is why there is no
"hours or minutes at least" rule any more. `DurationInput`
(`src/components/`) is the one field, shared with the race result and goal.

## The run form is two tiers

**The form (`RunFields`, shared by Log and Edit) is two tiers**: what a run
needs (when/what/how far/how long) is always visible, the optional metrics sit
behind one row that opens filled when the form arrives carrying any of them
(`runFormHasDetail`). A required-field message renders **on the field**
(`runFormErrors`, per field) — never as a banner at the top, which on a long
form appears off-screen above the button that triggered it. Effort 0 means
"didn't say" (`EFFORT_UNSET`) and saves as `null`; it must never default to a
middle value, which the coach would read as a real answer.

## Settings: configure, not analyse

**Settings = configure, not analyse.** `SettingsModal.tsx` is a hub whose root
is only a menu; every control lives on a sub-page in `src/modals/settings/`:
**Account** (identity, language, email/password, privacy, backup & restore,
destructive last), **Integrations** (`RunsWithSection`, the one "what do you run with?" question and its single path, then `ConnectionsCard` + vendor guides),
**Training Profile** (HR zones, coach memory), **Help & FAQ** (the app's
explainers, each the same body its in-context "info" link opens — add a new
explainer as a `*Body` component used in both places). Sub-pages mount over the hub
and register their own `useDismissable`, so back pops one level. A vendor we
can't connect to gets a *guide* in `VendorGuides.tsx`, never a fake
integration. Analysis surfaces live in Progress → Stats. **A nudge that says
"set it up in Settings" must name the sub-page** — `openSettings("integrations"
| "training")` mounts it directly, and back out of a deep-linked page closes
settings rather than popping to a menu the user never saw; the hub root is a
dead end for someone told to configure one specific thing. A recorder that
sends the user there reopens itself when settings closes, so pairing a sensor
never costs the run they were starting. And **a synced "don't ask me" flag
(`hrOptOut`) needs a visible way back on** — nothing else ever unsets it.

## Reuse, and surfacing an async run change

Reuse existing form pieces: `SessionConfigurator`, `GoalConfigurator`,
`StylePicker`, `INPUT_CLS`/`LABEL_CLS` (`src/constants.ts`), type colors
`TCLR`, day names `DAYS`, and the `fmt` helpers (`src/utils/format.ts`).

Session "how it unfolds" breakdowns come from the pure `sessionSteps` helper
(`src/utils/sessionSteps.ts`) — extend its parsers (and tests) for new desc
formats rather than special-casing the UI.

A logged run renders as `RunRow` (`src/components/RunRow.tsx`) — shared by
dashboard + History; use its props (`dateFmt`, `showNotes`, `actions`,
`highlight`) rather than re-rolling the markup.

**Surfacing an async run change** (HR relink, watch import): go through
`goToRuns(ids, label)` (`RunningCoach.tsx`) — transient highlight + navigate
+ scroll — not a bare text toast.

## Navigation: one route, the state hub, goHome

**One route, no router.** `main.tsx` branches on `/watch/:token` (the public
live-run page) *before* `<App/>` mounts, so none of App's auth/store effects
run for a visitor with no account — `docs/live-sharing.md`. **Vite's `base` is
a property of the deploy, and every target must declare its own**
(`vite.config.ts`, pinned by `src/assetBase.test.ts`): web `/`, PR preview
`/pr/<n>/` (`VITE_BASE`), shells `./`. index.html is one static artifact the
SPA fallback hands to *every* path, so a base that doesn't match where the
build is served resolves assets to the fallback itself — refused as
`text/html`, and nothing runs at all, including the telemetry that would have
reported it (a white page). Everything else is
routeless: `src/RunningCoach.tsx` is the single state hub: it owns
`runs`, `plan`, `settings`, modal flags, and the active `tab`, and passes a
`shared` props bag down to every view; views switch on `tab`. Nav: Record is
a center FAB (an action, not a destination) opening `RecordSheet`, which asks
the one question that separates the recorders — how did this run happen? — and
each answer leads somewhere single-purpose. A started recorder *minimizes*
(hidden, never unmounted — unmounting stops the recording) so the runner can
browse mid-run; `docs/live-tracking.md`. The four row tabs are Home ·
Plan · Races · Progress. The header brand mark is `goHome`: a full reset
(`dismissAll` + drop pending prefills/highlights + remount the view via
`homeNonce`), not just `setTab("dash")` — new navigation intent state added to
the hub belongs in it. To add cross-view state or an action, define it
there and add it to `shared` (e.g. `goTab`, `goLog`, `addRuns`).
