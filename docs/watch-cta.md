# Watch page CTA: finish recap and race context

Technical design for the two changes `docs/social.md` ("Live watch page CTA")
decided for the public `/watch/:token` page (`docs/live-sharing.md`). **PR 1 (D) is built; B (race
context, PR 2) is still design only.** Canvas:
https://claude.ai/artifact/N5kqtYR7vPTsPgDcK8oH61 (`Watch-Ended`, `Watch-Race`).

| | What | Backend | Ships |
|---|---|---|---|
| **D** | Finish recap, then one primary CTA by platform (Android: the app; iPhone and desktop: "Start my plan, free" on the web), then Follow | `/get` learns explicit targets; no migration | PR 1 |
| **B** | Race context: race name, progress along its distance, expected finish, plan for the race's next edition | one column, `live-watch` read | PR 2 |

Out of scope: cheers, "Do you run too?", a course line (the catalogue has no
course geometry), any change to the follow list (`/watch/`), the native
shells, and the Android uploader.

## What the code does today

- `PublicWatch.tsx` has four states: loading, nothing live, live, ended. Ended
  is `run.status === "ended"`, **latched** in memory once seen, because Save
  deletes the row seconds after Stop.
- Ended renders `LiveWatchView` (map with endpoints, 3-tile stats, chart) with
  `EndedPromo` (title, body, store buttons) in the panel footer **on desktop
  only**. On phones the ended state shows the same pinned row as a live run
  (`PinnedPromo` with the ended title and a "Get it" button that opens
  `AboutSheet`), so the pitch is one tap deeper than the canvas shows.
- Every outbound link is built in `storeLinks.ts`; Play links carry
  `utm_source=live_share&utm_medium=watch_page&utm_campaign=race_link&utm_content=<placement>`,
  TestFlight ignores query strings (unmeasured). The token never rides in a link.
- Signed-out web visitors at `/` get `MarketingGate`; its CTAs open
  `LoginScreen` in a modal (`loginMode` `signup` or `signin`). Nothing reads a
  plan intent from the query string on `/` today (PostHog captures UTMs,
  consent-gated; `cloudOauthPreinit` and Supabase read their own `?code=`).
- There is **no deep link into the app for an https URL**: the shells register
  only the custom scheme `solutions.camboulive.run` (hosts `auth-callback`,
  `*-callback`), App Links / Universal Links are not claimed, and the app has no
  router (`docs/live-sharing.md`, "No native deep link"). This decides B's CTA
  below.
- The publisher opens `live_runs` with an INSERT from the JS recorder and
  continues it with UPDATEs (JS) or `live_publish_append` (native, which only
  touches `points` and `stats`). The row dies with the run.
- The catalogue (`races`, `race_editions`) is world-readable with a `verified`
  flag; only curated or maintainer-verified rows are `verified = true`
  (`docs/races.md`). Only officially announced dates exist, so an edition after
  the one raced exists only if the organiser announced it.

## D: finish recap (PR 1: the page, plus `/get`)

### States

The page's own states do not change; only what **ended** renders does.

| State | Header | Panel (top to bottom) |
|---|---|---|
| Live, paused, quiet | unchanged (dot, title, Follow, Get the app) | unchanged |
| **Ended, with a route** | flag + "Run finished"; no Follow pill, no Get the app pill (the card below is the pitch) | recap headline, CTA card, Follow, then the remaining stats row (elevation) and the chart |
| **Ended, no usable route** (fewer than 2 points) | same | recap headline only if `km > 0` (else the existing "This run has ended"), CTA card, Follow |
| Nothing live | unchanged | unchanged (it already carries features and store buttons) |

- **Recap** replaces the 3-tile grid for ended runs: `21.1 km in 1:52:07` large,
  `5:19 /km average` under it (plus `Elev. gain` when known). Built from
  `run.stats` with the `fmt` helpers; no new data. The map already shows the
  whole route with start and finish markers.
- **CTA card**: heading, one line, **one primary button chosen by the visitor's
  platform** (below), a one-line note, then the secondary way in. The card sits
  **above** the stats and chart so it is on screen at 390x844 without scrolling
  the panel; the chart stays but moves below.
- **The primary button depends on the platform** (`visitorPlatform`, which
  already orders the store buttons). Decided 2026-12, updating `docs/social.md`
  ("web before the store buttons") for Android:

  | Visitor | Primary | Secondary |
  |---|---|---|
  | Android | **Get the app, free** (Play) | text link "Or start your plan in the browser" |
  | iPhone / iPad | **Start my plan, free** (web) | iPhone beta button |
  | Desktop | **Start my plan, free** (web) | both store buttons |

  Android goes app-first because the app is the product (GPS recording and live
  sharing need it), a web sign-up still has to install later, and Play is
  measurable. iPhone stays web-first only while the app is TestFlight-only
  (install TestFlight, join the beta, install ours); when the App Store listing
  exists, iPhone moves to the Android row. Desktop visitors are not on the device
  that records runs. The note under the button follows the primary (`cta.appNote`
  on Android, `cta.note` elsewhere). This also gives a clean comparison later:
  Play installs on Android against web sign-ups on iPhone and desktop.
- **Follow** becomes the large outline button under the card (the existing
  `FollowControl large`), worded for the moment: "Follow, to see their next run
  here". It keeps its behaviour and storage rules untouched
  (`docs/live-sharing.md`, "The list lives in the visitor's browser").
- **`PinnedPromo` is not rendered when ended** (the card replaces it), and the
  card shows at every width, not only in the desktop side panel. `LiveWatchView`
  gains one optional `recap` slot and renders `panelFooter` before the chart when
  it is set; the in-app `LiveWatchModal` passes neither, so it is unchanged.
- The canvas's "7 cheers along the way" is dropped (cheers are out of scope).

### Copy (`liveShare.public.*`, en / fr / es)

French on this page **moves to `tu`**, like the app (see "Register" below);
Spanish stays informal (`tú`, never `usted`) and region-neutral; no em dashes;
"course" is for races and "sortie" for logged runs. New keys; the old
`endedTitle` and `endedBody` are removed with the card they belonged to:

| Key | en | fr (tu) | es |
|---|---|---|---|
| `recap.headline` | `{{distance}} in {{time}}` | `{{distance}} en {{time}}` | `{{distance}} en {{time}}` |
| `recap.pace` | `{{pace}} average` | `{{pace}} de moyenne` | `{{pace}} de media` |
| `cta.title` | Ready for your own finish line? | Et si c'était toi la prochaine fois ? | ¿Te animas con tu propia meta? |
| `cta.body` | Pick a race and a free plan takes you all the way there. | Choisis une course : un plan gratuit te mène jusqu'à la ligne d'arrivée. | Elige una carrera y un plan gratis te lleva hasta la meta. |
| `cta.button` | Start my plan, free | Créer mon plan, gratuit | Empezar mi plan, gratis |
| `cta.note` | Right here in the browser with a free account. Get the app later to record runs. | Directement dans le navigateur, avec un compte gratuit. L'appli viendra ensuite pour enregistrer tes sorties. | Aquí mismo en el navegador, con una cuenta gratis. La app llega después para grabar tus salidas. |
| `cta.appButton` | Get the app, free | Obtenir l'appli gratuite | Descargar la app gratis |
| `cta.appNote` | Your plan, GPS tracking and live sharing, in one free app. | Ton plan, le suivi GPS et le partage en direct, dans une appli gratuite. | Tu plan, el GPS y compartir en directo, en una app gratis. |
| `cta.webLink` | Or start your plan in the browser | Ou commence ton plan dans le navigateur | O empieza tu plan en el navegador |
| `follow.endedCta` | Follow, to see their next run here | Suivre, pour voir sa prochaine sortie ici | Seguir, para ver aquí su próxima salida |

**No time or effort claims.** The canvas's "in two minutes" is dropped: nothing
measures onboarding length (`docs/marketing.md` holds the copy commitments), so
the copy sells the destination (the finish line) instead of the effort. Any
future number must be measured first.

### Register: French says `tu` everywhere

Decided 2026-12: the watch page **and marketing** drop `vous` for `tu`, the
app's own register, so a visitor meets one voice from the live link through the
landing page to the app. Spanish was already `tú` everywhere. Done ahead of
this feature in its own PR (#403: the existing strings, the `i18n.test.ts`
register checks, `CLAUDE.md`, `docs/marketing.md`, `docs/live-sharing.md`), so
PR 1 only adds new strings, already in `tu`.

### Where the web CTA lands

Through `/get` (next section), which redirects to `/` with the watch-page UTMs
and one intent flag:

`/get?src=watch-ended-web&to=web&start=plan` →
`https://run.camboulive.solutions/?utm_source=live_share&utm_medium=watch_page&utm_campaign=race_link&utm_content=ended&start=plan`

- **Signed out** (the target visitor): `MarketingGate` opens `LoginScreen` in
  **signup** mode on first render when it sees `start=plan`, so one tap reaches
  the account form, not the marketing landing. Closing the modal leaves the
  landing. After sign-up the existing onboarding runs unchanged (intent step,
  race branch, health gate).
- **Signed in**: with a plan, `start` is read and dropped (a runner who already
  has one is never ambushed). Without one (a race-day runner, `inRaceDayMode`),
  the intent opens the same "get a plan" prompt that `RaceDayPlanRow` offers,
  once the store is reconciled, so the button never lands on nothing.
- **Consumed by onboarding too.** A visitor who signs up from this button goes
  through onboarding, which is where the intent is spent: if they then pick the
  race-day ("follow my race") branch, the leftover `start` must not reopen the
  "get a plan" prompt they just declined. `start` is consumed when onboarding
  begins.
- **How the flag survives the sign-up round trip.** Google/Apple OAuth leaves
  the page and returns to the origin, so a query-string read at the gate would
  be gone. `main.tsx` calls `adoptLandingFromUrl` before `<App/>`: `start=plan`
  is written to the **one landing stash** in `src/utils/landingIntent.ts`
  (`capturePlanIntent`; localStorage, 24-hour expiry, shared with the group
  invite, `docs/race-group.md`) and only that param is removed from the URL. UTMs
  stay, because PostHog reads them at pageview time. One stash means the latest
  tap wins (a plan tap replaces a pending invite and the reverse), and one
  sign-out / account-deletion clear covers both. The write is a result of the
  visitor pressing "Start my plan", i.e. storage needed to complete the action
  they asked for. Readers: `MarketingGate`/`App` peek it (`peekLandingAuth`: open
  sign-up), `RunningCoach`'s single claim (below) spends it. An email
  confirmation opened on another device loses it and the visitor meets the normal
  onboarding.
- **The signed-in reader** is `claimGroupJoin` in `RunningCoach` (one claim per
  session, after load and reconcile, never during onboarding or a recorder). A
  plan intent is spent on the spot: with a plan it is dropped; with none, race-day
  mode opens Home's "get a plan" prompt (`openRaceDayPlan`, shared with
  `RaceDayPlanRow`) and any other plan-less runner lands on the Plan tab's setup;
  with unsaved work on the log screen it is dropped without navigating.
  Onboarding spends it by beginning (the reader drops it while `onboarding`).
- Native builds never run this page (`VITE_NATIVE_BUILD`), so no native work.

### Every outbound conversion goes through `/get`

The flyer redirect (`docs/store-redirect.md`) already does what this page
lacks: a server-side count per tap (platform + a `src` slug, **no IP, no user
agent stored**, so no consent is needed), then a 302. Routing the page's store
buttons and plan buttons through it counts every tap, including iPhone taps
(TestFlight ignores query strings, so they are unmeasured today) and web-CTA
taps from visitors who never accept analytics.

What goes through it: every **store button** on the page (all placements:
idle, live, ended, sheet, race) and every **plan button** (web or app). The
"learn more" and footer site links stay direct (`siteLink`): they are not a
conversion.

**`routeScan` (`_shared/storeRedirect.mjs`) grows three things**, with the
printed flyers' behaviour unchanged (no new param means today's answer, pinned
by test):

- **`to`**: `auto` (default, the flyers: route by user agent) | `play` | `ios`
  | `web`. An explicit button goes where it says: a Play button tapped on a
  desktop still opens Play. The `platform` column stays the *visitor's* device,
  so that case is visible in the counts.
- **A campaign profile by `src` prefix.** For `watch-*`, the Play target is
  **the URL `playStoreLink(placement)` builds today** (the watch tags appended
  straight to the listing URL, so the existing Play Console series keep their
  names) **plus** `&referrer=utm_source=<src>&utm_medium=watch_page`, which the
  app reads back to count the link type (`docs/link-source.md`); a test in
  `storeRedirect.test.ts` pins that. With no `to`, a `watch-*` src routes by device like any flyer; the slug's own target is only a label.
  The web target gets the same tags. Every other `src` keeps the flyers'
  `utm_medium=qr` in `referrer=`. No new param a caller could abuse.
- **Parsing rules**: `to` is the source of truth when it disagrees with the
  target named in the slug; an unknown `to` means `auto`. `utm_content` is taken
  from the slug only when it is one of the known placements, else omitted.
- **Web pass-through, whitelisted**: only `start=plan` is appended, to the **web**
  target (PR 2 adds `race=<editionId>`, validated like `landingIntent`'s edition
  ids: `^[a-z0-9][a-z0-9.-]{0,159}$`); anything else is dropped. The host is fixed, so this is not an open redirect.

`src` slugs are `watch-<placement>-<target>` (`watch-ended-play`,
`watch-ended-web`, `watch-race-ios`, …), under the 40-character cap.
`storeLinks.ts` builds them (`getLink(placement, to, intent?)`) and its test
asserts no link can carry the share token. The page sets `no-referrer`, so
`/get` never sees the watch URL either.

Edges, so they are not rediscovered as bugs:

- `/get` is a CloudFront behaviour on the production origin only. On a PR
  preview or a local origin `storeLinks` falls back to today's direct links
  (the same origin check `edgeWatchUrl` uses).
- One extra hop through an edge function before the store opens (a cold start
  can add about a second). Accepted: it is the price of counting.
- `isBot` drops link-preview fetchers and in-app agents naming WhatsApp,
  Telegram, Slack or Discord from the **count** (never from the redirect). Watch
  links travel through exactly those apps, so PR 1 checks real in-app browser
  agents on both platforms and narrows the pattern if a real tap is dropped.
- Counts land in `qr_scans` next to the flyers. The weekly digest lists the top
  20 `src` values, so watch taps show up there; splitting flyers from the watch
  page in `admin_metrics()` is a small follow-up migration, not part of PR 1.

What is and is not measurable after this:

- **Taps**, by placement, target and visitor platform: `qr_scans` (everyone).
- **Play installs** by `utm_content`: Play Console (unchanged names).
- **iPhone installs**: still unmeasured until the App Store listing (then
  `APP_STORE_PROVIDER_TOKEN`, `docs/store-redirect.md`).
- **Web sign-ups after a tap**: PostHog's initial UTM person properties, only
  for visitors who accept analytics.
- No new telemetry events (`track()` is dead on the public page).

### Tests (D)

- `storeLinks.test.ts`: slug per placement and target, the preview/local
  fallback to direct links, no token in any link.
- `storeRedirect.test.ts`: today's flyer URLs unchanged with no `to`; each `to`
  override; the `watch-*` profile's tags; the web pass-through keeps only
  `start=plan` and a valid `race`, drops everything else, and never changes host.
- `landingIntent.test.ts`: plan round trip, one stash with the join (latest tap
  wins), only `start` stripped, UTMs kept, consumed once, storage blocked;
  `RunningCoach.joinCarry.test.tsx` covers the reader.
- `MarketingGate.test.tsx`: `start=plan` opens the signup modal; absent opens
  nothing.
- `PublicWatch.test.tsx`: ended state shows recap, the primary button per
  platform (Android app-first, iPhone and desktop web-first), large Follow, no pinned row; live and idle unchanged; a run with no
  trace; `km: 0`; hrefs contain no token.
- `i18n.test.ts` passes untouched (register, em dashes, key parity en/fr/es).
- By hand: 390x844 and desktop, three locales, dark palette, notched device for
  the card's bottom padding (`--safe-bottom`), screenshots in the PR.

## B: race context (PR 2)

### Who gets it

Race-day mode only (`inRaceDayMode`: `settings.liveFirst` and no plan), the
runner who installed to be followed on one race. The race is a **participation,
never a plan target** (`docs/live-sharing.md`, "Race-day onboarding"), so its
`editionId` already lives on a wishlisted `Participation`. A runner with a plan
and a RACE session is not covered; the same column would serve them later by
reading the session's `editionId` (noted, not built).

`raceDayEdition(parts, settings, plan, startedAt)` joins `src/utils/raceDay.ts`:
returns the `editionId` of the single wishlisted participation whose `raceDate`
equals the local date the run **started**, else `null`. **Two matches the same
day is no match** (a festival with a 10K and a half): never guess which race
a link names.

### Data path

1. **Migration** (`supabase migration new live_runs_race_edition`, never
   hand-timestamped): `alter table public.live_runs add column if not exists
   race_edition_id text` with a named length check
   (`live_runs_race_edition_id_len`, 1 to 160, matching `slug-YYYY-MM-DD[-km]`). No foreign key: editions are corrected in place and
   occasionally deleted, and a dangling id must simply resolve to nothing. No
   index: it is only ever read off the user's own row. `live_runs` already
   grants the client table-level insert/update and `service_role` all, so no
   new grant is needed. `live_publish_append` is untouched.
2. **Publisher** (`src/live/publisher.ts`): `PublishArgs.raceEditionId`, written
   on the **INSERT only**. A run's race is fixed when the row opens; UPDATEs and
   the native append never carry it, so the Android uploader needs no change.
   `missingColumn()` learns `race_edition_id` and drops it silently on PGRST204
   (nothing to un-offer in the UI: the page just shows no race), with its own
   module-level latch (`raceEditionColumnMissing`) like the other two columns,
   so the next run or a recovered one doesn't hit the same error. The
   **unnamed** PGRST204 fallback returns the newest droppable column **still in
   this payload**, in the order `race_edition_id` (INSERT only, if not yet
   dropped), then `share_public`, then `publish_token`, and null when nothing is
   left: a constant guess would either never drop the real missing column on an
   UPDATE (which never carries `race_edition_id`) or loop on an already-dropped
   one. The retry cap is per loop: 3 on INSERT (three droppable columns), 2 on
   UPDATE. A recovered run
   re-inserts and re-resolves from its own start time, so a restart after
   midnight still names the race.
3. **Recorder wiring**: the run's start time exists only inside the tracker
   (`rt.runWindow().startedAt`), so `RunningCoach` passes a **resolver**,
   `raceEditionFor(startedAt)` (closing over participations, settings, plan and
   the notice flag), into `LiveRunTracker`, which reads it through a ref
   updated on render (so answering the notice and starting in the same handler
   never inserts from a stale closure) and calls it on each publish;
   `writeRow` uses the result only when it inserts. A recovered run therefore
   resolves from its own start time. Two notices:
   - The share panel gets one line when a race will be named ("Your link will
     show that you are running the {race}"), rendered **only from the same
     gated value the publisher receives** and only for a verified edition (the
     client catalogue cache carries `verified`), so it never promises a race
     the page won't show.
   - **A one-time acknowledgement for runners whose sharing is already on.** The
     switch persists (`LIVE_SHARE_KEY`) and is restored on mount, so such a
     runner can start a broadcast without ever opening the panel. A synced flag,
     `raceNameNoticeSeen`, gates the feature. It is the **inverse** of the coach
     signposts (`coachIntroSeen`: absent means never show): here **absent means
     unseen**, so every existing account, which has no value, gets the notice
     (read it as `!== true`). Until it is `true`
     `raceDayEdition` is passed as `null`, so **no broadcast names a race before
     the runner has seen the notice**. The notice is a short confirm on the
     race-day Start path (`ModalOverlay` + `ConfirmButtons`, registered with
     `useDismissable`) that says what the link will show; any answer spends it
     (acknowledgement only, no opt-out, per the "no toggle" decision), and
     closing it without answering leaves the flag unset, so the race is simply
     not named that run and the notice returns on the next one. It uses the
     recorder's deferred-start pattern (`pendingStartRef`) and follows
     `HrNudgeSheet`'s precedent exactly: the answer starts the run, while back /
     Escape abandons the Start (nothing is lost, and the notice shows again on
     the next Start). **Sheet order** on Start: the background-location
     prominent disclosure first (Play requires it to lead, `guardedStart` /
     `acceptDisclosure`), then this notice, then the HR nudge. `pendingStartRef`
     holds a single deferred function, so the chain is an explicit sequence,
     one sheet at a time, each step handing the same start on.
   - **Spent earlier when possible**: on the race-day onboarding `liveLink`
     step, which gains a general line ("your link can show the race you're
     running"), since the flag is not tied to one race. Onboarding commits only
     on completion, so the step sets `live.raceNoticeShown = true` on the
     onboarding result **only when it actually rendered that line**, and
     `onboardedSettings` writes `raceNameNoticeSeen: true` from it, never a
     mid-wizard save. A runner who skips past `liveLink` ("Skip" jumps to the
     health gate), backs out to a plan branch or abandons onboarding keeps the
     flag absent, fails closed, and meets the notice at the start instead.
4. **`live-watch` read** (single `GET`/path read only; the batch is untouched):
   - The ledger-path select adds `race_edition_id`. The existing 42703 branch
     answers `notLive()` for any missing column, which would blank **every**
     link during the deploy gap, so the new column gets its own handling: on a
     42703 naming `race_edition_id`, latch `raceColumnMissing` for five minutes
     (then probe again), log once, and re-read without it. The legacy path never names it.
   - A visible row (same gates as today: `share_public`, 6h window) is passed to
     the pure `resolveRaceContext` in `supabase/functions/_shared/liveRace.mjs`
     (Deno + Vitest, the `liveWatchBatch.mjs` pattern), fed by two catalogue
     reads with the service role: the edition with its race, and the **next
     edition**.
   - **Verified only.** Both the race and the edition must be `verified = true`,
     else no race context. Contributed rows are user text, and this is a public
     page about a stranger; an unverified race simply gets today's page until
     `validate-contribution` verifies it.
   - **Honest-date guard.** The edition's date must be within one day of the
     run's `started_at`. A stale id or a tampered client therefore cannot hang a
     race name on an ordinary training run.
   - **Next edition**: the earliest verified edition of the same `race_slug`,
     dated after the raced edition **and not in the past**, whose distance is
     within the catalogue's own +/-5% match (the rule `matchingEditions` mirrors).
     Absent when the organiser has not announced one: nothing is ever derived by
     adding a year.
   - The **catalogue lookup** (race, edition, next edition) is cached in the
     isolate per edition id (10 minutes, 500 entries, negatives included),
     because the page polls every 30s per viewer and the catalogue changes
     weekly. The date guard is **not** cached: it runs per request against that
     run's `started_at`, so a mismatched run can neither borrow context cached
     for a valid one nor poison it.
   - **The raw column never leaves the function.** `serveRun` today spreads
     every selected column except `share_public` into the response
     (`const { share_public, ...run } = data`), so a naively added
     `race_edition_id` would be sent to every visitor. The response is instead
     built by a pure helper in `_shared/liveRace.mjs` (`publicRun(row, race)`)
     that copies **only** the allowed fields, as `answerEntry` does for the
     batch, and its test asserts `race_edition_id`, `user_id`, `share_public`
     and `publish_token` are absent whatever the row holds. The client-side
     `Omit` type below is a second guard, not the first.
   - Response: `run.race = { name, distanceKm, next: { editionId, date } | null }`,
     present only on a visible run, so it adds no oracle (an invisible run is the
     same `{ live: false }`). It is on `ended` rows too, so the finish recap can
     name the race.
5. **Types**: `LiveRunRow` gains `race_edition_id?`; `PublicLiveRun` becomes
   `Omit<LiveRunRow, "user_id" | "race_edition_id"> & { race?: PublicRace }`, so
   the raw column can never type-check onto the wire. `WatchSummary` (the batch
   type derived from it) omits `race` too, since the batch never sends it.

### What the watcher may learn

| Learns | Never |
|---|---|
| The race's public catalogue name | the account id, the raced edition's id |
| Its official distance | goal time, participation status, plan, name |
| The next edition's id and date (public catalogue) | the runner's other races or history |

The link holder already knows who the runner is (they were sent the link), and
the map already shows where. The race name adds identity of the *event*, not of
the account. `answerEntry` whitelists fields, so the follow list's batch cannot
leak `race` by accident; a test pins it.

### The page

- **Header**: "Racing now" over the race name replaces "Live run" (still a
  single line, truncating). The Live dot stays.
- **Progress** under the header: a bar and `km 14.2 of 21.1` from `stats.km` and
  the catalogue distance, plus `Expected finish around 10:47`. Pure
  `raceProgress` (`src/watch/raceProgress.ts`):
  - fraction clamped to 99% until `ended` (GPS reads long against the official
    distance); at or past the distance but not ended it says "final stretch"
    rather than 100%;
  - expected finish = the position's `updated_at` + remaining km x the run's
    **average** pace (not `curPace`, which is noise at a gel station), shown in
    the **viewer's** local time; hidden below 1 km or 5% done, while paused or
    quiet (`liveRowState`), when pace is 0, or past the distance;
  - never claims a goal or a target time: those are private.
- **Map and stats**: unchanged. No course line.
- **CTA section** (live and ended, state matrix below), copy keys `race.*`:
  - en: title `Be on the {{race}} start line in {{year}}`, body `A free plan,
    built around the {{year}} race date, gets you there.`, button `Get a plan
    for this race`, note `Opens the race in your browser with a free account.`
  - fr (tu): `Sois au départ de {{race}} en {{year}}`, `Un plan gratuit, calé sur
    la date de l'édition {{year}}, pour te mener jusqu'au départ.`, `Obtenir un plan pour cette
    course`, `S'ouvre dans ton navigateur, avec un compte gratuit.`
  - es: `Estarás en la salida de {{race}} en {{year}}`, `Un plan gratis, ajustado
    a la fecha de la edición de {{year}}, que te lleva hasta la salida.`, `Conseguir un plan
    para esta carrera`, `Se abre en tu navegador, con una cuenta gratis.`
  - The canvas body ends "like the one this runner followed". **Drop that
    phrase:** a race-day runner has no plan by construction (`inRaceDayMode`),
    so it would be false for everyone this feature serves.
  - The canvas note "Opens the race in the app, or the store if you don't have it
    yet" **cannot be built honestly**: there is no https deep link into the app
    (see above). The race card follows D's platform split: on iPhone and desktop
    the button goes to the web app with the race
    (`/get?src=watch-race-web&to=web&start=plan&race=<next.editionId>`); on
    Android the primary is the app (`watch-race-play`) with the web link as the
    secondary. **The race does not travel through Play** (reading the install
    referrer in the app is not built), so the Android note says where to find
    it: en `Free. Find the {{race}} in Races once it's installed.`, fr `Gratuite.
    Retrouve {{race}} dans Courses une fois installée.`, es `Gratis. Encuentra
    {{race}} en Carreras cuando la instales.` A native deep link is deferred,
    see "Later" below.

| State | CTA |
|---|---|
| Race, `next` present, live/paused/quiet | race card (pinned row on phones, as the canvas) |
| Race, `next` present, ended | race card **replaces** D's generic "Your turn?" |
| Race, `next` null (none announced) | D's generic card (ended) / today's pinned row (live): no guessed date |
| No race (not race-day mode, unverified, mismatch) | today's page / D |

### Landing the race

The web button's `/get` link carries `race=<editionId>`, which `/get` passes
through to `/`. `landingIntent`
validates it (`^[a-z0-9][a-z0-9.-]{0,159}$`; a dotted id like
`…-2026-10-04-21.1` is in the tests) and stashes it with `start`. The client
pre-picks only a **verified** edition, so a crafted link cannot surface an
unverified contribution (decision 3).

- **Not onboarded**: `OnboardingWizard` pre-selects `intent: "race"` when none is
  saved, jumps to the race step with the edition already picked (resolved with
  `listKnownRaces({ editionIds })` and applied through the same handler a search
  pick uses), goal step next. The intent step stays reachable via Back and the
  health gate is untouched. An id that no longer resolves falls back to the
  normal picker silently.
- **Onboarded and signed in**: `RaceSheet` is mounted only by `RacesView` (it
  needs that view's handlers), so after `isStoreReconciled()` `RunningCoach`
  sets a pending-open intent and calls `goTab("races")`; `RacesView` consumes
  it and opens that edition's sheet. Nothing is written automatically (the
  sheet's own buttons stay the visitor's choice). The new intent state joins
  the `goHome` reset, as CLAUDE.md requires for navigation intent.
  (`RunningCoach` calls `setTab("races")`; `goTab` is its name in the `shared`
  bag.) `RacesView` opens a sheet from a race object, and a linked edition may
  not be in the runner's catalogue cache, so it first resolves it with
  `listKnownRaces({ editionIds })`, verified only, then opens.
- **Which reader acts.** Two readers see the stash: the wizard and the
  `RunningCoach` reader. The `RunningCoach` reader acts **only when
  `settings.onboarded`**; the wizard consumes `start` on mount and only
  **peeks** `race`, which it needs for the pre-pick. An onboarded race-day
  runner arriving with both `start=plan` and `race=` gets the race's sheet
  only (its buttons include making it the plan's target), never both prompts.
- Consumed on first use and cleared on sign-out; a stale stash never opens
  anything in a later session.

### Deploy ordering

Functions deploy on merge, migrations minutes later, the app bundle only when
promoted (`docs/release.md`), with no ordering between them. Every pairing
degrades to today's page, never to an error:

| Ahead | Behind | Result |
|---|---|---|
| `live-watch` | migration | latched, re-read without the column, no race context |
| app (insert) | migration | PGRST204 dropped, no race stored |
| migration | everything | column null, no race context |
| page | old `live-watch` | no `run.race`, today's page |
| old bundle on another device | any | never writes the column |

PR 1 needs no migration. Its one backend piece, the `get` function, deploys on
merge and is backward compatible: an old page never sends `to`, and a new page
meeting an old function is routed by user agent and still counted, so no
pairing breaks a tap.

### Tests (B)

- `liveRace.test.ts` (pure): verified-only, date guard +/-1 day, next-edition
  selection (+/-5% distance, strictly later, not in the past, none announced),
  unknown/dangling id, response never contains the raced edition id or any
  `user_id`.
- `liveWatchBatch.test.ts`: `answerEntry` never emits `race`.
- `publisher.test.ts`: `race_edition_id` on insert only, never on update, PGRST204
  drops it without the share-public callback, recovered run re-inserts it.
- `raceDay.test.ts`: `raceDayEdition` (race day, other day, two the same day,
  plan present, no edition id).
- `raceProgress.test.ts`: clamp at 99%, final stretch, each hide condition,
  viewer-timezone formatting.
- `PublicWatch.test.tsx`: race header, progress, both CTA states, no `race`
  field renders today's page, hrefs carry the edition and no token.
- `OnboardingWizard` / `RunningCoach` tests: pre-picked race, unresolvable id,
  onboarded visitor opens the sheet once.
- Deno `typecheck:supabase` for the function; `src/migrationConventions.test.ts`
  and `migrations.test.ts` cover the file. There are no database tests, so
  after merge a read-only `execute_sql` confirms the column, and one real
  race-day-mode run on a device (or a seeded row) confirms the page end to end
  before promotion.
- No live-model evals: nothing here touches the coach.

## PR split

1. **PR 1: D.** `PublicWatch` ended state, `LiveWatchView` recap slot,
   `AppPromo` ended card with the platform split, `storeLinks.ts` through
   `/get`, the `get` function's `to` / profile / pass-through
   (`_shared/storeRedirect.mjs`), `landingIntent.ts` (`start` only),
   `MarketingGate` signup-on-arrival, en/fr/es copy,
   tests, docs (`docs/store-redirect.md` too), and a line in
   `public/privacy.html` for the `/get` tap count and the `sessionStorage`
   stash on `/`. Built on #403 (French `tu` everywhere, merged first). No migration. The `get` function
   deploys on merge, before the page reaches production on promotion, and stays
   backward compatible for the printed flyers.
2. **PR 2: B.** Migration, publisher, `raceDayEdition` and its wiring,
   `live-watch` + `_shared/liveRace.mjs`, page UI and `raceProgress`, `race`
   in `landingIntent`, onboarding/`RunningCoach` landing, share-panel
   disclosure, `public/privacy.html` ("Sharing a run live" now says the link can
   name the race), docs. If review size asks for it, split along the deploy
   line: **2a** migration, `live-watch`, `liveRace.mjs` and their tests (nothing
   writes the column yet, so nothing is exposed); **2b** the publisher wiring,
   **together with** the share-panel disclosure and the privacy page, then the
   page and landing. **The publisher never ships ahead of the notices that tell
   a runner their link can name the race.**

Docs updated with the code: `docs/live-sharing.md` (Shape table, "The public
page promotes the app", and a new "What the watcher may learn" section),
`CLAUDE.md` (a carve-out in the one-time signposts rule: a **disclosure** such
as `raceNameNoticeSeen` reads absent as unseen and fails closed, the opposite of
a signpost, so nobody "fixes" it back; in PR 2), `docs/races.md` (the
page reads verified editions), `docs/social.md` (status; it lives on PR #376's
branch), this file reduced to what is built.

## Later: native deep link (deferred, not planned)

Decided to skip for now; kept here so it is not re-derived. Opening the app
from an https link would need: `assetlinks.json` and `apple-app-site-association`
served from `run.camboulive.solutions` (CloudFront, Terraform), Android intent
filters with `autoVerify` and the iOS associated-domains entitlement (a store
release for both), and URL handling next to `classifyAuthUrl` that opens the
race's `RaceSheet`. It only helps a visitor who already has the app installed,
which is the minority of people opening a stranger's link, so the web path
stays the default. If it is built, the web CTA remains the fallback.

## Decisions (settled)

1. **Native deep link**: skipped, see "Later". PR 2 is web plus store only.
2. **Naming the race**: on by default when race-day mode matches, disclosed on
   the share panel and by a one-time notice, no second toggle.
3. **Unverified races** get no race context until verified.
4. **Register**: French says `tu` everywhere, watch page and marketing
   included (#403); Spanish stays `tú`.
5. **Copy**: no time claims; "like the one this runner followed" dropped; CTAs
   sell the finish line and the start line instead.
6. **Race-day mode only** in PR 2; runners with a plan and a RACE session are a
   follow-up on the same column.
7. **Platform split**: Android app-first, iPhone (until the App Store listing)
   and desktop web-first, for both D and B.
8. **Every store and plan tap goes through `/get`**, counted server-side;
   site links stay direct.

## Built in PR 1: differences from the design above

- The plan intent lives in the existing `landingIntent.ts` stash (localStorage,
  24 h) instead of a `sessionStorage` variant, read by the one claim in `RunningCoach`.
- `/get` passes only `start=plan` through; `race` waits for PR 2.
- `EndedPromo` became `EndedCard`; `PinnedPromo` lost its `ended` prop (never
  rendered when ended). Elevation is its own tile under Follow, not in the recap line.
- A plan-less runner outside race-day mode lands on the Plan tab's setup.
- A `watch-*` src with no `to` routes by device; the slug target is a label only.
