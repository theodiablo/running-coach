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
release runs exactly once; the `tag` job needs `permissions: contents: write`.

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
  Store Connect ("Invalid Signature") on apps with embedded frameworks (all
  Capacitor apps — hence the manual .p12).
- Upload validation demands `NSHealthUpdateUsageDescription` in Info.plist even
  though the app never writes to Health — HealthKit framework presence alone
  triggers it, so keep that key when touching Info.plist.

## iOS toolchain (Xcode 27+, scene lifecycle)

Both iOS jobs (`ios-pr.yml`, `release.yml`) run on GitHub's `xcode-27` image and
select the newest Xcode 27+ on it, failing if `xcrun` reports an iOS SDK below 27.
That label is still a GitHub *preview*; move to the GA macOS image that ships
Xcode 27 once one exists. The deployment target (15.4) is a floor, not a ceiling:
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
`run_number*1000 + run_attempt`, versionName/MARKETING_VERSION is the `v*` tag
(`android/app/build.gradle` reads env; iOS gets xcodebuild command-line
overrides). The `run_attempt` term matters: BOTH stores permanently reject a
re-used build number, and a bare `run_number` repeats on "re-run failed jobs" —
exactly what happens after a partial release. Seen in practice: run 45's retry
re-sent versionCode 45 and Play rejected it outright.

The two platform jobs are independent, so one store's failure never blocks the
other; each job STAGES its OWN `app_config` pending column (`pending_version`
for Android, `pending_version_ios` for iOS) only after its upload succeeds, so a
partial release never stages a version a store didn't get.

Both those steps and `publish-version.yml` reach the database through
`scripts/supabase-query.sh` (Management API `POST
/v1/projects/{ref}/database/query` with `SUPABASE_ACCESS_TOKEN`), **not** the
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
(hard gates) are bumped by hand on a breaking change.

`App.tsx` selects all four columns and compares the installed version
(`App.getInfo()`) against its platform's pair via `versionStatus`
(`src/utils/version.ts`); a failed check never blocks the user. On a Play
install the *soft* prompt then follows Play instead (next section), so
`latest_version` matters there only for installs Play can't answer for.
`APP_STORE_ID` (`src/constants.ts`) is the number in the app's App Store
Connect URL. The shell doesn't need it (it looks its listing up by bundle id
once public); the web's "get the app" links do, at launch.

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
in PostHog from the last 30 days (`checkBuildCrashes`, `_shared/crashes.mjs`;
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
  reached`. The "Promote iOS" run goes red for that reason alone. It is
  expected: don't re-run it, don't re-dispatch it for older builds, and don't
  count it as a release failure. The upload itself (the release run's iOS job)
  must still be green, and builds reach the internal testers as usual.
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
  and is a no-op once the build is in review.

`dry_run` resolves and prints every write without making it. Reads retry
transient failures; writes never do. As on Android, promotion is not
publication: run "Publish app version" once the release is live.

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
`coach-agent` if `_shared/**` changed too. Needs a `SUPABASE_ACCESS_TOKEN` repo
secret (deploy rights on `run-app`) and a `SUPABASE_PROJECT_REF` repo variable.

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
`supabase/functions/_shared/coach/*.mjs`, go straight to
`mcp__Supabase__deploy_edge_function` with that project id,
`name: "coach-agent"`, `entrypoint_path: "source/index.ts"`,
`verify_jwt: true`, and a `files` array of **exactly these**, read fresh
off disk (content must match current `git` state):

- `source/index.ts` ← `supabase/functions/coach-agent/index.ts`
- `_shared/coach/engine.mjs`, `_shared/coach/validation.mjs`,
  `_shared/coach/tools.mjs`, `_shared/coach/mock.mjs`,
  `_shared/coach/styles.mjs`, `_shared/coach/runDigest.mjs`,
  `_shared/coach/mistral.mjs`, `_shared/coach/weeks.mjs`,
  `_shared/coach/recovery.mjs`, `_shared/coach/open.mjs`,
  `_shared/coach/phase.mjs`, `_shared/coach/runnerFacts.mjs` (same relative names, read from
  `supabase/functions/_shared/coach/`), and `_shared/premium.mjs`.

Omitting `styles.mjs` breaks the function at boot — `tools.mjs` imports it;
likewise `runDigest.mjs`, `mistral.mjs`, `phase.mjs` and `premium.mjs`, all
imported by the entrypoint (`weeks`, `recovery` and `open` by the engine, tools
and validator; `runnerFacts` by `tools`, `runDigest` and the entrypoint).
This naming is load-bearing: the entrypoint's `../_shared/coach/*.mjs` imports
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
as `coach-agent` above): `liveShare.mjs` for `live-watch`, `livePublish.mjs`
(which itself imports `liveShare.mjs` — upload both) for `live-publish`.
`live-publish` additionally needs the `20260805062612_live_runs_publish_token`
migration applied (it is) or it answers 500 by design. See
`docs/live-sharing.md` for the capability model.

**`revenuecat-webhook` is another `verify_jwt: false` function** (RevenueCat calls
with no Supabase JWT; the `Authorization` header is checked inside). It needs
`_shared/revenuecat.mjs` and `_shared/revenuecatSync.ts` beside its entrypoint (`premium-sync`, JWT-verified, needs the same two), and its secrets
(`REVENUECAT_WEBHOOK_AUTH`, `REVENUECAT_API_KEY`, optional `REVENUECAT_ENTITLEMENT_ID`,
`REVENUECAT_APPLY_SANDBOX`) are set with `supabase secrets set`; unset, it
answers 503. Merge order with its migration is safe (42P01/PGRST205 answers
503). Detail and activation: `docs/monetization.md`.

Large payloads occasionally drop the MCP connection mid-call (~60KB of files) —
retry `deploy_edge_function` verbatim; it's a transient reconnect. The remote
sandbox's outbound proxy blocks arbitrary domains (`supabase.co` included), so
a post-deploy `curl` smoke test isn't possible there — confirm via the deploy
call's returned `status: "ACTIVE"` and, for request-level confirmation,
`mcp__Supabase__get_logs` with `service: "edge-function"`.

## Supabase Auth email (SES SMTP)

**Supabase's built-in SMTP sends 2 emails per hour, project-wide.** It is a
development convenience, not a mail service — the cap is not per user, so on the
free plan two password resets in an hour is the whole allowance and everyone
else gets a 429 (`authErrorMessage` renders it as the amber cooldown). The fix
is not a paid plan: **it is our own SMTP**, which is free-plan-compatible and
also what makes the limit configurable.

Sending goes through SES on a dedicated identity, `mail.camboulive.solutions`
(`infra/ses_sending.tf`), separate from the apex — which receives inbound mail
and sends the contribution notifier, and which any future marketing sending
would otherwise share. **Auth mail gets its own reputation on purpose**: a
campaign's complaint rate must never be able to take password resets down with
it. News mail has its own identity, `news.camboulive.solutions` (`docs/email.md`);
it never goes through GoTrue, whose mailer is for user-triggered transactional
links only.

**Check the account is out of the SES sandbox before pointing Supabase at it.**
Production access is granted per AWS account and region, not per domain, so it
covers `eu-west-1` as a whole; in the sandbox SES delivers only to verified
addresses at 200/day, and every real signup fails silently. Console → SES →
Account dashboard says which.

### Setting it up

1. **`terraform apply` from a workstation, from the branch, BEFORE merging.**
   A change that widens the CI policy cannot be applied by CI itself
   (`infra/README.md`), and applying first leaves the merge with nothing to do
   — the workflow skips apply on a zero-change plan, so `main` stays green.
   Merging first gets a half-applied plan and a red default branch. Until that
   apply runs, the PR's own `terraform` check is red too: the Route 53 zone
   lookup needs a read the deployed plan role does not have yet
   (`infra/README.md`).
2. Wait for verification. The same apply writes the DNS records (DKIM CNAMEs,
   MAIL FROM MX and SPF, DMARC and the `_report._dmarc` record authorising its
   off-domain `rua` mailbox) into Route 53, so there is nothing to copy — but
   SES will not send until it sees them, usually minutes. SES → Verified
   identities → `mail.camboulive.solutions` says **Verified** when it is ready;
   configure Supabase before that and every auth email fails.
3. Dashboard → Authentication → Emails → **SMTP Settings**:
   host `email-smtp.eu-west-1.amazonaws.com`, port 587, sender
   `noreply@mail.camboulive.solutions`, username/password from a hand-made
   access key on `run-app-ses-smtp-auth` (`infra/README.md`, "Rotating the SMTP
   credentials": the password is the secret run through the SES SigV4
   transform, which `infra/ses-smtp-password.py` computes; the raw secret will
   not authenticate). Terraform no longer holds the key, so its secret never
   reaches state.
4. Dashboard → Authentication → **Rate Limits** → "Emails sent per hour". With
   custom SMTP the default becomes 30/hour and the field unlocks; raise it to
   whatever the signup volume needs (current values: `docs/capacity.md`). `[auth.rate_limit] email_sent` in
   `supabase/config.toml` is the **local stack only** and does not drive the
   hosted project — same manual-sync rule as the templates below.
5. Send a real password reset and check the headers: `dkim=pass` and
   `spf=pass` both aligned to `mail.camboulive.solutions`.

**When auth mail stops sending, the auth logs name the cause verbatim** —
Supabase → Logs → Auth, `/recover` or `/signup` at status 500. The client only
ever shows `authErrors.emailSendFailed` (GoTrue reports every mailer failure as
one `unexpected_failure`), so the log is the only place the reason exists. A 554
"Access denied" naming a resource ARN is an IAM gap in the SMTP user, not a
verification or sandbox problem: SES authorises a send against the identity
**and** the identity's default configuration set, so both belong in
`data.aws_iam_policy_document.ses_smtp_auth` — which is the boundary as well as
the grant, and editing it is a local apply (`infra/README.md`).

Rotating the credentials is `terraform taint aws_iam_access_key.ses_smtp_auth`
plus a new apply, then pasting the new pair into the dashboard. Nothing reads
them automatically.

## Supabase Auth email templates (manual sync)

The transactional emails Supabase Auth sends (confirm signup, reset password,
**change email address**) are **project configuration, not migrations** — no
workflow, migration or MCP tool deploys them. Source of truth lives in
`supabase/templates/*.html`, wired into `supabase/config.toml` under
`[auth.email.template.*]` / `[auth.email.notification.*]`, which is what
`supabase start` uses locally. The two sections resolve `content_path` from
**different bases** — `[template]` from the directory the CLI runs in (the repo
root, so `./supabase/templates/x.html`), `[notification]` from the config file's
own directory (so `./templates/x.html`). Copying one convention onto the other
breaks *every* CLI command that loads the config, including the release
workflow's version-staging step, which runs after the stores are published;
`src/supabaseConfig.test.ts` fails CI on a path that doesn't resolve. The hosted
project reads only what's in
**Dashboard → Authentication → Emails**, so after changing a template file,
paste the same body (and subject) into the matching dashboard template — and
flip the matching toggle where one exists. Nothing warns you if you forget: the
change simply never reaches a real user.

### The email-change pair

Two templates, and the settings they depend on, must move together:

| File | Dashboard template | Sent to |
|---|---|---|
| `email_change.html` | Change Email Address | the **new** address — the confirmation link |
| `email_changed_notification.html` | Email Changed Notification (needs its toggle **on**) | the previous address — after the fact, no link |

This shape is deliberate. **Secure email change (`double_confirm_changes`) is
OFF**: with it on, GoTrue sends the *same* `email_change` template to both
addresses with a different one-time link in each and cannot tell the template
which recipient it is rendering for, so a user gets two identical-looking mails
and the change lands only after both links — which reads as "why two emails, and
why did clicking one do nothing?". The `email_changed` notification restores the
security property that removed (the old address still hears about the change)
without adding a second thing to act on.

If you ever turn `double_confirm_changes` back on, `email_change.html` and the
app copy in `src/i18n/locales/*/settings.json` (`emailConfirmNote`,
`emailPending`) both become wrong — they name a single inbox. Test any change by
running the real flow: Settings → Account → Change, open the link in the new
inbox, and confirm the notification arrives at the old one.

### The password-reset pair

| File | Dashboard template | Sent to |
|---|---|---|
| `recovery.html` | Reset Password | the account's address — the link that opens the new-password screen |
| — (stock copy) | Password Changed Notification (needs its toggle **on**) | the account's address — after the fact, no link |

`recovery.html` builds its own link rather than using `{{ .ConfirmationURL }}`:
GoTrue's redirect through `/verify` can land as a bare `?code=`, which
`classifyAuthUrl` would have to read as an ordinary sign-in — dropping the user
into the app with no way to set the password they came to replace. The
`?token_hash=&type=recovery` shape it sends instead is unambiguous on the web
and on the native deep link alike. The app still recognises the stock shape
(`?code=&type=recovery`, and supabase-js's `PASSWORD_RECOVERY` event), so a
dashboard that has drifted back to the default template degrades rather than
breaking — but it degrades to a shape whose classification depends on which
flow GoTrue picked, so keep them in sync.

Test a change by running the real flow: **Forgot your password?** on the login
screen, open the link on a *different* device from the one that asked (the
common case, and the one where a PKCE `?code=` would be unexchangeable), set a
new password, and confirm the notification arrives.

### The password-reset pair

| File | Dashboard template | Sent to |
|---|---|---|
| `recovery.html` | Reset Password | the account's address — the link that opens the new-password screen |
| — (stock copy) | Password Changed Notification (needs its toggle **on**) | the account's address — after the fact, no link |

`recovery.html` builds its own link rather than using `{{ .ConfirmationURL }}`:
GoTrue's redirect through `/verify` can land as a bare `?code=`, which
`classifyAuthUrl` would otherwise have to read as an ordinary sign-in — dropping
the user into the app with no way to set the password they came to replace. The
`?token_hash=&type=recovery` shape it sends instead is unambiguous on the web
and on the native deep link alike. The app still recognises the stock shapes
(`?code=&type=recovery`, and supabase-js's `PASSWORD_RECOVERY` event), so a
dashboard still on the default template degrades rather than breaking — but it
degrades to a shape whose classification depends on which flow GoTrue picked,
so keep the two in sync.

Test a change by running the real flow: **Forgot your password?** on the login
screen, open the link on a *different* device from the one that asked (the
common case, and the one where a PKCE `?code=` is unexchangeable), set a new
password, and confirm the notification arrives.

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

## CI caching & budget

- **All workflows use Node 22** (Capacitor 8 CLI floor) — keep new workflows on
  22 so they share one npm cache key family. Every `setup-node` step sets
  `check-latest: true`: without it a bare `22` resolves to the runner image's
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
  keyed on the repo name + the *synced* `CapApp-SPM/Package.swift` — the cache
  step must stay AFTER `npx cap sync ios`, which rewrites that manifest, and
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
