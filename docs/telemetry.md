# Telemetry (analytics + crash reporting)

Telemetry is **vendor-agnostic at the call sites and off by the time it reaches
the network**. The app only ever talks to one seam, `src/telemetry/index.ts`;
the vendor lives behind it in a single adapter (`src/telemetry/posthog.ts`, the
only file that imports an SDK). Swapping vendors means replacing that adapter and
nothing else.

The provider is **PostHog** (product analytics *and* error tracking in one SDK).
It is **off until keyed**: without `VITE_POSTHOG_KEY` the adapter reports itself
unconfigured and the whole module is a no-op — and `posthog-js` is a dynamic
import, so it isn't even fetched until telemetry activates at runtime (it stays
out of the main bundle and out of any keyless build).

## Configuration

Set at build time (e.g. `.env.local`), same pattern as `VITE_MAPTILER_KEY`:

| Env var              | Required | Default                       | Notes |
| -------------------- | -------- | ----------------------------- | ----- |
| `VITE_POSTHOG_KEY`   | yes      | — (telemetry off without it)  | PostHog **project API key** (public, client-side). |
| `VITE_POSTHOG_HOST`  | no       | `https://eu.i.posthog.com`    | EU Cloud by default (privacy hosting). Use `https://us.i.posthog.com` or a self-host URL to change region. |
| `VITE_APP_ENV`       | no       | `development`                 | Tags every event + crash with an `environment` super property. The deploy workflows set `production`; the PR-preview workflows set `preview`; unset (local builds) is `development`. |

The PostHog SDK is initialised with **pageviews and pageleaves ON** — the
standard web-analytics events that drive visitor/session counts and PostHog's
**Web Analytics** tab. Both are part of the core bundle (no remote fetch), so
they satisfy our CSP and also fire inside the native WebView (one `$pageview`
per app open — there's no router). Alongside them the app still sends its small
curated set of explicit events (`run_logged`, `plan_generated`, …).

Three capture features are deliberately **off**, each for a concrete reason —
don't flip them without reading this:

- **`autocapture`** — records the visible text of clicked elements (`$el_text`),
  which in this app can include race names and run details. That's exactly the
  free text the telemetry policy never sends, so autocapture stays off. (If you
  ever need it, strip text via `sanitize_properties` first.)
- **`capture_exceptions`** (PostHog's *automatic* exception capture) — lazy-loads
  `exception-autocapture.js` from PostHog's asset host, which
  `disable_external_dependency_loading` + our CSP (`script-src 'self'`) block, so
  it would silently never load. Crashes are captured with the **bundled**
  `captureException` API instead (see *Crash reporting* below).
- **`disable_session_recording: true`** — the recorder is another remote bundle
  blocked by the same CSP, and recording sessions is a much larger privacy
  surface. Enabling it would need a `script-src` relaxation and a fresh consent
  review.

`capture_heatmaps`, `capture_dead_clicks` and `capture_performance` are set to
`false` explicitly rather than left to their defaults: we use none of them, and
they are product analytics, so they must not ride along on a crash-only consent
(or get switched on by PostHog's remote config).

`person_profiles: 'identified_only'` (anonymous events don't create Person
profiles — count unique users by `distinct_id` instead).

Every event (and every crash) carries two super properties: `environment`
(above) and `native` (true in the Capacitor shell). **PR previews send to the
same PostHog project as production** — filter on `environment = 'production'` in
your insights to exclude preview/local noise. Vite's own `MODE` can't tell
production from preview (both are a `vite build`), which is why `VITE_APP_ENV` is
an explicit var.

**Two gotchas if events don't arrive:**

- **CSP.** PostHog's host is allow-listed in `connect-src` in `index.html`
  (`https://*.i.posthog.com`, covering EU + US). Without it the browser / Android
  WebView silently blocks every request and you'll see nothing. We also set
  `disable_external_dependency_loading: true` so PostHog never injects remote
  `<script>`s, keeping `script-src 'self'`. If you point `VITE_POSTHOG_HOST` at a
  self-hosted/custom domain, add it to `connect-src` too.
- **Region must match the key.** The default host is **EU** (`eu.i.posthog.com`).
  A **US** project's key only works against `https://us.i.posthog.com` — set
  `VITE_POSTHOG_HOST` accordingly. The `*.i.posthog.com` CSP already allows both.

## Consent model

**Two channels, both opt-in.** Crash reports and product analytics are separate
consents with separate switches, because they are separate asks: plenty of people
will help fix a crash without wanting their usage measured. Neither is on until
the user says so — nothing is pre-ticked, so the first-run answer is a real
choice either way.

- **Where the choice is made.** Both are answered by the first-run
  `ConsentBanner` (`src/components/ConsentBanner.tsx`), which is the *gate*
  (self-renders nothing unless telemetry is configured and the analytics key is
  still `unset`) and picks one of two presentations:
  - **native** → `ConsentScreen` (`src/components/ConsentScreen.tsx`), a
    full-screen first-run screen with one switch per channel, both off, and a
    single **Continue**. Continuing untouched is a complete refusal, which is why
    there is no separate "skip". It renders over the login screen, before the
    back/Escape dispatcher exists, so — like `OnboardingWizard` — it deliberately
    does **not** register `useDismissable`.
  - **web** → the compact bottom bar. A full-screen interstitial over the
    marketing landing is the wrong trade, so Accept/Decline there answers both
    channels together. The two buttons share one look, so neither answer is steered.

  Either way the choice is changeable any time in **Settings → Privacy**, which
  carries the same two toggles.
- **Consent is per-device**, in `localStorage`, deliberately *not* in the synced
  app_state blob: consent to store data on a device is inherently per-device, so
  a fresh browser should ask again. Two tri-state keys, `"1"` granted / `"0"`
  denied / **absent = undecided** (reads as not consented):

  | Key | Channel | Absent means |
  | --- | ------- | ------------ |
  | `rc_telemetry_consent_v2` | Product analytics. Also the "has the user been asked?" flag — the first-run UI shows while it is `unset`. | undecided → off |
  | `rc_crash_consent_v1` | Crash reports. | **inherits the analytics key** |

  That inheritance is the upgrade path: the single choice these replaced covered
  *"usage analytics and crash reports"*, so an install that already answered keeps
  that answer for both — nobody is re-asked, and a "no" is never quietly upgraded
  to a "yes". The first explicit crash answer ends the inheritance.
  (`rc_telemetry_consent_v2` is itself a rotation: the old opt-out build
  *auto-wrote* the v1 key, so a v1 value meant "defaulted", not "agreed".)
- **Read them through the seam**, never off `localStorage`: `getConsent()` /
  `getConsentDecision()` (analytics), `getCrashConsent()` /
  `getCrashConsentDecision()` (crashes, inheritance applied). Write with
  `setConsent`, `setCrashConsent`, or `setTelemetryConsent({analytics, crashes})`
  — the first-run UI uses the last one so it can never leave one channel written
  and the other undecided. Every write re-syncs the provider.
- **Crashes are auto-reported on both platforms, gated on the crash channel.** A
  crash — a React render error, or an uncaught window `error` /
  `unhandledrejection` — is captured via the bundled `captureException` whenever
  `getCrashConsent()`, and never otherwise. The rule is identical on web and
  native. The `ErrorBoundary` still shows a friendly crash screen (reload +
  copy/email-trace escape hatch); it does not ask *per crash* (that native-only
  "Send report" prompt was removed when native moved to auto-report). PostHog's
  *automatic* exception capture stays off (blocked by our CSP — see above), so
  crashes ride our own handlers, not the remote bundle.
- `track()` / `identifyUser()` are gated on the **analytics** channel.
  `captureError()` is gated by its call sites on the **crash** channel (the
  `ErrorBoundary` and the web global handlers). Keep that split when extending —
  a new automatic collection surface belongs to whichever channel it measures,
  and if it isn't clearly one of the two it needs its own consent, not a
  borrowed one.
- **A crash-only consent must stay crash-only.** The SDK is opted in whenever
  *either* channel is granted, so the automatic web events ($pageview /
  $pageleave) follow the analytics channel through `set_config` rather than
  opt-in state — including on the defensive opt-in inside `captureError`, which
  would otherwise emit the deferred initial pageview for someone who only agreed
  to crash reports. `capture_heatmaps`, `capture_dead_clicks` and
  `capture_performance` are off explicitly for the same reason (they are
  analytics, and they are otherwise reachable from PostHog's remote config).

## What's wired today

- `initTelemetry()` / `installGlobalErrorHandlers()` — `src/main.tsx`.
- `ErrorBoundary` around `<App/>` — `src/main.tsx` / `src/components/ErrorBoundary.tsx`.
- First-run opt-in `ConsentBanner` (native: the full-screen `ConsentScreen`) +
  `identifyUser` / `resetUser` on auth — `src/App.tsx`.
- Events (`onboarding_completed` `{intent:"race"|"fitness"|"live"}`, `run_logged`, `plan_generated`,
  `race_target_set`, `race_completed` `{source:"manual"|"auto"}`,
  `plan_race_added` — a secondary race folded into the plan; the old
  `race_bridge` event is superseded by `whats_next_*` below) —
  `src/RunningCoach.tsx`. Limited: counts/enums only, never race
  names/notes/times. `plan_race_added` carries no properties (there is no race
  priority/tier). **`run_logged` `{count, source}` is the "new run tracked"
  signal** — `source` is `"gps"` for a live-tracked run, `"manual"` for a
  hand-logged one, or the import provider — so filter `source = 'gps'` for runs
  recorded with live tracking.
- Overdue plan sessions (`docs/reminders.md`): `overdue_shown` `{count}` — fired
  once per change in the size of the backlog *per app session*. The
  last-reported value is module scope, NOT a component ref: Dashboard remounts
  on every tab switch and on the header brand-mark reset (`homeNonce`), and a
  ref would re-fire on each, inflating the metric. So it reads as
  "how many people are carrying open sessions and how many" — and
  `overdue_resolved` `{action:"done"|"skip"|"change"}` when one of the card's
  actions is used (`"change"` replaced `"coach"` when "Adjust my plan" began
  opening the Change my plan sheet) (`src/views/Dashboard.tsx`). Counts and an enum only, never a
  session date or description. These two are the retention loop's own metric:
  the point of the feature is that a backlog gets resolved rather than silently
  abandoned.
- "What's next?" (`docs/races.md`): `whats_next_shown` `{variant:"afterRace"|
  "raceFirst"|"manual"}` when the sheet mounts; `whats_next_answered`
  `{variant, feeling?:"fired"|"steady"|"breather", choice:"race"|"improve"|
  "lighter"|"later", target?:"faster"|"further"|"healthy"}` for any answer
  (`later` is "Not now" and back); `open_plan_extended` `{}` when
  `runPlanAutomation` appends the next blocks; `open_plan_autostarted`
  `{hadRuns:boolean}` when it starts a plan for a runner who never answered
  (`src/RunningCoach.tsx`). Enums only, never a race or a time.
- "Change my plan" (`docs/training-plan.md`): `plan_change_opened`
  `{source:"plan"|"overdue"|"notification"|"widget"}` when the sheet is opened, and
  `plan_change_picked` `{choice:"goal"|"avail"|"style"|"session"|"coach"}`
  for the answer (`src/views/PlanView.tsx`, `src/RunningCoach.tsx`). Enums
  only. It answers whether runners now find how to change their plan, and
  which change they come for.
- `debrief_answered` `{answer:"ran"|"didnt"|"moved"|"feel"}` — the post-race
  debrief card on Home (`src/views/Dashboard.tsx`, `docs/training-plan.md`).
  An enum only: never the time, the race or the effort chosen.
- `plan_session_edited` `{action:"update"|"add"|"delete", warnings, moved?,
  swapped?, retyped?, resized?}` — a manual plan edit (`docs/training-plan.md`).
  `warnings` is how many validator heads-ups the runner saved through.
- `did_it_picked` `{choice:"details"|"saved"|"tick"}` — the answer to "I did
  it" on a plan session (`src/modals/DidItSheet.tsx`, Home and Plan): add the
  run's details, pick a saved run, or just tick it off. An enum only. It
  replaced three buttons on the card, so it says which of them was needed.
- `session_reconciled` `{moved, gap}` — a run already in the log was named as
  the one that settled a plan session ("I did it" → "Pick a run I already
  saved", or an overdue row's link; `ReconcileSheet`).
  `gap` is the whole-day distance between the run and the session (0-3, see
  `MATCH_WINDOW_DAYS`) and `moved` whether the session was re-dated onto the
  run's day. A boolean and a small integer only — never a date or a description.
  It measures whether the reconcile route is used at all, and how far off the
  plan real training days fall.
- Share card (`docs/share-card.md`): `share_card_opened` `{entry, preselected}`
  when the builder mounts, and `share_card_shared` `{entry, preselected, chosen,
  event, prepMs, writeMs, waitMs, sheetMs}` on each hand-off
  (`src/share/shareEvents.ts`). Enums and millisecond timings only, never run
  data. The timings say where a slow Share spends its time ("Speed").
  `entry` is `finish`, `detail` (a run) or `progress`, `toast`, `stats`, `story`
  (the cards that are not a run's); `preselected`/`chosen` are `route`, `number`,
  `week`, `badge`, `badges`, `stats` or `year`.
- `live_run_started` `{}` — fired the moment a live GPS tracking session
  actually begins (after the disclosure / permission / HR gates and the
  countdown, never on Resume) — `src/modals/LiveRunTracker.tsx`. Pairs with
  `run_logged {source:"gps"}` as a start→save funnel.
- `live_run_stopped` `{km, durationSec}` — the runner taps Finish
  (`src/modals/LiveRunTracker.tsx`). Completes the start→finish funnel with
  `live_run_started`: a start with no stop is the lost-recording signal (app
  killed mid-run). Limited: distance/duration numbers only, never coordinates.
- Live sharing: `live_share_enabled` / `live_share_disabled` `{from}` when the
  runner turns the per-device sharing switch on or off (`from`: `recorder`, or
  `race_week` when the race-week card turned it on with a sent link) — since the standing
  link (2026-09) that switch is also what publishes a run to it, so those two
  are the per-run visibility signal. `live_share_link_created` `{}` now fires
  roughly once per account (claiming the address), and
  `live_share_link_rotated` `{}` when they replace it — it supersedes
  `live_share_link_revoked`, which meant withdrawing a per-run link and no
  longer exists (`src/modals/LiveRunTracker.tsx`). No properties at all, and in
  particular **never the token** — it is the whole authorization for that page,
  so it must not reach an analytics vendor any more than a password would.
  That covers the automatic pageview too: `before_send` (`src/telemetry/scrub.ts`)
  strips every URL property to origin + path and redacts `/watch/<token>` and
  `/join/<token>` (any case, any run of slashes), because the path is the token
  and auth callbacks carry codes in the query and fragment. The invite page
  (`/join/`) initialises no analytics at all, so the scrub there is defence in depth.
- Interrupted-run recovery: `live_run_recovery_offered`
  `{surface:"dashboard", points, ageMin}` when a crash-recovery buffer is
  surfaced on the Dashboard banner (`src/RunningCoach.tsx`), and
  `live_run_recovery_resumed` / `live_run_recovery_discarded` `{}` when the
  runner resolves the tracker's resume card (`src/modals/LiveRunTracker.tsx`).
  Measures how often recordings are interrupted and whether recovery works.
- Coach agent events: `coach_opened`
  `{source:"header"|"dashboard"|"plan_session"|"change_plan"|"settings"|"recovery"|"weekly_review"|"signal"|"other"}` when the
  chat is opened, fired in the hub's one `openCoach` seam
  (`src/RunningCoach.tsx`) so every entry point is counted the same way — it's
  how the header button's pull is compared against the Change my plan sheet and the
  per-session "Ask coach". Pairs with `coach_message_sent` as an
  open→first-message funnel (an open with no message is an abandoned chat).
  `coach_message_sent` `{followUp}` when the user sends a
  message to the coach (`followUp` = false on the opening message, true on a
  follow-up to an open trajectory), `coach_proposal`
  `{status:"proposed"|"no_valid_adjustment", round}` when a proposal round
  returns, `coach_plan_applied` when the user accepts one —
  `src/modals/CoachChat.tsx`. Limited: never the message text, the plan, or the
  tool calls (those live server-side in `agent_rounds`).
- `run_debrief` `{outcome:"ready"|"none"}` when a premium runner's post-run debrief request settles
  (`src/RunningCoach.tsx`; `ready` = the note is saved on the run and a toast offered it, `none` covers every
  failure and an empty answer). Enums only; never the text.
- `coach_signal` `{kind:"overdue"|"load"|"hr", action:"opened"|"dismissed"}` when a premium runner answers
  Home's coach signal (`src/views/Dashboard.tsx`, `docs/monetization.md` "The coach speaks up"). Enums only.
- Stretching (`docs/stretching.md`): `stretch_completed`
  `{routine:"cooldown"|"recovery"|"warmup"|"restday", variant:"classic"|"standing"|"floor"|"mix"|"hips"|"wall"}`
  when a routine reaches its end (`src/RunningCoach.tsx`). Enums only. It
  answers whether the feature gets used, and which routine and version.
- Catalogue events (Phase 2): `race_contributed` `{kind:"race"|"edition"}` when a
  user adds to the shared catalogue (`src/modals/RaceFormModal.tsx`); `find_near_me`
  `{}` the first time the "Near me" toggle is enabled in Races → Find a race
  (`src/views/RacesView.tsx`). Both limited — enum/no-args only, **never** race
  names, free text, or the user's location/coordinates.
- Imports: `run_imported` `{count}` when a picked activity file lands runs in the
  log (`src/views/LogView.tsx`). A count only — never the file name, the runs, or
  where they came from. It exists to answer one question: whether file import is
  a once-per-account migration (in which case Settings is the right home for it)
  or a weekly habit for people whose watch can't reach a health store.
- Route finder: `route_suggested` `{}` when a generation starts
  (`src/modals/RouteFinderSheet.tsx`). No coordinates, no distance — the point
  is only how often the feature is used.
- Premium: `premium_teaser_shown` `{feature}` when the "premium feature" sheet
  opens (`src/modals/PremiumTeaserSheet.tsx`). `feature` is a fixed slug
  (`"routeFinder"`, `"stretching"`), never free text. It is the demand signal for the paid tier
  — how many people reach for a premium feature before there is anything to
  sell — but it is **dormant today**: premium entry points are hidden from free
  users (`premiumOpen` is false for everyone outside the rollout cohort), so this fires
  ~never until the tier is unveiled. Don't read the silence as no demand. See `docs/monetization.md`.
- Purchases (`src/modals/settings/PremiumPage.tsx`; the purchase events are native only, the page also opens on web): `premium_page_opened`
  `{source:"hub"|"teaser"}`; `purchase_started` / `purchase_completed` / `purchase_cancelled`
  `{plan:"annual"|"monthly"}`; `purchase_failed` `{plan:"annual"|"monthly"|"none", stage:"purchase"|
  "activation"|"restore"}` (`activation` = paid but `premium_until` had not changed after ~60 s;
  `plan:"none"` on a restore); `purchase_restored` `{found:boolean}`. Enums only: no price,
  currency, product or store id, and never the RevenueCat customer. `purchase_completed` fires only
  once the server entitlement (`profiles.premium_until`) is seen active, not on the SDK's say-so.
  Dormant for free runners until their account is in the premium rollout (`premiumOpen`).
- Store prompts (`docs/release.md`, "Store prompts"): `app_update_prompted`
  `{outcome:"accepted"|"declined"|"failed"|"unavailable"}` when Play's flexible
  update dialog was opened (`src/components/StorePrompts.tsx`);
  `review_card_shown` `{ask}` when the Android review card is first on screen
  and `review_card_answered` `{answer:"review"|"later"|"never", ask}`;
  `review_requested` `{ask}` when Apple's review sheet was asked for on iOS,
  which never says whether it showed, so it counts asks, not reviews
  (`src/RunningCoach.tsx`). `ask` is 1-4.
- Sign-in (`src/auth/authTelemetry.ts`, fired from `src/LoginScreen.tsx` and
  the native callback in `src/App.tsx`): `auth_started` `{method}`,
  `auth_completed` `{method}`, `auth_failed` `{method, stage, code}` and
  `auth_cancelled` `{method, loaded?, secs?}`. `method` is `password` |
  `signup` | `google` | `apple` | `apple_native` | `deeplink` (a native callback
  no in-app tap started: an email link, or one that outlived an app restart).
  `stage` is where it broke: `request` (the call to Supabase, or the native
  Apple sheet), `browser` (the in-app browser wouldn't open), `provider` (the
  callback came back carrying an error), `exchange` (the PKCE code was refused).
  `code` is GoTrue's own snake_case error code, else `network` / `timeout` (the
  request never got an answer) / `http_<status>` / `unknown` — never the message,
  which can echo an address. `auth_cancelled` on the browser flow is iOS-only:
  the user closed SFSafariViewController themselves, with `loaded` (its first
  page finished loading, successfully or not) and `secs` it was open (capped at
  600), so "never got a page" reads apart from "saw Google and gave up". Android
  hands OAuth to the system browser, which reports nothing back (its callback is
  still credited to the provider tapped). `apple_native` starts only once the
  sheet answers; a device that can't show it falls back to the browser flow and
  counts as `apple`. A web OAuth
  completion isn't counted (the page itself redirects); a `signup` completes
  when the confirmation mail is sent. Events fired before sign-in are anonymous
  and join the account's person when `identifyUser` runs, so one failed attempt
  can be read in the context of the account that eventually got in. Like every
  event they need analytics consent; on native the consent screen comes before
  the login screen, so the choice has been made by the time any of these fire.
- Feature discovery (what runners find, open and answer; enums, booleans and
  small integers only, never a name, date, token or run figure). Together they
  say which features are used unprompted, which explainers and one-time hints
  earn their place, and where integration setup stalls:
  - `screen_viewed` `{screen}` — `dash` | `plan` | `races` | `progress_log` |
    `progress_stats` | `progress_badges` | `log_run`. One effect on the hub's `tab`
    (`src/RunningCoach.tsx`) plus Progress's sub-view (`src/views/ProgressView.tsx`),
    through `reportScreen` (`src/telemetry/screens.ts`). The last-reported value is
    module scope for the same reason as `overdue_shown`: views remount on tab
    switches and `homeNonce`, and consecutive duplicates are skipped. Nothing is
    reported behind onboarding, an event dropped for want of consent is not
    remembered as sent (a consent granted mid-session reports from the next screen
    change), and the value resets when the hub unmounts (sign-out). The initial
    screen fires once.
  - `explainer_opened` `{topic:"plan"|"predictions"|"hrZones"|"stretching",
    from:"inline"|"help"}` on open only: the in-context `InfoButton`
    (`src/components/InfoButton.tsx`) or Settings → Help & FAQ
    (`src/modals/settings/HelpPage.tsx`). It says whether the info links get tapped
    and whether Help is a destination.
  - `vendor_guide_opened` `{vendor:"strava"|"zepp"|"garmin"}`
    (`src/modals/settings/VendorGuides.tsx`) and `integration_help_opened`
    `{provider}` (the per-row "How X works", `src/views/ConnectionsCard.tsx`),
    both on expand.
  - `hint_shown` `{hint}` and `hint_resolved` `{hint, how}` for the one-time
    signposts: `hint` is `coach_intro` | `feedback_intro` (`Coachmark`, with
    `acted`/`left` from the hub's `openCoach`/`openFeedback`/`setTab`),
    `overdue_coach_intro` (`Dashboard`, shown only), `race_field_intro`
    (`FieldIntroCard`; `acted` = "Choose", `dismissed` = "Not now") and
    `audio_hint` (`LiveRunTracker`; `acted` = opened the workout or audio sheet
    while it showed; shown only otherwise) and `watch_connect` (`WatchConnectCard`,
    Home; `acted` = "Set it up", `dismissed` = "Not now") and `home_widget`
    (`WidgetInviteCard`, Home; `acted` = "Add widget", `dismissed` = "Not now") and
    `home_widget_announce` (`WidgetAnnounceSheet`, the same ask as a sheet for a runner from before the widget). `hint_shown` fires when the hint is actually
    on screen (for `useSeenOnScreen` hints, when it is spent). `how` is `acted`
    (used the thing it points at), `dismissed` (its own control) or `left`
    (spent by navigating away).
  - `runs_with_answered` `{answer:"phone"|"watch"|"strap"|"none", brand?:"garmin"|
    "polar"|"suunto"|"coros"|"apple"|"other", from:"onboarding"|"integrations"}`
    (`RunsWithPicker`) when an answer is complete (a watch only once its brand is
    picked). Enums only; it says what runners run with, and whether the
    Integrations picker gets used.
  - `hr_nudge_shown` `{variant, recorder}` and `hr_nudge_answered`
    `{variant, recorder, answer}` (`src/components/HrNudgeSheet.tsx`): `variant` is
    `auth` | `hkAuth` | `pair` | `setup`, `recorder` is `gps` | `indoor`, `answer` is
    `accept` | `skip` | `optOut` | `cancel` (Back/Escape).
  - `integration_connect` `{provider, outcome}` and `integration_disconnected`
    `{provider}`: `provider` is `ble` | `healthconnect` | `healthkit` | `polar` |
    `suunto` | `coros` | `garmin`; `outcome` is `connected` | `failed` |
    `cancelled` (a refused grant or a dismissed disclosure). BLE fires from
    `useBlePairing` (so onboarding counts too), the health stores and cloud rows from
    `useConnections` (the Connections card and the picker); a cloud flow that leaves for the
    browser reports `connected` once, from `finishCloudReturn` where the return lands (a web reload included). A health store counts
    its first connection only (a reconnect or a re-grant from a toggle would count
    one store twice) and has no disconnect in-app. `watch_import_toggled` `{on}` is the health-store "import
    runs" switch. Never a device name or id.
  - `settings_page_opened` `{page:"account"|"integrations"|"training"|"help",
    direct}` (`src/modals/SettingsModal.tsx`): `direct` is a deep link via
    `openSettings("...")` rather than a tap from the hub.
  - `record_sheet_picked` `{choice:"track"|"indoor"|"manual"|"stretch"}`
    (`src/modals/RecordSheet.tsx`): how runners say a run happened.
  - `audio_guide_toggled` `{on, from:"sheet"|"run"}` (`LiveRunTracker`): the
    guidance sheet's switch versus the in-run quick button.
  - `share_card_offered` `{entry:"finish"}` when `RunCelebration` renders its Share
    button, once per mount: the denominator for `share_card_opened`.
  - `live_share_link_sent` `{method:"share"|"copy", from:"recorder"|"race_week"|
    "race_day"|"onboarding"|"settings"}` when the watch link is handed to the share
    sheet or the clipboard (`useShareLink`; `settings` is Account's Copy link). **Never the token or URL.**
  - `session_reminders_toggled` `{on, from:"settings"|"onboarding"}`
    (`useSessionReminders`: Settings' card, and the onboarding summary's row), when
    the switch actually takes effect (after the OS grant).
  - `stretch_reminders_toggled` `{on, from:"settings"|"sheet"}`
    (`useStretchReminders`), same rule.
  - `notification_opened` `{kind:"session"|"checkin"|"stretch", stage:"normal"|"small"|
    "drift"|"race"|"whatsNext"}` (`RunningCoach`, via `listenNotifTaps`): the
    runner tapped one of our scheduled notifications, and which rung of the
    reminder ladder it was written on (`docs/motivation.md`).
  - `stretch_started` `{routine, variant}` (`StretchSheet`, same enums as
    `stretch_completed`): the denominator for completion.
- Also firing, with their real props: `guided_workout_started`
  `{type:"regular"|"tempo"|"intervals"|"runwalk", audio}` and
  `guided_workout_finished` `{}` (`useGuidedWorkout`, the engine's own start and
  the run reaching its end); `indoor_session_started` `{activity}` and
  `indoor_session_stopped` `{activity, durationSec}` (`IndoorTracker`);
  `coach_history_opened` `{}` (`CoachHistorySheet`), `coach_history_resumed` `{}`
  and `coach_feedback_submitted` `{roundIndex}` (`CoachChat`),
  `coach_round_recovered` `{attempts}` (`src/coach.ts`, a proposal round that
  needed retries); `feedback_opened` `{source}` (`openFeedback`) and
  `feedback_sent` `{source}` (`FeedbackSheet`), `source` being the screen
  (`dash` | `plan` | `races` | `progress` | `log` | `coach` | `settings` |
  `stretch`); `onboarding_find_near_me` and `whatsnext_near_me` `{}`, the same
  one-time "Near me" enable as `find_near_me` in the onboarding wizard and
  "What's next?" (`useNearMeFilter`).
- Settings → Privacy toggles, one per channel (read/write consent directly) —
  `src/modals/settings/AccountPage.tsx`.

## Hearing about crashes

A crash report that lands in PostHog notifies no one by itself, so four things
read it back. All of them see only opt-in reports: a crash count is a sample,
and zero is not proof of none.

- **Alerts** — PostHog error-tracking alerts (new issue, issue reopened, issue
  spiking) call the `crash-alert` edge function as a webhook, which emails the
  maintainer through SES (`_shared/sesEmail.ts`). Its one door is the
  `x-crash-alert-secret` header, matched against the function secret
  `CRASH_ALERT_SECRET`, which PostHog holds as a *secret header* on each alert.
  Never route these alerts to GitHub issues: the repository is public, and a
  crash message is client text.
- **The daily triage** (`docs/monitoring.md`, "Daily triage") reads the last days'
  crash types beside the server logs, finds the cause and opens a draft fix PR.
  Crash text is untrusted data and never goes in a PR beyond the error type.
- **The weekly digest** lists this week's crash types, marks the ones first
  seen this week, and names the builds that sent them (`docs/product-metrics.md`).
- **The release gate** — a production promotion stops when the build has crash
  reports in the last 30 days (`docs/release.md`).

The digest and the gate query PostHog with a **personal API key** scoped to
`query:read` only (`POSTHOG_PERSONAL_API_KEY`, with `POSTHOG_PROJECT_ID`), set
as a function secret for the digest and as a repo secret / variable for the
gate. Unset, both skip with a note rather than fail. The queries and texts are
one module, `_shared/crashes.ts`; a native report is tied to its build by the
`App: x.y.z (<build>)` line `ErrorBoundary` writes into `trace`.

## Non-personal server counters

The consent model above covers everything that **collects about a person**. A
small class of server-side tallies collects about the **product** instead, and
they run without either consent, so every user is counted and the weekly digest
(`docs/product-metrics.md`) reads database truth rather than an opt-in slice.
Measuring the opt-in slice through PostHog undercounts by an unknown, shifting
fraction, and that is the reason to build a counter at all. So gating a counter
on consent defeats it, and a table that would need consent isn't a counter.

A table qualifies only if **all five** hold:

- **No user, device, run or session id.** No column (and no combination of
  columns) points back at an account, an install, a run or a visit. A flag kept
  in memory for one screen visit (`first_share`) is fine; a stored key for it is
  an identifier in all but name.
- **No free text and no location.** No IP, user agent, coordinates, race name,
  note or anything typed.
- **Only enumerated values.** Every column is a date or timestamp, a boolean, a
  count, or a `check (... in (...))` enum (or, for an unauthenticated public endpoint, a
  tight `check` pattern like `qr_scans.src`). A new value means a migration.
- **Aggregate reads only.** RLS on, no `select` for `anon`/`authenticated`;
  rows leave the database only as counts through `admin_metrics()` (service
  role).
- **No instants and no order for a signed-in writer.** Every authenticated
  request reaches Supabase's request log with its user and time, so any stored
  row that keeps the moment it was written (a timestamp) or its place in a
  sequence (an identity id, the heap's insert order) can be lined up with that
  log, row by row. So a counter the app writes stores **daily totals**, one row
  per day and combination of values with a count `n`, raised by a `security
  definer` function the client calls (`share_card_count`): the caller can add
  one to a total, and can't read, insert, order or date a row. What is left is
  Postgres's own bookkeeping (a total's `xmin`, dead row versions until vacuum,
  the WAL), so **for the request log's retention**, someone holding both the
  database (or its WAL) and the log can attribute a total's latest increment,
  the whole event where `n = 1`, and on a day with few callers a day's totals by
  elimination. Once the log expires, nothing joins back. A counter with no
  signed-in writer (`qr_scans`, written by the public `get` function with no
  account behind the request) may keep event rows and a full `created_at`; its
  invocation log carries an IP for the log's retention, not an account.

Writes are best-effort: a failed write is dropped silently (no retry queue,
never a toast, never blocking the action it counts), so the counts are
approximate, and since any signed-in client can add to them they can be
inflated. Daily totals bound the live rows to one per day and combination,
however many calls arrive; a flood still costs write I/O, WAL and dead row
versions until vacuum, not table growth. The digest says "approximate". The request itself,
like every API call, still reaches Supabase's request logs with its caller for
their retention: the counter is non-personal as stored, not invisible in
transit, and the path names the function (`/rest/v1/rpc/share_card_count`),
so the log alone says that a user opened the share builder and roughly when.

**Under it today:**

| Table | Written by | Counts |
| --- | --- | --- |
| `qr_scans` | the public `get` edge function (`docs/store-redirect.md`) | flyer and share-link visits by platform and `src` tag |
| `share_card_counts` | the share builder, through `share_card_count()` as `authenticated` (`docs/share-card.md`, "Analytics") | daily totals of builder opens, hand-offs and closes, by entry point (`finish`, `detail`, `progress`, `toast`, `stats`, `story`), platform and style (`route`, `number`, `week`, `badge`, `badges`, `stats`, `year`) |
| `signup_source_counts` | onboarding, through `signup_source_count()` as `authenticated`, once when it completes (`src/utils/signupSource.ts`) | **monthly** totals of the answer to "How did you find Running Coach?" (or `unanswered`) |
| `signup_link_counts` | onboarding, through `signup_link_count()` as `authenticated`, once when it completes (`src/utils/linkSource.ts`, `docs/link-source.md`) | **monthly** totals of the kind of link that brought the runner: `invite`, `live`, `share_card`, `flyer`, `other`, `none`. Android and web only: iPhone and shells without the plugin write nothing |
| `race_group_opens` | the public `group-invite` function, through the service-role-only `race_group_preview()` (`docs/race-group.md`) | **weekly** totals (the ISO week's Monday, UTC) of invite-page opens by outcome: `ok`, `full`, `gone`; well-formed tokens only |
| `share_card_opens` | the public `c` function, through the service-role-only `share_card_open_count()` (`docs/share-link.md`) | **weekly** totals (the ISO week's Monday, UTC) of card-page opens by outcome: `ok`, `gone`; well-formed tokens only, no bots |
| `widget_tap_counts` | a tap on the home-screen widget, through `widget_tap_count()` as `authenticated` (`src/widget/tapCount.ts`, `docs/home-widget.md`, "Tap counts") | **weekly** totals (the ISO week's Monday, UTC) by platform (`android`, `ios`), widget state and come-back line id |

**A counter raised at a moment the account's own data also dates needs a
wider bucket than a day.** Finishing onboarding writes `healthAck.at` into the
runner's `app_state` (and sits next to `auth.users.created_at`), so a daily
total with `n = 1` could be matched to that account from the database alone,
with no request log and no expiry. `signup_source_counts` therefore totals per
UTC month and stores no platform: a row covers everyone who gave that answer
that month. What remains: the same bookkeeping as above; any two copies of the
table taken on different days (the daily backup), whose difference dates an
increment; and a month in which every runner asked gave the same answer, one
runner included, which tells that answer for each of them. The in-app copy
promises only that the answer is not saved with the account.

`signup_link_counts` is a separate table from the question's, on the same
reasoning: a joint `(month, source, link)` key would split a month into cells
small enough to read both answers of one runner, where two tables give only
marginals. (On a day with a single onboarding, the difference between two daily
backups gives the pair together and, through `auth.users.created_at`, the
account: the monthly grain makes that rare, not impossible.) Web `none`
includes share-card and flyer visitors. The value says a little about the platform (`share_card` and `flyer`
arrive almost only through Play, `invite` only through the web), which is
inherent to it, and a month's row still covers everyone with that value. On
Android the Play install referrer is read once, in memory, when onboarding
completes, mapped to the enum and dropped: no storage, no log, and only for an
install within 30 days. On the web the type is derived from the landing stash
the visitor created by tapping a button, never stored in it. The same
remainders apply as above.

A quiet day's single open could be lined up with the `joined_at` or
`auth.users.created_at` that follows it, so `race_group_opens` totals per ISO
week and keeps no platform. What remains: two backups dating an increment, and
a week with a single open, whose one outcome is then readable.

`share_card_opens` is bucketed the same way, for the same reason: a card's
`created_at` sits in `share_cards`, so a daily open count would line one visitor's
open up with a runner's publish. A visitor's open is not dated in the runner's
data, so the week is wide enough; no platform, no token, no referrer is kept.
The link hand-off stays out of `share_card_counts` for the mirror reason:
`share_cards.created_at` would date a daily `n = 1`.

`widget_tap_counts` is weekly too: a tap can lead straight to a run or a plan
change that the account's `app_state` dates, so a daily `n = 1` could name its
runner. It keeps platform, which says which widget was tapped. What remains: two
backups dating an increment to a day; a week with a single tap on a platform,
whose state and line are then readable; and states the database can derive per
account (`race` from a race date, `skipped` from a skipped session, the `reason`
line from a written reason): if one account alone could have produced a state
that week, its count says that account uses the widget and tapped it. That
reveals widget use only, to someone already holding the database, and does not
expire. Accepted; merging those states into broader ones is the fix if it stops
being.

**Not under it:** `live_broadcasts` keeps `user_id` (it dedupes a re-published
run and counts runners), so it fails the first rule. It is a usage ledger read
only through `admin_metrics()` and disclosed in `public/privacy.html` (*Sharing
a run live*), not a non-personal counter, and nothing in this section covers it. Its `accepts_cheers` and `cheers` columns (an anonymous total per broadcast, `docs/cheers.md`) sit on the same ledger and the same side of that line.

Anything that fails a rule goes through a consent channel (PostHog, consent
gated) or is a personal-data ledger disclosed in the privacy policy; it never
borrows this exception. Adding a table here means adding it to this list in the
same PR as its migration.

## Cookieless public pages

The public live-run pages (`/watch/:token` and the follow list at `/watch/`,
`docs/live-sharing.md`) are read by
people who have no account and never see the consent banner, so opt-in analytics
would count nobody there. It measures its audience **cookieless** instead:
`main.tsx` calls `initPublicPageTelemetry()` *instead of* `initTelemetry()`, and
the adapter inits PostHog with `cookieless_mode: "always"` + `persistence:
"memory"`.

- **No consent is needed because nothing touches the device** (ePrivacy art.
  5(3) is about storage/access on the terminal). The SDK writes no cookie and no
  local/session storage, and never reads the follow list (the page's one stored
  item, written only on an explicit Follow); unique visitors come from PostHog's server-side hash of
  IP + user agent with a daily-rotating salt, so a visitor is never linkable
  across days. The project's **Discard client IP data** (`anonymize_ips`) is on,
  so the IP is not stored either.
- **It emits `$pageview` / `$pageleave` and nothing else.** `track()` and
  `identifyUser()` stay dead there (the consent-driven `started` flag is never
  set), flags and surveys are off, and autocapture/recording keep the global
  config. Crash reports still go through their own crash-consent gate.
- **The invite page (`/join/:token`) is not one of them.** `main.tsx` starts no
  analytics for it, cookieless or not: the design promises no analytics event in
  v1 and no disclosure covers a pageview there. Its only counter is the
  non-personal `race_group_opens` total above.
- **Nor is the shared card page (`/c/:token`).** Same stance: `main.tsx` starts no
  analytics, `scrubUrl` redacts the token, the page stores nothing on the device,
  and its only counter is the weekly `share_card_opens` total above. Its store
  buttons count taps through `/get?src=share-page-*` (`qr_scans`).
- **An explicit "Decline" in that browser is honoured** — the page sends nothing.
- **Never use it inside the app.** It is not a way around the opt-in: the app's
  own surfaces stay consent-gated, and PostHog's `on_reject` mode (cookieless
  tracking of people who said no) is deliberately unused.
- Requires **Cookieless server hash mode** enabled in the PostHog project
  (Settings → Web analytics); without it PostHog drops these events with an
  ingestion warning. Disclosed in `public/privacy.html` (*Sharing a run live*).
- Referrers from LinkedIn and other apps are often stripped by their in-app
  browsers; add `?utm_source=…` to a posted link to attribute it reliably.

## How the PostHog adapter maps to the seam

`src/telemetry/posthog.ts` implements:

```js
isConfigured(): boolean              // !!VITE_POSTHOG_KEY
setConsent({analytics, crashes})     // load SDK (dynamic import) + opt in/out to match
identify(id): void                   // posthog.identify(supabaseUserId)
reset(): void                        // posthog.reset()
track(event, props): void            // posthog.capture(event, { ...props, native })
captureError(error, context): void   // posthog.captureException; context: { kind, componentStack }
startCookieless(): void              // cookieless_mode "always" + memory persistence (public pages only)
```

Consent is driven from `opt_in_capturing` / `opt_out_capturing` (the SDK loads in
`opt_out_capturing_by_default` mode), so a single import serves both states; the
SDK is not loaded at all while both channels are off. Within an opted-in SDK the
analytics channel is *config*, not opt-in state (see the consent model above).
`setConsent`/`track`/`identify` run through a tiny queue that replays calls made
before the dynamic import resolves.

`captureError` carries a defensive opted-out path: if it's ever called while the
SDK is opted out, it opts in just long enough to send the one exception and does
**not** synchronously re-opt-out (that would risk dropping the still-queued
report) — the next reload re-reads the persisted opt-out and starts paused again.
Because the automatic web events follow the analytics channel, an SDK opted in
this way still emits nothing but the `$exception`.

## Swapping vendors

Replace `const provider = posthogProvider;` in `src/telemetry/index.ts` with
another adapter implementing the interface above; keep the SDK import confined to
that one adapter file, read keys from `import.meta.env.VITE_*` (no baked-in
default, like `MAP_KEY`), gate any native-only SDK pieces on `isNative`, and
prefer the vendor's EU/privacy host. For example **Sentry** (`@sentry/react` +
`@sentry/capacitor`) would wire its `beforeSend` to drop analytics events when
`getConsent()` is false and exceptions when `getCrashConsent()` is false, so even native background errors honour consent.
