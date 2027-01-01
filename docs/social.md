# Social features: what we're building, and what we're not

The 2026-08 retention cycle banked social as "later". In 2026-11 the
maintainer picked three features to prepare for organic growth while the user
base is still small, choosing from design proposals (canvases linked below).
This file holds the decisions and their reasons; each feature's technical
design lives in its own doc once written. Read this before starting on
sharing, cheering, race fields, leaderboards, friends or clubs.

## Decided (2026-11)

One feature per session and per design doc, each shipped as small PRs:
design doc first (draft PR, approved before any code), then implementation.

### 1. Post-run share card (`docs/share-card.md`)

Canvas: https://claude.ai/artifact/TJeaNbU8BedgAJN5o6hTG4

- **Three styles, the runner picks**: A "Route line" (route drawn as our own
  vector line, no map tiles, so no tile licence or attribution in an exported
  image), B "Big number" (one headline figure, e.g. a new best), D "Training
  week" (race, days to go, week n of m, this week's sessions). The share
  builder shows all three and **pre-selects by context**: a personal best →
  B, a run that settled a plan session → D, otherwise A.
- **Analytics**: which style was pre-selected, which was chosen, whether the
  runner changed it, reported in the weekly maintainer digest
  (`docs/product-metrics.md`). Where the counts come from (product analytics,
  which only sees consenting users, vs a server-side counter) is a design-doc
  decision; consent rules in `docs/telemetry.md` still apply.
- Start and finish are trimmed by default so a card never points at a door.
- Image first. A revocable share link (token-addressed like `/watch/`) is a
  possible later step, not in scope.
- Rejected in 2026-11: C "Photo sticker" (transparent overlay) as a style. Built in 2027-01 as a
  photo any of the three styles can sit on, at the maintainer's request (`docs/share-card.md`, "Photo").

### 2. Live watch page CTA (`docs/live-sharing.md`)

Canvas: https://claude.ai/artifact/N5kqtYR7vPTsPgDcK8oH61

The page already sells the app (pinned row, About sheet, ended card); these
make the pitch fit the moment.

- **D: finish recap** — a stronger ended state: the run's recap, then "Start
  my plan, free" on the web (free account) before the store buttons. Web
  page only; ship first.
- **B: race context** — when the runner is racing, the page names the race,
  shows progress along its distance, and offers a plan for that race's next
  edition. Needs the live row to carry the race (edition id), which only
  exists in race-day mode.
- **Deferred: A "Send a cheer"** — anonymous one-tap cheers the runner hears.
  Kept as a follow-up once the rest ships: unlikely to move conversion much,
  and the screen-off Android path (no JS runs) makes it the heaviest piece.
  Built in 2026-12 in a lighter form (cheers delivered at the finish), see
  "Growth review" below.
- Rejected for now: C "Do you run too?" (a question splitting runners from
  supporters).

### 3. Race field view (`docs/race-field.md`)

Canvas: https://claude.ai/artifact/6c47MzKHHGboxxcoWJLUsp

- **Opt-in public name**: a new `profiles` column set on its own Settings ›
  Account page, off until set, never in the `app_state` blob, never shown
  next to runs, routes, plan or email.
- **Joining a field is per race**, asked once: show me by name, just count
  me, or not this time. Participations live in the blob today, so the field
  needs its own table, written only by its owner and read only through a
  function that applies each runner's choice and shows nothing until at
  least 3 have joined. First cross-user exposure in the app: security review
  before merge.
- **A: the count** ("9 app runners in this field") and **B: who's running**
  (opted-in names, optional goal time, "n others aim for about your time").
- **Rejected: C, results ranked among app runners.** Ranking runners against
  each other demotivates beginners; same stance as `badges.ts` (no streaks,
  forgiving consistency). Don't add finish positions or a leaderboard
  without revisiting this deliberately.
- **Rejected for now: D, a live map of the field on race day.**

## Growth review (2026-12)

Canvas: https://claude.ai/artifact/AuqXkjMEPNbcnYiitevZQH

Production on 2026-12-16 (128 accounts, 10 active in 7 days, about 10 runs a
week): the three features each make something to send, and none brings a new
runner back. The share builder was never opened from the finish screen, 2 of 19
live runs were watched by anyone, and no race field has reached 3 runners.
Nothing comes back to the runner who shared, and a sign-up carries no source,
so no loop can be measured.

Decided by the maintainer, in this order:

1. **Finish screen: the card is on the screen and the screen waits** (built,
   `docs/run-celebration.md`). Share is the primary button.
2. **A source on every sign-up**, as an anonymous count in the weekly digest,
   in two parts:
   - **Asked** (built): one optional onboarding question, "How did you find
     Running Coach?", right after the welcome screen. One tap answers and moves
     on; the answer is counted once when onboarding completes, as a total per
     month (`signup_source_counts`, `docs/product-metrics.md`), and is never
     saved with the account. It works the same on every platform and is the only thing
     that sees word of mouth.
   - **Carried** (built, `docs/link-source.md`): which kind of link brought
     the runner (invite, live, share card, flyer, other, none), counted once
     when onboarding completes as a monthly total (`signup_link_counts`). Android
     reads Google Play's install referrer once, in memory; the web derives it
     from the stash a button tap created; iPhone is unmeasured (no install
     referrer on iOS; App Store Connect's campaign view is the read there).
3. **Cheers, delivered at the finish** (built, `docs/cheers.md`).
   Watchers tap Cheer on the watch page; the runner sees the total on the
   finish screen, then on the run and, if they choose, on its share card, never
   during the run, where it would interrupt. No code runs with the screen off,
   which is what deferred the live version. Counted taps, not people, in the
   weekly digest.

4. **Running it together** (built, `docs/race-group.md`): a private group per
   race, joined by each member's own invite link. It gives the sharer something
   that comes back: the next time they open the app, Home says who joined and
   whether it was through their link, and an invite page (`/join/`) turns a
   shared link into a sign-up with the race already picked. Counted in the
   weekly digest (`docs/product-metrics.md`). No rankings, results or
   positions, as everywhere here.

5. **Race-week prompt to send the live link** (built, `docs/live-sharing.md`,
   "Race-week prompt"): in the 7 days before a race the runner is running,
   Home asks once "Who's following you on Sunday?" with a Send my link button.
   Production showed 19 runs shared live and 2 watched by anyone: the link
   existed, nobody was given it.

6. **A shared card that leads somewhere: the address on the card** (built,
   `docs/share-link.md` Level A): every card style prints
   `run.camboulive.solutions/get`, the caption carries the link on its own
   line, and the OS share sheet offers Copy. No per-run id.

7. **A public page behind a shared card** (built, dark until the switch,
   `docs/share-link.md` Level B): the builder's "Add a link" switch sends `/c/<token>` with the image, which
   previews as the card in a chat and opens a page drawing it with the store
   buttons. The page stays until the runner removes it or deletes the run or
   account; the chat preview image goes after 30 days. No name, map or run on
   it, and no analytics; opens are a weekly total.

8. **Sharing moments beyond a single run** (built, `docs/share-moments.md`):
   a badge when it unlocks and the badges earned so far, the year's or
   all-time stats, and in December and January a year in review as a tappable
   story whose pages export as images. Free, same card pipeline and counter
   as the run card. No video file, nothing that ranks runners, and no share
   link: the public page is for run cards only.

Proposed on the canvas and not decided: a public page per race, and an invite
from a race field that is waiting for its third runner.

## Leaderboards: still premature, and against the grain

Verified against production on 2026-08-07:

- **No public identity existed.** `public.profiles` had no display name,
  handle or avatar; the account email lives only in `auth.users`. The race
  field's opt-in public name is the first one, and it is scoped to race
  fields only.
- **Nothing is cross-user readable** except the race catalogue (`races`,
  `race_editions`) and `app_config`. Every per-user table has one SELECT
  policy, `auth.uid() = user_id`; the public live page reads through the
  `live-watch` edge function. A leaderboard needs new cross-user exposure of
  training data, which the schema was built to prevent.
- **It would look abandoned** at today's user count, and an empty one
  signals a dead app.
- **It contradicts `badges.ts`**: ranking runners is the streak pressure
  mechanic in another form. Change that stance in writing, not as a side
  effect.

If revisited, the honest minimum is: an opt-in identity, a small meaningful
segment (a club, a race field), per-user opt-in to appear, and an RLS story
that doesn't widen the default.

Related: `docs/live-sharing.md` (token-based public sharing),
`docs/best-efforts.md` (the PB moment), `docs/run-celebration.md` (the finish
screen), `docs/races.md` (the catalogue), `docs/telemetry.md` (consent),
`docs/product-metrics.md` (the weekly digest).
