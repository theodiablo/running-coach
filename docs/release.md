# Releases, versioning & CI

How native releases ship, how versions gate updates, how edge functions deploy,
and how CI caching is laid out. Moved out of CLAUDE.md; keep this current when
touching `release.yml`, signing, or the CI workflows.

## Cutting a release

One platform-agnostic `v*` tag (e.g. `v1.4.0`) triggers `release.yml`, which
builds the web bundle once and ships **both** stores in parallel — an `android`
job (AAB → Play internal track) and an `ios` job (xcodebuild archive →
TestFlight).

Two ways to cut a release, both landing in the same build+upload jobs:

1. **`workflow_dispatch`** — the mobile / no-desktop path. Open Actions →
   "Release mobile apps" → **Run workflow** (works in a phone browser at
   github.com; the GitHub *mobile app* can't dispatch). The `prepare` job
   auto-computes the next version from the latest `v*` tag (`bump` input:
   patch/minor/major, default patch; or type an exact `version`), builds +
   uploads, then the final `tag` job **creates the `v*` tag and a GitHub
   Release with `--generate-notes`**. `dry_run: true` builds only (no upload,
   no tag) — the cheap way to validate a signing change.
2. **Pushing a `v*` tag** from a desktop — same jobs; `prepare` reads the
   version from the ref and `tag` attaches a Release to it.

A tag created by the workflow's `GITHUB_TOKEN` does **not** recursively
re-trigger the `push: tags` path (GitHub suppresses that), so a dispatch
release runs exactly once; the `tag` job needs `permissions: contents: write`
(the repo's default under Settings → Actions → General → Workflow permissions).

`prepare.outputs.is_release` (false only for a dry run) is the single switch
every store-upload / Supabase-publish step gates on — it replaced the old
per-step `startsWith(github.ref, 'refs/tags/v')` checks, so those must keep
reading `needs.prepare.outputs.is_release`, and the version name for every job
comes from `needs.prepare.outputs.version` (don't reintroduce per-job ref
parsing).

## iOS signing (fully MANUAL distribution signing)

Both the archive and the export sign with a manually created Apple
Distribution certificate (a .p12 imported into a temp keychain:
`APPLE_DIST_CERT_P12_BASE64` / `APPLE_DIST_CERT_PASSWORD` secrets; mint/renew
it Mac-free with `npm run ios:dist-cert`, certs last 1 year and expiry only
blocks new uploads) against **App Store provisioning profiles regenerated on
every run** by `scripts/ios-appstore-profile.mjs`
(`npm run ios:appstore-profile`; step "Create App Store provisioning
profiles") — TWO of them since the Live Activity widget extension landed: the
app's ("Running Coach App Store CI", bundle `solutions.camboulive.run`) and
the widget's ("Running Coach Widget App Store CI",
`solutions.camboulive.run.widgets`, whose ASC bundle-id record the script
auto-registers if missing). The script uses the SAME ASC API key
(`ASC_API_KEY_P8_BASE64` / `ASC_API_KEY_ID` / `ASC_API_ISSUER_ID` secrets +
`APPLE_TEAM_ID` repo var) to create `IOS_APP_STORE` profiles bound to the
team's live distribution certs and installs them locally; the archive then
pins `CODE_SIGN_STYLE=Manual` / `CODE_SIGN_IDENTITY="Apple Distribution"` on
the CLI, while **`PROVISIONING_PROFILE_SPECIFIER` lives per-target in the
pbxproj Release configs** — a CLI override is global across targets and would
force one profile onto both bundle ids, so never reintroduce it on the archive
command. The `IOS_BUNDLE_ID` / `APPSTORE_PROFILE_NAME` /
`IOS_WIDGET_BUNDLE_ID` / `WIDGET_PROFILE_NAME` job envs feed the profile
script + exportOptions `provisioningProfiles` map — keep them in sync with the
pbxproj `PRODUCT_BUNDLE_IDENTIFIER` + `PROVISIONING_PROFILE_SPECIFIER` values
and the script defaults.

**Why manual, not Xcode automatic signing (the bug that broke a release):**
automatic signing on an ephemeral runner has an empty keychain, so
`-allowProvisioningUpdates` minted a fresh **Apple Development** certificate on
EVERY archive; those accumulated until the team hit Apple's certificate cap and
the archive failed with "reached the maximum number of certificates" → "No
profiles … found". Manual distribution signing reuses the imported .p12 and
never creates a certificate; App Store profiles are NOT capped, so regenerating
one per run is free. Do NOT reintroduce automatic signing /
`-allowProvisioningUpdates` on the archive. (The old "don't force
`CODE_SIGN_IDENTITY` — conflicting provisioning settings" gotcha only applied
to forcing an identity while the STYLE stayed Automatic; with the style also
pinned to Manual there is no conflict.)

Other iOS signing gotchas, all hit in practice:

- The ASC key must have the **Admin** role (App Manager fails with "Cloud
  signing permission error").
- Apple's cloud-managed "Distribution Managed" certificate is REJECTED by App
  Store Connect ("Invalid Signature") on apps with embedded frameworks, which
  Capacitor 8 apps were — hence the manual .p12. Unverified since Capacitor 9
  links statically; keep the manual certificate.
- Upload validation demands `NSHealthUpdateUsageDescription` in Info.plist even
  though the app never writes to Health — HealthKit framework presence alone
  triggers it, so keep that key when touching Info.plist.

## iOS toolchain (Xcode 27+, scene lifecycle)

Both iOS jobs (`ios-pr.yml`, `release.yml`) run on GitHub's `xcode-27` image and
select the newest Xcode 27+ on it, failing if `xcrun` reports an iOS SDK below 27.
When that pool hands out no machine ("not acquired by Runner"), dispatch
`ios-pr.yml` on the branch with `runner: macos-26`: it compiles with that image's
Xcode, which shows the Swift builds but not that the release toolchain takes it.
That label is still a GitHub *preview*; move to the GA macOS image that ships
Xcode 27 once one exists. The deployment target (16.4) is a floor, not a ceiling:
bumping the SDK never drops older devices.

Built with the iOS 27 SDK, an app without the **UIScene lifecycle** does not
launch, so `Info.plist` declares a `UIApplicationSceneManifest` and
`SceneDelegate.swift` forwards to Capacitor's `SceneDelegateProxy`. The window
still comes from `Main.storyboard` (`UISceneStoryboardFile`), which is what keeps
`MainViewController` registering the local plugins. Custom-scheme URL
opens (auth callbacks, the Polar/Suunto/COROS returns) arrive through the scene
delegate: UIKit no longer calls the app-delegate versions, so never add those
back to `AppDelegate`.

## iPhone-only (no iPad build)

Both iOS targets (`App` and the `LiveActivityWidget` extension, which must match
its host) set `TARGETED_DEVICE_FAMILY = 1`. The UI has no tablet layout, and
declaring iPad makes App Store Connect require 13" iPad screenshots of it. iPads
still install the app and run it in iPhone compatibility mode. Adding iPad later
is allowed; removing it after an App Store release is not, so only add it back
with a real tablet layout.

## Build numbers & the update gate

Build version is NOT in the DB — versionCode/CFBundleVersion is
`(run_number + 1000) * 1000 + run_attempt` (the `+1000` offset keeps it above
the codes the retired `android-v*` workflow already uploaded to Play; no manual
bumping), versionName/MARKETING_VERSION is the `v*` tag
(`android/app/build.gradle` reads env; iOS gets xcodebuild command-line
overrides). The `run_attempt` term matters: BOTH stores permanently reject a
re-used build number, and a bare `run_number` repeats on "re-run failed jobs" —
exactly what happens after a partial release. Seen in practice: run 45's retry
re-sent versionCode 45 and Play rejected it outright.

The two platform jobs are independent, so one store's failure never blocks the
other; a `stage-android` / `stage-ios` job STAGES that platform's OWN
`app_config` pending column (`pending_version` for Android, `pending_version_ios`
for iOS) only after its upload succeeds, so a partial release never stages a
version a store didn't get. Staging is its own job so the database token never
shares a runner with the build's npm/Gradle/CocoaPods code, which also makes a
failed staging a cheap "Re-run failed jobs". It only runs from `main`: a
tag-pushed release (ref `refs/tags/v*`) skips it with a warning, and is staged
by running "Publish app version" with its `version` once the store publishes.

Those jobs and `publish-version.yml` reach the database through
`scripts/supabase-query.sh` (Management API `POST
/v1/projects/{ref}/database/query` with the scoped `SUPABASE_APP_CONFIG_TOKEN`,
see "Supabase access tokens" below), **not** the
Supabase CLI. `supabase link` / `db query --linked` fetch the project's API keys
first and abort on a key whose `inserted_at` isn't RFC3339-with-`Z` (`failed to
get api keys: SchemaError(...)`) — that killed staging in release run 45 after
both stores already had the build. Keep new `app_config` writes on the script.
A release whose staging step failed is repaired by running "Publish app version"
with the explicit `version` input once the store publishes.

**Upload ≠ publish:** staging never shows the in-app update card (Play
promotion/rollout and App Store review come after upload). The maintainer runs
the manual **"Publish app version"** workflow (`publish-version.yml`,
`workflow_dispatch`, phone-friendly) per platform once the store actually
publishes — it promotes pending → `latest_version(_ios)` (refusing when nothing
is staged; optional `version` input overrides for repair/rollback), and only
THAT flips the update prompt on. Don't reintroduce a direct `latest_version`
write in `release.yml`. `min_supported_version` / `min_supported_version_ios`
(hard gates) are bumped by hand on a breaking change. Turning on the captcha is
one: it needs 2.2.0 (`docs/captcha.md`).
Clients below a `min_supported_version*` get a non-dismissible "update required"
screen. **The gate does not know the device's iOS version.** The first build
with the 16.4 floor cannot be installed on iOS 15, so raising
`min_supported_version_ios` to it or above locks those phones out for good;
leave it at or below the last 15.4-floor build unless that is the intent. They
also see the dismissible "update available" card for a version the App Store
will not offer them. `pending_version*` is excluded from the client SELECT grant (column-level
privileges), so an unreleased version number is never readable by app clients.
The release and publish workflows need the `SUPABASE_APP_CONFIG_TOKEN`
environment secret and `SUPABASE_PROJECT_REF` variable (a CI secret only, never
in `config.ts` or a `VITE_*` var); with either missing, a release run from
`main` fails after the store upload instead of silently skipping the staging. Local/debug builds fall back to
`1` / `1.0`.

`App.tsx` selects all four columns and compares the installed version
(`App.getInfo()`) against its platform's pair via `versionStatus`
(`src/utils/version.ts`); a failed check never blocks the user. On a Play
install the *soft* prompt then follows Play instead (next section), so
`latest_version` matters there only for installs Play can't answer for.
`APP_STORE_ID` (`src/constants.ts`) is the number in the app's App Store
Connect URL. The shell can also look its listing up by bundle id; the web's
"get the app" links need the constant.

## Store prompts (updates and reviews)

One local plugin per shell, `StoreBridge` (`StoreBridgePlugin.kt`: Play In-App
Updates and the installer check; `StoreBridgePlugin.swift`: StoreKit review,
`SKStoreProductViewController`, the write-a-review link and the TestFlight
check), wrapped by `src/storeBridge.ts`. Every call degrades to the app's own card.

- **Android updates: Play is the truth when it answers.** It knows staged
  rollouts and testing tracks, so a closed-testing tester is offered the beta
  and nobody is sent to a listing that only says "Open". `resolveAppUpdate`
  (`src/utils/version.ts`) picks Play over `app_config` whenever
  `getUpdateInfo` resolves; a sideloaded/debug install rejects and falls back
  to the store card. Play's *flexible* dialog opens by itself on a calm Home
  (`StorePrompts`), once per version code plus one reminder a week later
  (`playPromptDue`, per device); Home then shows the download and a Restart
  row **first in its attention slot, ahead of every other card**
  (`updateInFlight`): Play's dialog is the only prompt, so a hidden row reads as
  "Update did nothing", and a flexible download never installs without that
  Restart tap (`Dashboard.update.test.tsx`). A failed download gets a "Try again"
  row in the same place (Play's own dialog isn't reopened on top of it), set
  aside for the visit when the runner dismisses it or declines the retry.
  **Never while a recorder is open** (`completeUpdate` restarts the
  process, which would end the run). `min_supported_version` opens Play's
  *immediate* flow over `UpdateRequired`. A floor the store can't satisfy yet
  (Play offers this install nothing, or the live App Store version is below
  it: review or rollout still going) turns the button into "Check again"
  (`requiredUpdatePending`) instead of a listing that only says "Open".
- **iOS has no update API.** The store card stays (iOS and non-Play Android);
  its button opens the App Store page in-app, or the TestFlight app on a beta
  build (sandbox receipt).
- **Review requests come at a moment the app picks, and only from someone
  whose review would be public.** The moment is a run the runner just saved
  from a recorder or the form (a running run dated today or yesterday; not
  imports, cloud runs reviewed in the form, race results, cross-training or
  back-fills), spent on the next calm Home whether or not anything shows, on
  the reconciled store, never while an update is pending.
  `reviewCardDue` (`src/utils/storePrompts.ts`) gates on a regular runner (6+
  runs, first one 14+ days ago, 3+ in the last 21 days, none cross-training),
  up to 4 asks 21+ days apart; "Leave a review" or "Don't ask again" ends it
  (`settings.reviewPrompt`, synced; an ask counts once actually seen, and only
  once however often Home remounts). `reviewChannelFor` decides who:
  - **Android: the developer's own Home card** (`ReviewCard`), linking to the
    Play listing. The native In-App Review sheet can carry no text of ours and
    Play forbids opening it from a button or after a question, so it isn't used.
    Only Play installs (installer check, not sideloaded/debug) and never a
    tester on a build ahead of production `latest_version`, whose review would
    be private feedback.
  - **iOS: Apple's own sheet** at the same moments, no text of ours: 5.6.1
    disallows custom review prompts. Never in TestFlight or Xcode builds.
  - **Settings → "Rate Running Coach"** opens the write-a-review page (a link
    the user taps is allowed on both stores): Android always, iOS once the app
    is listed. A review opened from there ends the Home asks too.

## Promoting an Android build

`promote-android.yml` (manual dispatch, phone-friendly) moves a build Play
already has between tracks — internal → production by default — through
`scripts/play-promote.mjs` (Play Developer API edits, no deps, no rebuild). It
promotes the newest *completed* release on the source track unless a
`version_code` is given, and carries its name and release notes over
(`release_notes` replaces them: max 500 chars, `|` for a line break).
`rollout_percent` < 100 makes a staged rollout that keeps the current
production release serving everyone else; re-run with a higher percent (or
100) to widen it. `draft` leaves the release for Play Console, `dry_run`
validates the edit and discards it. The service account behind
`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` needs "Release to production" in Play
Console. Promotion is still not publication: production goes through Play
review, so "Publish app version" stays the separate step that flips the
update prompt.

**Both promote scripts refuse production when the build has crash reports**
in PostHog from the last 30 days (`checkBuildCrashes`, `_shared/crashes.ts`;
matched on the build number and OS). `ignore_crashes` promotes anyway. The
reports are opt-in, so a build nobody has opened yet always passes: the gate is
worth most after a round on TestFlight or the internal track. Without
`POSTHOG_PERSONAL_API_KEY` / `POSTHOG_PROJECT_ID`, or when PostHog doesn't
answer, it warns and lets the promotion through (`docs/telemetry.md`).

`/ship` uses both promotions for beta testers after every release: Android
`internal → alpha` (closed testing), iOS `testflight` to the "Friends" and
"Others" groups. Neither touches production.

## Promoting an iOS build

`promote-ios.yml` (manual dispatch, phone-friendly) is the App Store twin of
the Android promotion, through `scripts/asc-promote.mjs` (ASC API, same key as
the upload, no deps, no rebuild; request shapes checked against Apple's
OpenAPI spec). It waits (`wait_minutes`, max 170 under the job's 180) for
the build to finish processing, TestFlight's own beta pass included. **Name
the `version` when dispatching right after a release**: a blank one means the
newest build App Store Connect already lists, which until the new upload
appears is the previous release. A build Apple marked FAILED/INVALID stops it.
The `/builds` list sometimes leaves out a build's TestFlight state, so the
script then reads `/builds/{id}/buildBetaDetail` directly, and an unknown state
counts as still processing, never as ready.

- **`testflight`**: submits for Beta App Review when the build is
  `READY_FOR_BETA_SUBMISSION` and an external group is involved, sets "What
  to Test" from `release_notes`, then adds the build to the named beta groups
  (default: every external group; groups that already have it are skipped).
  Internal groups with access to all builds get every upload anyway.
  **Waiting on Apple's review (remove this note once the app is approved).**
  External testers get no build until Apple has reviewed the app, and while
  that review is pending the Beta App Review submission is refused, typically
  `POST /betaAppReviewSubmissions failed (422): Submission limit has been
  reached`. The script treats that exact 422 (never another) as a named
  outcome: it still adds the build to the groups, then exits green with a
  `::warning::` and the job summary line "TestFlight: waiting on Apple's
  review". Don't re-run it, don't re-dispatch it for older builds. Any other
  Beta App Review refusal stays a red run. The upload itself (the release
  run's iOS job) must be green, and builds reach the internal testers as usual.
- **`production`**: reuses the App Store version matching the build's version
  string, renames the one editable version, or creates it (Apple allows one
  version in flight, so anything already in review refuses); attaches the
  build, writes `release_notes` into every locale's "What's New" (ignored on
  the first release, which takes none), and submits through the
  `reviewSubmissions` API, waiting for the version to reach
  `READY_FOR_REVIEW` first. It refuses to submit while a locale's What's New
  is empty (leaving the version prepared), while another review submission
  is in progress, or into an open one holding other items. `release_type`
  picks automatic or manual release after approval, `phased_release` turns
  the 7-day rollout on (never off: that is App Store Connect's), `draft`
  stops before submitting. A re-run resumes a submission that was never sent
  and is a no-op once the build is in review. Before waiting for the build
  to process it reads the app's versions and stops at once, changing nothing,
  if another version is in flight (`WAITING_FOR_REVIEW`, `IN_REVIEW`, ...): the
  message names it and says to release it or remove it from review in App
  Store Connect; the same check runs again at submit time.

Every run writes a job summary (target, version/build, what was done, where it
ended). `dry_run` resolves and prints every write without making it. Reads retry
transient failures; writes never do. As on Android, promotion is not
publication: run "Publish app version" once the release is live.

## Store listing: screenshots and descriptions

- **Text** lives in `store-assets/listing/<en|fr|es>.md`: one block per store
  field, within each field's limit (`src/storeListing.test.ts`). The "Update
  store listing" workflow (`scripts/store-listing.mjs`) pushes it, with
  regenerated screenshots, to both stores; `dry_run` is on by default (Play
  validates then discards its edit, the App Store side only reads) and the
  images are attached to the run. A merge to `main` that touches the
  listing text, the generator or the uploader runs it as a dry run only;
  publishing is always a manual run with `dry_run` off. A dry run proves
  sign-in, the store state and the Play edit; Apple only checks text and
  images on a real write, so the App Store goes first and Play's single
  commit last. The App Store text carries no emoji (Apple refuses them). A
  Play edit cancels another open one on the same service account: don't
  release or promote Android while this runs. It feeds every store locale that already
  exists for a language (`es-ES` and `es-419`), else the default. On the App
  Store everything but the promotional text needs a version being prepared,
  and What's New is skipped on a first version. Not covered: Play release
  notes (per release: "Promote Android build") and Apple's creative assets
  (Asset Library, by hand). Keep it true to `docs/monetization.md` (nothing
  premium while the tier is dormant, "everything you need to train is free")
  and to the copy commitments in `docs/marketing.md`; the App Store text names
  no other platform. French and Spanish follow the same register rules as the
  app.
- **Images** come from `npm run store:screenshots` (`scripts/store-screenshots/`):
  ten screens of the real app per locale, driven through the UI-snapshot
  harness and its fixtures, each framed with a headline at Play's size
  (1080x1920) and the App Store's two iPhone sizes (1206x2622, the required
  Dynamic Island medium display, in `ios-6.3in/`; 1320x2868 in `ios/`), plus
  Play's 1024x500 feature graphic and the App Store's creative assets
  (`CREATIVES` in `frame.mjs`: product page header 3840x1646, search result
  3840x2560, universal 5244x2950; text and the hero phone stay inside Apple's
  safe area, `--guides` draws it). Apple's rules for them: one idea, a short
  localized phrase, no price, URL, award or other platform; App Review 2.3
  for the text. iPhone Duo screenshots become required in April 2027 for
  builds on the iOS 27.1 SDK and are not generated yet. Output goes to `store-assets/screenshots/` (git-ignored:
  regenerate, never commit). `--lang fr`, `--only home,coach` and
  `--out <dir>` narrow a run. Play takes 8 phone screenshots, the App Store 10.
- A scene finds its buttons by their English label and clicks the translated
  one (`scenes.mjs`), so a renamed label fails the run loudly instead of
  capturing the wrong screen. Headlines are in `scenes.mjs` (`copy`).
- **The map in these images is drawn** (`map.mjs`): no tile provider is
  reachable from a cloud sandbox, so streets are generated and the sample run
  follows them. `STORE_REAL_TILES=1` with a real `VITE_MAPTILER_KEY` uses
  MapTiler instead, from a machine that can reach it.
- Two things differ from a plain browser render, both to match the store apps:
  the recorder's browser-only "keep this screen on" note is hidden, and Share
  buttons read "Share" rather than "Download".

## What App Review checks beyond the binary

- **Permission primers (5.1.1(iv)).** A screen that explains a permission before
  the OS prompt (`BgLocationDisclosure`, `HrSensorDisclosure`,
  `SessionReminderDisclosure`) renders its buttons through
  `PermissionPrimerButtons`. On iOS that is one **Continue**, which always leads
  to the prompt: no "Allow" wording (the OS prompt is where permission is
  given) and no "Not now" (a primer may not let the user put the prompt off).
  Android keeps the accept/decline pair, because Google Play's prominent
  disclosure requires the user to accept explicitly. On iOS, primer copy never
  tells the user which option to pick on the OS prompt (`privacyNoteIos`), and
  onboarding has no race-ready checklist (`onboardingSteps`, Android only): its
  only iOS row was Location, beside a page "Continue" that skipped the prompt. Pinned by
  `src/modals/permissionPrimers.test.tsx`.
- **Background audio (2.5.4).** `UIBackgroundModes` declares `audio` for the
  spoken run guidance: without it iOS won't re-activate playback for a
  backgrounded app, so cues stop in a locked pocket (`docs/guided-workouts.md`).
  A reviewer who never starts a guided run hears nothing, so the App Review notes
  must explain it and link a screen recording, made on a physical iPhone, that
  starts a run with audio guidance, goes to the Home Screen, and hears a cue.
- **Paired hardware (2.1).** Because the app pairs a Bluetooth heart-rate
  sensor, App Review asks for a video of a physical device pairing a real sensor
  and recording a run with it. Keep its link in the App Review notes, together
  with the background-audio recording and the demo account.

## Installing a build, and configuration outside the repo

Every PR with the `apk` label builds a sideloadable **debug APK**
(`android-pr.yml`; a bot comment links to it). Download the
`running-coach-pr<N>-debug-apk` artifact from the run and unzip it (locally:
`cd android && ./gradlew assembleDebug` → `android/app/build/outputs/apk/debug/app-debug.apk`),
then `adb install app-debug.apk` over USB (Developer options → USB debugging) or
transfer the file and tap it (Android asks to allow installing unknown apps for
the app that opened it). The debug key is a throwaway, so a debug APK cannot
update *over* a Play install of the same app: uninstall one first. Background
GPS, the foreground-service notification and the location prompts all work in
debug builds. It uses the production `applicationId`
(`solutions.camboulive.run`) and talks to the **production Supabase project**:
runs logged from a test build are real data on the account.

Before a release, three things live outside the repo:

- **Supabase Auth → URL Configuration:** `solutions.camboulive.run://auth-callback`
  in the redirect allow-list, so OAuth / magic-link sign-in returns to the app.
- **MapTiler key origins:** the WebView's origin is `https://localhost`, so an
  origin-restricted key must also allow `https://localhost` and
  `http://localhost` (`docs/live-tracking.md`, "Map basemap (MapTiler)").
- **Play Console:** background location needs a prominent in-app disclosure, a
  public privacy policy URL and the "Location permissions" declaration for
  `ACCESS_BACKGROUND_LOCATION` (recording a run with the screen off). Test on an
  internal track first.

## Database migrations

**On merge to `main` this is automatic.** The Supabase GitHub integration
(production branch `main`, on project `run-app`) applies every pending
`supabase/migrations/*.sql` and records it in `schema_migrations` under the
file's own version prefix, so the repo and the database never disagree. First
relied on for `20261109194500_live_broadcasts` (PR #336): applied about six
minutes after the squash-merge, with no manual step.

- **Create** with `supabase migration new <name>` (or `npx supabase`), which
  stamps the current time: a version older than one already applied may be
  treated as out of order, and a shared prefix silently never runs
  (`src/migrations.test.ts`).
- **Don't pre-apply.** No `db push`, no MCP `apply_migration`, no SQL-editor
  paste before the merge. `apply_migration` records its own version, so the
  integration would then run the same file again under the repo's version and
  fail (or double-apply whatever isn't idempotent). The Supabase MCP's
  `apply_migration` also asks for approval through a prompt the Claude Android
  app never shows, so from a phone it can only time out.
- **Ordering.** `deploy-supabase-functions.yml` deploys functions on the same
  merge, independently, so a function can be live before its schema is. Every
  function that reads new schema degrades on its absence (PGRST205 / 42P01 for a
  table, 42703 for a column, PGRST202 for an RPC) rather than answering 500.
- **Verify** after the merge with read-only SQL (MCP `execute_sql`):
  `select max(version) from supabase_migrations.schema_migrations` plus a
  `to_regclass(...)` / `to_regprocedure(...)` for what the migration adds.
  If it hasn't landed after ~15 minutes, look at the integration's run in the
  Supabase dashboard (Project Settings → Integrations → GitHub), and fall back
  to `supabase db push` from a linked checkout of `main`, which applies the
  same file under the same version. CLI v3 asks before any hosted change and
  fails unattended without `--yes`; `--remote=<ref>` names the project.

## Deploying Supabase edge functions

**On merge to `main` this is automatic** —
`.github/workflows/deploy-supabase-functions.yml` diffs the push against the
previous commit and runs `supabase functions deploy <name>` (the CLI, reading
straight off disk) for whichever function directories changed, redeploying
`coach-agent` if `_shared/**` changed too. A `plan` job (npm install, Deno
typecheck, picking the functions) holds no credential; the `deploy` job holds
`SUPABASE_FUNCTIONS_TOKEN` from the `supabase-functions` environment (see
"Supabase access tokens" below) and installs with `npm ci --ignore-scripts`,
so the CLI is the only dependency code that runs next to it. Also needs the
`SUPABASE_PROJECT_REF` repo variable.

The Supabase GitHub integration also bundles every function on each `main`
push (the **Supabase Preview** check), from a bare checkout with no
`node_modules`. The root `deno.json`'s `nodeModulesDir: "manual"` (what lets
`typecheck:supabase` resolve `npm:` imports from our lockfile) would make that
bundle fail, so **every function directory carries its own `deno.json` with
`nodeModulesDir: "none"`** — a new function needs one too. `npm:` imports are
pinned to an exact version matching `package-lock.json`; bump both together.

**Mid-session (before a merge), deploy via the Supabase MCP tools, not the
CLI.** The project is **`run-app`**; use the project ref from the repo variable
`SUPABASE_PROJECT_REF` rather than hardcoding it. To redeploy `coach-agent`
after editing `supabase/functions/coach-agent/index.ts` or any
`supabase/functions/_shared/coach/*.ts`, go straight to
`mcp__Supabase__deploy_edge_function` with that project id,
`name: "coach-agent"`, `entrypoint_path: "source/index.ts"`,
`verify_jwt: true`, and a `files` array of **exactly these**, read fresh
off disk (content must match current `git` state):

- `source/index.ts` ← `supabase/functions/coach-agent/index.ts`
- `_shared/coach/engine.ts`, `_shared/coach/validation.ts`,
  `_shared/coach/tools.ts`, `_shared/coach/mock.ts`,
  `_shared/coach/styles.ts`, `_shared/coach/runDigest.ts`,
  `_shared/coach/mistral.ts`, `_shared/coach/weeks.ts`,
  `_shared/coach/recovery.ts`, `_shared/coach/open.ts`,
  `_shared/coach/phase.ts`, `_shared/coach/runnerFacts.ts`,
  `_shared/coach/allowance.ts`, `_shared/coach/debrief.ts` (same relative names, read from
  `supabase/functions/_shared/coach/`), `_shared/premium.ts` and `_shared/envInt.ts`.
  `deno info supabase/functions/coach-agent/index.ts` prints the real graph; trust it over this list.

Omitting `styles.ts` breaks the function at boot — `tools.ts` imports it;
likewise `runDigest.ts`, `mistral.ts`, `phase.ts` and `premium.ts`, all
imported by the entrypoint (`weeks`, `recovery` and `open` by the engine, tools
and validator; `runnerFacts` by `tools`, `runDigest` and the entrypoint).
This naming is load-bearing: the entrypoint's `../_shared/coach/*.ts` imports
only resolve because `_shared` sits as a sibling of `source/` in the upload,
mirroring the real `supabase/functions/` layout. No `list_edge_functions` /
`get_edge_function` round-trip needed first — the recipe is confirmed working.
`notify-contribution`, `polar-import`, and `route-suggest` are the other
JWT-verified functions; redeploy each the same way with its own single
`source/index.ts` (no `_shared` dependency).

**`live-watch` and `live-publish` are the two exceptions: deploy them with
`verify_jwt: false`.** One serves the public `/watch/:token` page to people
who have no account; the other is the native screen-off uploader, whose
foreground service holds a publish token, not a JWT. A deploy that quietly
takes the default breaks share links (401) or silently stops screen-off
uploads. The CLI reads this from the `[functions.*]` entries in
`supabase/config.toml`; an MCP deploy has to be told explicitly. Each also
needs its `_shared` contract alongside `source/index.ts` (same sibling layout
as `coach-agent` above): `liveShare.ts` and `liveWatchBatch.ts` for `live-watch`, `livePublish.ts`
(which itself imports `liveShare.ts` — upload both) for `live-publish`.
`live-publish` additionally needs the `20260805062612_live_runs_publish_token`
migration applied (it is) or it answers 500 by design. See
`docs/live-sharing.md` for the capability model.

**`revenuecat-webhook` is another `verify_jwt: false` function** (RevenueCat calls
with no Supabase JWT; the `Authorization` header is checked inside). It needs
`_shared/revenuecat.ts` and `_shared/revenuecatSync.ts` beside its entrypoint (`premium-sync`, JWT-verified, needs the same two), and its secrets
(`REVENUECAT_WEBHOOK_AUTH`, `REVENUECAT_API_KEY`, optional `REVENUECAT_ENTITLEMENT_ID`,
`REVENUECAT_APPLY_SANDBOX`) are set with `supabase secrets set`; unset, it
answers 503. Merge order with its migration is safe (42P01/PGRST205 answers
503). Detail and activation: `docs/monetization.md`.

Large payloads occasionally drop the MCP connection mid-call (~60KB of files) —
retry `deploy_edge_function` verbatim; it's a transient reconnect. The remote
sandbox's outbound proxy blocks arbitrary domains (`supabase.co` included), so
a post-deploy `curl` smoke test isn't possible there — confirm via the deploy
call's returned `status: "ACTIVE"` and, for request-level confirmation,
`mcp__Supabase__query_logs` with `service: "edge-function"`.

## Supabase access tokens

CI reaches the Supabase Management API with **scoped personal access tokens**
(Account → Access tokens; they start with `sbp_fc`), one per job family, each
in a GitHub Environment whose deployment-branch rule allows `main` only, the
same pattern as the AWS roles (`infra/README.md`, "OIDC trust"). A classic
token is the whole account: every permission on every project, the other
Supabase projects included, and any project created later. As a repo secret,
any workflow on any same-repo branch could read it, and the jobs that used it
also ran `npm ci`.

| Environment secret | Environment | Token scope (project `run-app` only) | Jobs | Endpoints |
|---|---|---|---|---|
| `SUPABASE_FUNCTIONS_TOKEN` | `supabase-functions` | **Edge Functions: read-write** | `deploy-supabase-functions.yml` › `deploy` | `GET`/`POST`/`PUT /v1/projects/{ref}/functions`, `POST .../functions/deploy`, `PATCH`/`DELETE .../functions/{slug}` |
| `SUPABASE_APP_CONFIG_TOKEN` | `supabase-app-config` | **Database: read-write** | `publish-version.yml` › `publish`, `release.yml` › `stage-android`, `stage-ios`, `race-crawler.yml` › `crawl` | `POST /v1/projects/{ref}/database/query` |

- `supabase functions deploy --help` (CLI 3.7) lists the scoped permission it
  needs: `edge_functions_write`, plus `edge_functions_read` with `--prune`. Edge
  Function **secrets** are not in scope, so this token cannot read or set
  `ANTHROPIC_API_KEY` and friends; set those in the dashboard. After a CLI
  bump, check that help text again before widening the scope.
- "Run a query" is listed under both Database levels. Staging and publishing
  `UPDATE public.app_config`, and the race crawler writes the catalogue, so
  grant read-write. That is still arbitrary SQL
  on the whole database, which makes this the more sensitive of the two tokens:
  keep it in jobs that run no npm code.
- **Not `production`:** that environment's subject is what the AWS deploy role
  trusts, so a Supabase job declaring it could also assume that role.
- Secret names differ from the old `SUPABASE_ACCESS_TOKEN` on purpose: an
  environment secret falls back to a repo secret of the same name, which would
  have kept the classic token in play silently while the scoped one was missing.
  `src/workflowSecrets.test.ts` pins the old name's absence, each secret's
  environment, and that no job holding one runs install scripts, `npx` or
  `npm run`.
- **Expiry.** Give each token an expiry (a year at most) and note the date;
  an expired token fails the next deploy or staging run. Rotate by creating
  a new token with the same scope, replacing the environment secret, and
  revoking the old one.

### Rolling it out (one time)

Before merging the PR that switched to these secrets:

1. Supabase → Account → Access tokens → **Generate new token**, choosing
   permissions: organization/project `run-app` only, **Edge Functions:
   read-write**, nothing else; set an expiry. Name it e.g.
   `github-actions supabase-functions`.
2. A second token the same way with **Database: read-write** only, e.g.
   `github-actions supabase-app-config`. No permission picker? Scoped tokens are
   in public alpha and roll out gradually; ask Supabase support for access
   rather than falling back to a classic token.
3. GitHub → Settings → Environments → **New environment** `supabase-functions`:
   Deployment branches and tags → Selected branches and tags → add `main`.
   Add secret `SUPABASE_FUNCTIONS_TOKEN` = token 1.
4. Same for `supabase-app-config` (branch rule `main`), secret
   `SUPABASE_APP_CONFIG_TOKEN` = token 2. Create both with the rule **before**
   merging: GitHub creates an environment the first time a job names it, with
   no branch rule and no secret.

After merging:

5. The merge's `deploy-supabase-functions.yml` run only deploys if a function
   changed; to prove the token anyway, dispatch it from `main` with one
   function name (e.g. `notify-contribution`) and check it goes green.
6. Run "Publish app version" from `main` with the version that is already
   live, as a no-op re-announcement, or wait for the next release's
   `stage-*` jobs, and check the `app_config` audit row it prints. Then dispatch
   "Race crawler" from `main` with `dry_run` off and check it wrote: without its
   token it stays green and only reports, with a warning.
7. Once all three are green: delete the repo secret `SUPABASE_ACCESS_TOKEN`
   (Settings → Secrets and variables → Actions), then revoke the classic token
   in Supabase → Account → Access tokens. Revoke it rather than leave it
   unused: it still reaches every project on the account. If the same token
   also sits in a local `supabase login` or an MCP config, give those their own
   token first.

## Supabase Auth email (SES SMTP and templates)

Moved to `docs/auth.md` ("Supabase Auth email (SES SMTP)" and "Supabase Auth email templates (manual sync)"): the SES identity, SMTP setup, and the manual sync of `supabase/templates/*.html` to the hosted project.

## Sign in with Apple

`LoginScreen`'s Apple button shows **Apple's native sheet on iOS**
(`src/auth/appleSignIn.ts`: `@capacitor-community/apple-sign-in` →
`supabase.auth.signInWithIdToken`) and the same browser + deep-link OAuth path as
Google everywhere else, including as the fallback on a shell without the plugin.
It shows on every platform: an Apple-created account has no password, so the
button must stay reachable from Android and the web. The nonce is the part to
keep straight: Apple is handed the **SHA-256 hash** and embeds it in the identity
token, Supabase the **raw** value it hashes to compare. Swapping them fails with
an opaque "invalid nonce".

**A failed sheet falls back to the browser flow, never to an error.** Only a
dismissal (`1001`) stays silent; any other sheet failure (no Apple Account on
the device, an iPad presentation quirk) returns `null` from
`nativeAppleSignIn` and `LoginScreen` opens the same OAuth flow the web uses.
A Supabase rejection of the token is still shown. Review tests on an **iPad**
even though the app is iPhone-only (`TARGETED_DEVICE_FAMILY = 1`): it runs
there in compatibility mode. The plugin is patched (`docs/live-tracking.md`,
patches).

**The plugin is handed around boxed (`{ plugin }`), never as a promise's value.**
A Capacitor plugin is a proxy that answers *every* property, `then` included, so
`async` returning it (or `.then(m => m.SignInWithApple)`) makes the promise call
`SignInWithApple.then()`, which rejects as "not implemented" and never settles:
the tap paints the crash overlay and nothing reaches the server. The unit test
mocks the plugin as such a proxy; a plain-object mock hides the bug.

The `com.apple.developer.applesignin` entitlement only works if the App ID grants
the capability; `ios-appstore-profile.mjs` preflights that, since a profile
minted without it fails the archive with a bare "doesn't match the entitlements
file".

**App Group (the home and lock-screen widget).** The app and its widget
extension share `group.solutions.camboulive.run` (`docs/home-widget.md`,
"iPhone"). Once, in the Developer portal: Identifiers, the + button, App
Groups, create that group; then on BOTH App IDs (`solutions.camboulive.run`
and `solutions.camboulive.run.widgets`) tick App Groups, press Configure and
tick the group. The App Store Connect API cannot do this. The profile script
preflights the capability on both identifiers; it cannot see whether the group
itself was ticked, which shows up as the same "doesn't match the entitlements
file" at archive time.

### One-time setup (outside this repo)

- Apple Developer → Identifiers: the App ID `solutions.camboulive.run` with
  **Sign in with Apple** enabled as a **primary** App ID; a **Services ID** for
  the browser flow, configured against it with the domain `<ref>.supabase.co`
  and the return URL `https://<ref>.supabase.co/auth/v1/callback`.
- Apple Developer → Keys: a key with Sign in with Apple, bound to that App ID.
  The `.p8` downloads **once**; keep it in the password manager with its Key ID.
- Supabase → Authentication → Providers → Apple. **Client IDs lists both, the
  Services ID first** (the browser flow uses the first entry), then the bundle id
  `solutions.camboulive.run`: the native token's `aud` is the bundle id, and a
  provider that doesn't accept it rejects every native sign-in. The secret is a JWT signed with the key, and **Apple caps it at
  6 months**: regenerate it before it expires, or every Apple sign-in fails.
- Apple → Services → Sign in with Apple for Email Communication: register
  `mail.camboulive.solutions` as a sender domain, or mail to Hide-My-Email
  (`@privaterelay.appleid.com`) addresses is dropped.
- Edge-function secrets for `apple-auth` (below): `supabase secrets set
  APPLE_TEAM_ID=… APPLE_KEY_ID=… APPLE_SERVICES_ID=… APPLE_PRIVATE_KEY="$(cat
  AuthKey_XXXX.p8)"`. Unset, the function answers `{skipped}` and nothing breaks.

### Token revocation on account deletion (guideline 5.1.1(v))

Deleting an account must also revoke its Apple grant. GoTrue doesn't keep Apple's
tokens, so `apple-auth` does, in the service-role-only `apple_auth_grants`
(one row per client the grant was issued to — a token can only be exchanged or
revoked under its own client):

- **Native**: the sheet's one-time `authorizationCode` is exchanged under the
  bundle id for a refresh token.
- **Browser**: GoTrue hands Apple's refresh token back once, on the session the
  OAuth exchange mints (`provider_refresh_token`); App.tsx's auth listener
  forwards it when Apple is the identity that just signed in, and the function
  validates it under the Services ID.
- Either way the token's `sub` must match the caller's Apple identity before it
  is stored. `DeleteAccountModal` calls `revoke` **before** `delete_my_account`
  (the rows cascade away with the user) and never lets a failure block deletion.

- With no stored grant (an account from before this shipped, or a `store` that
  never landed), iOS shows the sheet once more at deletion and the function
  exchanges and revokes that fresh code at once, which is Apple's own
  recommended deletion flow. Web and Android have no equivalent, so there the
  revoke is skipped.

The function mints its own 5-minute client secrets from the same key, so it has
no 6-month expiry of its own. Its errors are generic (400 when Apple refused the
grant, 502 otherwise); the detail is in the function logs only.

## Web deploy: cache headers and old chunks

`deploy.yml` syncs `dist/assets/` (content-hashed) as `immutable` for a year and
everything else as `no-cache`, so a browser never runs a stale `index.html`.
Assets are synced first and never `--delete`d: a tab still open on the previous
build lazy-loads its own chunks, so the workflow prunes only assets older than
30 days that the current build does not ship. `aws s3 sync` sets headers only on
objects it uploads, so an asset unchanged since before this rule keeps none.

## CI caching & budget

- **All workflows use Node 24** (Capacitor 9 CLI floor) — keep new workflows on
  24 so they share one npm cache key family. Every `setup-node` step sets
  `check-latest: true`: without it a bare `24` resolves to the runner image's
  cached build, which can lag a Node security release by days.
- **Android — the cache is seeded from `main`, read everywhere else.** GitHub
  scopes each ref's Actions cache to itself; a run may restore only its own
  ref's cache **plus the default branch's**. So `android-main.yml` builds
  Android on push to `main` (`gradle/actions/setup-gradle` writing, since it's
  the default branch) to seed the Gradle dep + task-output build cache;
  `android-pr.yml` and `release.yml` run setup-gradle with **no
  `cache-read-only` override** (its default is read-only off the default
  branch) so they *consume* that seed. Do NOT set `cache-read-only: false` on
  the PR/release jobs — that makes each PR/tag write its own private cache
  instead of sharing main's. A brand-new PR before main has seeded is cold
  once, then warm. `android/gradle.properties` enables `caching`/`parallel`
  with a 4 GB heap but **not** `configuration-cache`: setup-gradle v6 dropped
  config-cache persistence entirely, so it was pure overhead in CI (opt in
  locally instead).
- **setup-gradle runs v6's default `cache-provider: enhanced`** — the
  fine-grained, deduplicating cache v4 had built in, which Gradle extracted
  into the proprietary `gradle-actions-caching` component at v6. Deliberate:
  it is free in perpetuity for public repos, the cache itself still lives in
  GitHub's Actions cache (only cache-key metadata reaches Gradle, under its
  Terms of Use safe harbour), and the component is vendored in
  gradle/actions so the SHA pin still covers everything that runs. `basic` is
  NOT the v4 behaviour — it is a plain `@actions/cache` path cache with no
  restore-key matching, which is exactly what lets PRs read main's seed above.
- **iOS:** SPM clones are pinned to `ios/SourcePackages`
  (`-clonedSourcePackagesDirPath`, gitignored) and cached via `actions/cache`
  keyed on the repo name + `package-lock.json` (the plugin versions decide the
  remote packages; the synced `CapApp-SPM/Package.swift` only holds local paths), and
  the repo name is in the key because SwiftPM bakes the runner's absolute
  workspace path (`/Users/runner/work/<repo>/<repo>`) into `SourcePackages`
  state, so a cache surviving a repo rename fails the archive with "no
  XCFramework found at" the old path. There is **no** `main`
  iOS seed (macOS minutes bill ×10, and `ios-pr.yml` is path-filtered to
  `ios/**`), so the SPM cache is same-ref only. Deliberately no DerivedData
  caching (unreliable invalidation, big caches, small win).
- Repo is public → standard runners are free and unmetered, but the 10 GB
  Actions cache (LRU-evicted) still applies, so keep an eye on what the Android
  and SPM caches hold. PR APKs use `retention-days: 14` to keep artifact
  storage tidy.
- **PR APK builds are opt-in via the `apk` label** (`android-pr.yml`): the job
  is skipped unless the PR carries the label (it was ~34% of all billable
  Actions minutes when it ran on every push). Add the label to get a
  sideloadable debug APK, rebuilt on every subsequent push while it stays set;
  `workflow_dispatch` bypasses the gate. Semgrep likewise runs on PRs only —
  deliberately not re-run on push to main (pure duplicate spend).
