# Running Coach

A React 19 + Vite single-page running-training app. State is client-side and
mirrored through `db` into an in-memory cache that debounce-upserts to a single
per-user Supabase `app_state` JSONB row.

## Maintaining this file
Keep this file lean and current: durable, cross-cutting rules only. Deep
per-feature detail lives in `docs/` (index at the bottom) — when you learn
something durable, put a one-line rule here only if it applies across tasks;
otherwise update the relevant `docs/` file in the same change. Record reusable
rules, not a changelog; delete anything stale.

## Talking to the maintainer
- **No progress updates mid-task.** Work silently and report once, when the task
  is finished: narration costs tokens and buries the messages that matter.
  Write earlier only when blocked on the maintainer's decision or approval, or
  before something risky or irreversible.
- **The final message stands alone:** the outcome first, then anything that needs
  the maintainer (a question, a failure, a skipped check), never only in an
  earlier message. Don't repeat what was already reported.
- **Same for PR and CI events:** say nothing while checks are pending or an event
  changes nothing; write when CI is green, or when something needs the maintainer.

## Sub-agents
Pick the model per task, don't inherit by default. Sonnet 5.5 is strong enough
at coding that `sonnet` is the default for implementation, refactors, test
writing, bug investigation and read-only sweeps; `haiku` for trivial mechanical
work (grep-and-verify dead code, comment/lint audits, mass renames). Reserve
`opus` for the few calls where being wrong is costly: security-sensitive review
(RLS, auth, premium gating), architectural decisions, and adjudicating what a
test is really protecting. Fan out read-only investigators in parallel and apply
their findings yourself — parallel agents editing overlapping files conflict.
Always re-verify a finding before acting on it; agents report false positives.

## Setup & commands
- `./scripts/setup-env.sh` first in a fresh checkout — npm deps (via `npm ci`,
  so patch-package starts from pristine packages) plus Deno, which
  `typecheck:supabase` needs, and Terraform at `terraform.yml`'s pinned version. A SessionStart hook runs it in web sessions, and
  it is what a cloud environment's setup script should point at. Idempotent.
  The cloud sandbox's egress allows the npm registry and jsr.io but not
  deno.land, esm.sh or GitHub downloads — so Deno comes from npm, and edge
  functions import with `npm:` specifiers, never an esm.sh URL. Each function
  directory needs its own `deno.json` (`docs/release.md`) or the Supabase
  Preview check fails to bundle it.
- `npm run dev` — Vite dev server.
- `npm test` — Vitest (run mode); `npm run test:watch` for watch. Suite lives
  in `src/**/*.test.{ts,tsx}`. `.ts` suites run in the `node` environment,
  `.tsx` in jsdom (booting jsdom was most of the suite's wall time). The node
  project shares workers (`isolate: false`), so `src/test/setup.ts` resets the
  module registry per file and a `.ts` suite must not leave global state
  (timers, stubs, env) behind. A `.ts`
  suite that needs `window`/`localStorage` opts in with a first-line
  `// @vitest-environment jsdom` docblock.
  Invariants over generated inputs live in `*.property.test.ts` (fast-check);
  bias generators toward the edge you are guarding, since uniform random input
  rarely reaches a corner, and check a new property catches a planted bug.
  `await fc.assert(...)`: fast-check 5 reports through a promise, and an
  un-awaited failure reads as a passed test (`src/propertyTests.test.ts`).
- `npm run lint` — Oxlint (`.oxlintrc.json`; no ESLint in the repo), type-aware
  through `oxlint-tsgolint` (`--type-aware`, `src/**` only: floating promises,
  exhaustive switches). Keep it clean, unused disable directives included.
  `tsc` caches under `node_modules/.cache`. A PostToolUse hook lints each file
  an agent edits.
- `npm run typecheck` — app TS check; `npm run typecheck:supabase` — Deno check
  for edge functions; `npm run typecheck:all` — both (CI runs this).
- `npm run build` — production build (runs `typecheck` first) → `dist` for
  S3/CloudFront.
- `npm run infra:validate` — `terraform fmt -check` + `validate` on `infra/`
  (no AWS credentials needed); run it before pushing an `infra/` change.

## Lint rules
Many conventions here are enforced by project rules, Oxlint JS plugins in
`lint-rules/` (`local/*`, and `seams/*`: one rule per seam so its owning file can
switch just that one off), and each error message says why; `src/lintRules.test.ts`
tests them and the config's scoping. An exception is a colocated
`// oxlint-disable-next-line <rule> -- <reason>` using the name the diagnostic
prints, never a config allowlist, and never a bulk baseline. Oxlint overrides
have no `ignores`: carve a path out with a later override that turns rules off,
listing the rule's plugin in that override too (a built-in plugin's rule is
otherwise left on); `import` sits in the top-level `plugins`, which
`import/no-cycle` needs. A whole surface
with its own design language may be scoped out of a style rule in config
(`src/marketing/` from `no-arbitrary-design-values` and `no-raw-palette`); that is scope, not an
exception. Turn a new
mechanical rule into lint rather than prose; cross-file and non-JS checks (the
locale JSON included) stay as tests (`src/migrationConventions.test.ts` pins the
function rules below, `src/repoConventions.test.ts` the repo-wide ones).

## TypeScript
- App source and tests live in `src/**/*.{ts,tsx}` (lint rejects `.js`/`.jsx`
  there). Use `.tsx` only for files containing JSX.
- **TypeScript 7** (the native compiler, `tsc` = `npm run typecheck`): the
  package has no JavaScript API, so never add a tool that imports `typescript`
  as a library (why lint is Oxlint, not typescript-eslint). Vite and Vitest
  transpile on their own.
- `tsconfig.json` goes past `strict`: `erasableSyntaxOnly` (no enums,
  namespaces or constructor parameter properties), `verbatimModuleSyntax`
  (type-only imports say `import type`), `noImplicitOverride`, unused
  locals/parameters (prefix an unused one `_`) and every path returns.
  `noUncheckedIndexedAccess`: an index read may be `undefined`, so guard it,
  or assert with `!` only where the index is provably in range.
  `exactOptionalPropertyTypes`: `k?: T` means absent, not `undefined`; a prop
  or field that is passed `undefined` declares `k?: T | undefined`, or the
  caller omits the key (`...(v !== undefined && { k: v })`).
- Edge-function entrypoints are Deno TypeScript (`deno check` via
  `npm run typecheck:supabase`); they get only the `local`/`seams` rules, not
  the browser config.

## Architecture
- **Entry gate (`src/App.tsx`):** one branch on the auth session. Signed-out
  web gets the lazy marketing chunk (`src/marketing/MarketingGate.tsx`) wrapped
  in `ChunkLoadBoundary` (fallback: the static `LoginScreen`; swallows only
  chunk-load errors) — keep any future top-level `lazy()` gate behind this same
  pattern. Inside the app, heavy views and modals are lazy too: declare one in
  `src/lazySurfaces.ts` and mount it through `LazyGate` (Suspense +
  `ChunkLoadBoundary`), never a bare `lazy()` (lint); the
  onboarding wizard stays a static import (a failed chunk must not skip the
  medical gate). Web-only-and-heavy code goes behind the build-time
  `import.meta.env.VITE_NATIVE_BUILD` flag (constant-folded out of native
  builds), not a bare `isNative` runtime check, which still ships the code in
  the APK. Marketing copy commitments, SEO, and the brand mark:
  `docs/marketing.md`.
- **The hub mounts only for the user whose store is loaded** (`storeReadyUid` in
  `App.tsx`, never a sticky boolean: a session that returns after a null one
  would mount it over the cleared cache), and **it writes the store only through
  its writer** (`useStoreWriter`, `src/storeWriter.ts`; a bare `db.set` is a lint
  error). The writer refuses a write once its hub is unmounted or the cache was
  replaced under it (a load, a merge that remounts), and one that empties a
  collection the hub held several items of (`{ shrink: true }` is the runner's
  own restore); a refusal from a mounted hub is reported as a crash event. A hub's async callback still checks `alive` first.
  `src/db.lifecycle.property.test.ts` replays generated sign-outs, remounts and
  late callbacks against the real store: extend its hub model with a new kind
  of write rather than reasoning about it.
- **One route, no router.** `main.tsx` branches on `/watch/:token` *before*
  `<App/>` mounts, so no auth/store effect runs for a stranger
  (`docs/live-sharing.md`). **Vite's `base` is a property of the deploy; every
  target declares its own** (`vite.config.ts`, `src/assetBase.test.ts`): web `/`,
  PR preview `/pr/<n>/`, shells `./` — a mismatch is a white page that cannot
  report itself. `src/RunningCoach.tsx` is the single state hub (`runs`, `plan`,
  `settings`, modal flags, `tab`) and passes a `shared` bag to every view; to add
  cross-view state or an action, define it there and add it to `shared`. A
  started recorder *minimizes*, never unmounts (that stops the recording). The
  header brand mark is `goHome`, a full reset (`dismissAll`, drop pending
  prefills/highlights, remount via `homeNonce`): new navigation intent state
  belongs in it. Detail: `docs/ui-flows.md` ("Navigation").
- **Layout:** views in `src/views/`, modals/full-screen flows in `src/modals/`,
  reusable widgets in `src/components/`, pure helpers in `src/utils/`.
- **Persistence:** `db.get/set(STORAGE_KEYS.*)` (`src/db.ts`,
  `src/constants.ts`). Every state change is mirrored to `db` in the same
  handler that calls `setState` (through the hub's writer, above). Writes debounce ~600ms into a single upsert
  and flush on page hide/unload, one at a time (overlapping upserts on a slow
  link can land out of order). **Two devices can be open at once, so a save never
  overwrites a write it has not seen:** the save is conditional on the row's
  `updated_at` still being the one this device last read or wrote (compared
  verbatim; each device stamps it from its own clock); on a conflict it reads
  the row and three-way merges it (`mergeBlobs`, `src/utils/blobMerge.ts`: runs
  by id, plan sessions by id, runIds released with their run, keys compared
  order-free since jsonb reorders them, races on the list by edition), then remounts the app. If the remount
  is skipped (a recording), later saves merge against what the UI still shows.
  Every flush attempt first snapshots the cache, with the row it was made on,
  to localStorage (`UNSYNCED_STATE_KEY`); a failed save retries (online
  event, foreground, and a timer backing off 30s → 5min) and the snapshot is
  merged into the server row on the next boot — an offline save must survive the process being killed. Each
  successful load/flush also mirrors the confirmed blob to `OFFLINE_STATE_KEY`
  for the offline boot below (cleared on sign-out — it's account data; the
  runner's own sign-out also drops the unsynced snapshot, a dead token does not).
- **A failed load must never become a write.** The upsert replaces the whole
  `data` blob, so an unpopulated cache would erase the row. On a failed read `initStore`
  boots from the `OFFLINE_STATE_KEY` mirror when it has one for that user
  (≤7 days old) — a real copy of the row, so the invariant holds — returning
  `"offline"`; a read still pending after `BOOT_READ_BUDGET_MS` boots the same
  way (`"slow"`) and reconciles when it lands, so a weak network never holds
  the splash. The first server contact then *reconciles before any upsert*
  (a foreign write is adopted over untouched local state and merged with local
  edits; `subscribeStoreRefresh` remounts the app when the cache changed). With no usable mirror it
  returns `"failed"` and the store stays read-only (`isStoreLoaded()`);
  `App.tsx` renders `StoreLoadError` (retry) rather than falling through to
  the app, which would read as a new account and trigger onboarding. Never
  "recover" from a read failure with an empty default. **An anonymous read is a
  failed read:** with an expired token whose refresh failed, supabase-js quietly
  sends the anon key and RLS answers "no row" with no error, so the `app_state`
  read pins the session's own token (`readRow`). The auth twin: an offline (or,
  after `AUTH_FAST_BOOT_MS`, a slow) cold start with an expired token gets its
  session from `readOfflineSession` (`src/utils/offlineSession.ts`), not the
  login screen or a ~30s refresh.
- **The first requests after a sign-in can 401.** PostgREST refuses a token
  whose `iat` is ahead of its own clock (`PGRST303`, "JWT issued at future"),
  and Supabase's auth and PostgREST nodes drift by seconds — so only the burst
  fired right after a sign-in/sign-up confirmation is ever exposed, and the same
  token works moments later. `fetchWithTimeout` (`src/supabase.ts`) retries that
  one code with a backoff; never read a PGRST303 as a real auth failure or as a
  failed load (it lands new sign-ups on `StoreLoadError`).
- **Supabase config:** URL + anon key in `src/config.ts`.
  `VITE_SUPABASE_URL` is required at build time; workflows construct it from
  repo variable `SUPABASE_PROJECT_REF`. Don't hardcode project refs or
  credentials anywhere else.
- **AWS resources are Terraform** (`infra/`, state in `s3://run-app-tfstate`) —
  never the console or a one-off CLI call (credentials excepted, so their
  secrets stay out of state: `infra/README.md`). `terraform.yml` plans on PRs and
  **applies on merge to `main`**, so merging an `infra/` change changes AWS.
  Apply refuses any destroying/replacing plan unless dispatched with
  `allow_destroy`. Pre-Terraform resources are adopted with `import` blocks;
  account-wide shared ones (the GitHub OIDC provider) stay `data` sources so
  this config can never destroy them. The one role that can read a backup
  (`infra/restore/`, for `db-restore.yml`) is a separate root applied from a
  workstation only: never move it into `infra/` or under the CI role prefix. Detail: `infra/README.md`.
- **A CI credential lives in a main-only GitHub Environment, scoped to the one
  job family that needs it** — never a repo secret, never a classic
  account-wide token, and never in a job that runs npm install scripts, `npx`
  or `npm run` (split build from deploy, as `deploy.yml` does).
  `src/workflowSecrets.test.ts` pins it; Supabase tokens: `docs/release.md`.
- **Migrations are append-only** once a version may have reached Supabase:
  never rename/remove a pushed `supabase/migrations/*.sql` version — keep a
  no-op marker and put real schema in a later migration. **Never hand-pick the
  timestamp** — use `supabase migration new <name>`. Supabase keys migrations by
  the version prefix alone, so two files sharing one are indistinguishable and
  the second silently never runs;
  `src/migrations.test.ts` fails CI on a collision. **Merging to `main` applies
  them**: the Supabase GitHub integration runs pending migrations under the
  file's own version, minutes after the merge, so a migration ships with its PR
  and is never applied by hand first. Never pre-apply one through the MCP
  `apply_migration` (it records its OWN version, and the integration then runs
  the file again under the repo's) — read-only `execute_sql` checks are fine.
  Edge functions deploy on the same merge with no ordering between the two, so
  a function must tolerate its migration not having landed yet. Detail:
  `docs/release.md` ("Database migrations").
- **New `public` functions are `security invoker` with `set search_path = ''`
  and fully-qualified references.** Reach for `security definer` only when the
  function must touch something the caller can't (the `auth` schema, another
  user's row) — then revoke `EXECUTE` from `public, anon, authenticated` and
  grant it to `service_role` alone, unless the client is the intended caller
  (`delete_my_account`, `race_field`, `race_group`, `race_group_link`,
  `race_group_join`, `share_card_count`, `signup_source_count`, `signup_link_count`, `widget_tap_count`: the accepted lint-0029 findings, listed in
  `src/migrationConventions.test.ts`). Service-role-only
  tables pair `enable row level security` (no policies = deny all) with an
  explicit `revoke all ... from anon, authenticated`; the linter's INFO
  `rls_enabled_no_policy` on them is the intent, not a gap. RLS policies call
  `(select auth.uid())`, never a bare `auth.uid()` (re-evaluated per row). **A new table
  needs an explicit `grant ... to service_role`** for whatever an edge function
  does with it: this project's default privileges give service_role no
  SELECT/INSERT, and supabase-js reports the denial as `error` with `data:
  null`, which an unchecked read takes for "no row".
  `src/serviceRoleGrants.test.ts` fails CI on a gap; name a JWT-carrying
  client `userClient` so it is told apart. Lint (`local/supabase-check-error`)
  makes every `.from()`/`.rpc()` read destructure `error`.
- **Auth** (`docs/auth.md` holds the full invariants):
  - Every native deep link goes through the pure `classifyAuthUrl`
    (`src/utils/authCallback.ts`); add a new callback shape there with a test,
    never as a branch in `App.tsx`. Recovery outranks `?code=` and is redeemed
    into its own session or fails, never falling through to the session the
    device already holds. Every branch ends in visible feedback
    (`AUTH_NOTICE_EVENT`: a signed-in user never sees `LoginScreen`).
    `profiles` has no email column: read `user.email` from the session.
  - Never print a GoTrue error verbatim: `authErrorMessage`
    (`src/utils/authErrors.ts`) maps it to a copy key and a tone (a mailer
    cooldown is amber `info`, never red); only an unmapped one keeps the
    server's message. A successful send leaves nothing to press again.
  - The login screen has one form and never asks the user to classify
    themselves: `invalid_credentials` is identical for "no account" and "wrong
    password", so telling them apart is an account-enumeration oracle; a
    `signUp` 200 is not proof a mail went out; reset copy never claims one did.
  - Google and Apple sit side by side on every platform; Apple is required by
    App Store guideline 4.8, and its grant is stored so deletion can revoke it.
  - Email change: `double_confirm_changes` is off, so keep the `email_changed`
    notification on (the only guard against a silent takeover); always
    `refreshSession` and let `user.new_email` decide what to say. Auth mail
    leaves through our own SES identity, never Supabase's 2/hour built-in SMTP;
    news mail never goes through GoTrue. Templates are project config
    (`supabase/templates/*.html`), synced by hand.
- **Multi-user:** open public signups — no single-user assumptions; per-user
  isolation via RLS on `app_state` and `profiles`.
- **Runner data crosses users through four doors only.** Live sharing
  (`live-watch` behind `/watch/<token>` and the follow list at `/watch/`:
  the run in progress while it is shared; `live-cheer`: a visitor's cheer,
  a count only; `docs/live-sharing.md`, `docs/cheers.md`). The race field
  (`race_field()`: nothing until 3 others joined, no ids). The race group
  (`race_group()` for members, `race_group_preview()` behind the
  `group-invite` function for a link holder: public names and opted-in
  goals of people who joined by link, no ids). A shared card (`c` behind
  `/c/<token>`: one card's parameters, validated and rebuilt server-side,
  no free text (the device attribution is the brand, Garmin with a constrained model), and its 30-day
  preview image; no ids, no run, no coordinates; the caps are database
  triggers and a flagged account (`share_links`) stays outside the kill
  switch; `docs/share-link.md`). Memberships,
  `profiles.public_name` and published cards are server-side consent,
  never in the blob. Widening any is a design change with its own security
  review: `docs/race-field.md`, `docs/race-group.md`.
- **Plan building:** `buildPlan` (`src/utils/plan.ts`) is the one plan author;
  style ratios live in `_shared/coach/styles.ts`, never hardcoded, and every
  call site passes `style: settings.planStyle` (lint). Week 1 always starts on
  the next Monday, so a rebuild goes through `carryProgress`, which re-stamps
  progress **by calendar date, never by session id** and keeps elapsed weeks
  real in `plan.weeks` (`isElapsedWeek` is the one definition; the past is
  read-only everywhere, coach tools included). The Run/Walk ratio is the
  runner's own ceiling in seconds (`runwalkRatio` is the one reader). A steep
  plan is built as asked, then flagged (`plan.horizon`), never capped. Recovery
  after the race is `opts.recovery`; `canHoldTraining` is the one date rule.
  Detail: `docs/training-plan.md`.
- **Plan state is derived, not stored.** `planPhase` (`src/utils/planPhase.ts`)
  is where the runner stands relative to the race, derived on every read; the
  goal is `settings.goalSec`, never `plan.goalSec`. `goal.kind` absent = race;
  open/block plans have no `raceDate` (every reader tolerates `""`); the only
  automatic plan writes run in `runPlanAutomation`, after `isStoreReconciled()`.
  Overdue sessions are derived (`overdueSessions` / `nextSession`, never in both,
  copy forgiving, never red). Detail: `docs/training-plan.md`, `docs/races.md`,
  `docs/reminders.md`.
- **Changing the plan has one door: `ChangePlanSheet`** (`openChangePlan`); a new
  surface opens it, never its own route into the editor. The runner's own edits
  go through `src/utils/planEdit.ts` and **warn, never block** (`editIssues`).
  A run and the session it settled are linked by `runId`, proposed by the one
  matcher `sessionMatch.ts`, applied through `linkSess`/`unlinkSess`, and a
  `runId` never outlives its `done` or its run. Detail: `docs/training-plan.md`.
- **A test that builds a plan must pin the clock and derive its dates**
  (`vi.setSystemTime`, which `src/repoConventions.test.ts` checks; `describe.each`
  over a Monday and a midweek anchor where shape matters; never a hardcoded date). Detail and pattern:
  `docs/training-plan.md` ("Testing a plan: pin the clock").
- **Distance has one definition**: `walkTrack` in `src/utils/geo.ts`, exposed as
  `distanceKm` and `flattenTrack`'s `cumKm` (gaps bridged by the straight line).
  Never sum `haversineM` legs anywhere else; ports (`runDigest.ts`) mirror it.
- **A run is one window of its recording.** Idle ends are cut once, by
  `finishRecording` (`src/utils/recording.ts`) at Stop, and every saved figure
  (time, distance, heart rate, climb, start) comes from its result; a stored
  route is read through `readRunTrace`. Never measure off the raw recording:
  `docs/live-tracking.md` ("One window").
- **Derived data has one definition each** (`docs/` file in brackets):
  best efforts are extracted once at save time and read through
  `effortsFor` / `rankRunEfforts`, never the raw field, and no surface claims
  more than the log supports (`best-efforts.md`); the run/walk breakdown is
  derived at display time against the run's own pace distribution, never
  stored (`run-analysis.md`); indoor cardio is `type:"OTHER"` with `km:0` and
  its own recorder, and `isCrossTraining` is the one running/not-running line
  (`indoor-sessions.md`); HR zones are `HR_ZONES` + `hrZoneBpm`, ported by
  `runDigest.ts` (`hr-zones.md`); race predictions project to the runner's own
  `raceTargets`, and the HR model is a shrunk fit, never least-squares
  (`race-predictions.md`).
- `raceDate`, `distanceKm`, `goalSec` start **empty** (`""`) — no seeded race
  defaults; guard before reading them.
- **Derived-state resets happen during render, not in effects** — see the
  `if (plan !== prevPlan)` pattern in `PlanView.tsx`. Related: no sync setState
  in effects (the `react-hooks` rule); reconcile in event handlers.
- **Premium gating:** entitlement is `profiles.premium_until` (+ `premium_since`
  for loyalty history), **service-role-writable only** — never put it in the
  `app_state` blob, which the user can write. `src/premium.ts` reads the caller's
  own row for UI only (`isPremiumActive`); **the gate is always server-side** in
  the feature's edge function. `App.tsx` owns the fetch and threads `isPremium`
  through the `shared` bag. A failed first read means free and a failed re-read keeps the last value, so
  premium checks must degrade safely. The tier unveils per account by feature
  flag (`hasFeature`), which only decides what the app shows and is never a
  security boundary: gate every premium affordance on `isPremium || premiumOpen`,
  never `isPremium` alone. Selling follows the no-nag contract (no unprompted
  paywall, no locked card in a free screen); new premium features land
  premium-first. Detail: `docs/monetization.md`.
- **The admin panel is its own site and bundle** (`src/admin/`, `npm run
  build:admin`, `admin.run.camboulive.solutions`); the app never imports it. Its
  one door is the `admin` edge function: a fixed list of actions behind
  `ADMIN_USER_ID` + a recent authenticator code the function checks itself
  (never Supabase MFA, which signs the phone out), every write audited first. It renders strangers' text, so text only and `safeHref` for links; it
  never shows a runner's data. Read `docs/admin-panel.md` before adding an action.
- **Telemetry:** everything goes through the seam `src/telemetry/index.ts`; only
  `src/telemetry/posthog.ts` imports the SDK. Consent is opt-in, per-device, and
  **two independent channels** (crash `getCrashConsent`, analytics `getConsent`),
  nothing pre-ticked; anything that collects automatically belongs to one (never
  a borrowed consent), and crash-only stays crash-only. Autocapture and session
  recording stay OFF. The one exception is a non-personal server counter (no
  ids, free text or location; enums only; read as aggregates via
  `admin_metrics()`). Read `docs/telemetry.md` before adding/swapping a
  provider, an event or a counter.
## Native platforms (Capacitor shells)
- **One bundle serves web + both shells**; `isNative`
  (`src/native.ts`) is the runtime split and is false in any browser — the web
  build must stay unchanged by native work. `platform`/`isAndroid`/`isIos`
  gate platform-exclusive integrations; a synced preference naming the other
  platform's integration must degrade to "off" locally, never render its UI.
- **Seams:** all GPS goes through `geoSource` (`src/geo/source.ts`) behind
  `useRunTracker`; all external HR through `getHrSource` (`src/hr/source.ts`);
  all run imports through the provider registry (`src/imports/`). Add sources
  by implementing the interface — never touch `navigator.geolocation` or a
  native bridge directly from UI code. Both recorders share what surrounds the
  HR seam (`src/hr/runHr.ts`, `HrNudgeSheet`, `liveHrStatusLine`,
  `RecorderChrome`): a rule copied into one screen drifts in the other. Finish
  is hold-to-confirm (`HoldCtrl`), and Discard never sits where Pause just was.
- **Android process rules** (each cost an incident; full text in
  `docs/live-tracking.md` "Native rules" and `docs/indoor-sessions.md`):
  a live BLE link is alive when the GATT callback says so, never when JS last
  heard from it; a plugin coroutine exception kills the process, so gate every
  native call on an availability check and patch `launch` without `catch`;
  screen-off work rides the accepted-GPS-fix render path, never a timer, and
  sample streams are journalled natively (with nothing holding the process no JS
  runs: compute natively, `Number`-tolerant reads); the per-fix native path
  runs on the main thread and must not block; a backgrounded WebView keeps
  executing, so establish which layer stalled (shell diagnostics) before
  diagnosing "frozen UI"; a foreground service holds the process, not the
  renderer (`setRendererPriorityPolicy`, `onRenderProcessGone`); a background
  app cannot start an activity (recovery never relaunches or `finish()`es);
  cache a re-posting notification's `PendingIntent` (`FLAG_UPDATE_CURRENT`);
  `navigator.wakeLock` doesn't exist in either WebView, so never pin the display
  on native (only `useKeepAwake`, the stretch player); OS permissions and
  pairings are per-install, so check the local marker before any bridge.
- **iOS 16.4 is the deployment floor** (Capacitor 9 needs 16; 16.4 is where
  JavaScriptCore gained regex lookbehind, so the bundle needs no guard for one).
  **`build.target` must never outrun `IPHONEOS_DEPLOYMENT_TARGET`** — WKWebView's
  engine is the OS version, so an iOS 16.4 shell runs a Safari 16.4 engine. The
  target is pinned in `vite.config.ts` and `src/iosCompat.test.ts` fails CI if
  the two drift. It lowers *syntax* only: no API is polyfilled, so one newer
  than the floor is a review question (`docs/live-tracking.md`, "The iOS 16.4
  compatibility floor").
- **Capacitor 9 toolchain:** the CLI needs Node 24; Android builds with AGP 9
  (built-in Kotlin: no module applies a Kotlin plugin) on Gradle 9, compileSdk
  37 with targetSdk held at 36; iOS compiles Capacitor from `node_modules`
  through the link `cap sync` creates, so sync before opening Xcode.
- **A screen before an OS permission prompt uses `PermissionPrimerButtons`**:
  one "Continue" on iOS (App Review 5.1.1(iv) rejects "Allow" and "Not now"
  there), the accept/decline pair Google Play's prominent disclosure needs on
  Android. `docs/release.md` ("What App Review checks beyond the binary").
- **A surface the OS draws is not verified until it is seen on a device**
  (widget, notification, share sheet, permission or pin dialog, launcher
  picker). Unit tests and renders only check our own assumptions about it, so:
  before building, write the platform's rules down with their source in the
  feature's `docs/` page (sizing, who draws what, what the user can choose);
  the PR's first line says whether a device saw it. A new screen gets a
  rendered screenshot in the PR.
- **Anything only a phone can show is checked on the beta build `/ship`
  delivers, never before the merge**: the maintainer installs the Android
  closed-testing update from the store (a sideloaded PR APK means a reinstall,
  a new login and every permission again) and has no iPhone, so iOS is tried
  by a TestFlight tester. `/ship` does not wait for a device; its report ends
  with what to look at, per platform (`.claude/skills/ship/`).
- **Never resolve a promise with a Capacitor plugin proxy** (`async` returning
  it, `.then(m => m.Plugin)`): the proxy answers `then`, so the promise calls
  `Plugin.then()`, which rejects as unimplemented and never settles. Box it
  (`{ plugin }`, as `getHealthConnect` does), and mock plugins in tests as a
  proxy, since a plain object hides it (lint; `docs/release.md`, Sign in with Apple).
- Detail, including the hard-won permission/signing/build gotchas:
  `docs/live-tracking.md` (GPS, shells, R8, patches),
  `docs/health-integrations.md` (HR, watch/file/cloud imports),
  `docs/background-location.md`, `docs/release.md` (stores, signing,
  versioning).

## AI coach agent
Propose-and-confirm plan **editor, never author** — `buildPlan` stays the
author. Model keys, validator, tools, rate limit, and audit log live server-side
in `supabase/functions/coach-agent`; the provider follows the `COACH_MODEL` name
(default `claude-sonnet-5-5`; Mistral routes through an adapter,
`docs/coach-agent.md`). Shared logic is TypeScript in
`supabase/functions/_shared/coach/*.ts`, imported by Deno, Vitest and Node
scripts (type stripping: erasable syntax only, imports keep the `.ts`
extension, never an import from `src/`).
`confirm` makes no model call and no server write — the client applies the
returned plan via `applyCoachPlan`. `runDigest.ts` ports
`src/utils/{geo,runSeries,runSplits,hr}.ts` — keep both ends in sync
(parity-tested by `src/utils/runDigest.test.ts`); digests stay coordinate-free.
**Read `docs/coach-agent.md` before touching prompts, tools, validator rules,
or the chat client.** Evals: offline in `npm test`; live-model in `evals/coach/`
(`npm run eval:live`, the "Coach live eval" workflow).
**Live evals are paid per scenario: run only what the change touches** — the
scenarios you edited, whose graders you edited, or that exercise the prompt
rule/tool you changed — at 1 trial (3 only to measure a flaky one). A full run
(`all`) only when the model changes or the maintainer asks; offline tests and
`COACH_EVAL_MOCK=1` are free for everything else. `evals/coach/README.md`
"What to run". The premium **weekly review** is a `propose` whose report the app
writes; the safety detectors read it, so reword it only with
`weeklyReview.test.ts` green.

## Data shapes
- **Run:** `{id, date, type, km, durationSec, hr, hrMax, elevation, effort,
  notes}` plus, for a premium runner's saved run, the coach's `debrief` text
  (`docs/coach-agent.md`); plus, for GPS-tracked runs, `{source:"gps", routeId}`; a run shared
  publicly live adds `liveStartedAt` (the cheers ledger key) and `cheers` (the
  last count read; the runner's own eyes only, `docs/cheers.md`); HR-only
  sidecar rides `hrRouteId`; transient post-run-HR markers are the
  per-platform fields `hrPending` / `hrPendingHk` (see
  `docs/health-integrations.md`). `id` is generated in `addRuns` if absent;
  runs are kept sorted newest-first. Measured best efforts ride `bestEfforts`
  (`{}` = measured, covers no standard distance; absent = never measured).
  **Below `HR_MIN_COVERAGE` a live-HR run carries no `hr`/`hrMax` at all**,
  because a dropped sensor's fragment mean is not the run's heart rate and it
  would feed the coach, the zones and race predictions; the raw samples still
  save, and coverage is recomputed from them wherever it's needed rather than
  stored on the run.
- **Route:** `run_routes` row `{id, user_id, points, stats, created_at}`;
  `points` is the simplified `[lat,lng,t,alt]` array (null = gap marker),
  `stats` is `{km, durationSec, elevation, avgPace}` plus the free-form
  sidecar (e.g. `hrSamples`, stored compacted: read it through
  `readRunTrace`, never raw). Manual pauses ride `stats.pauses`, and any
  trace analysis reads the trace through `readRunTrace`
  (`src/utils/runTrace.ts`) so it is on the run's moving clock
  (`docs/run-analysis.md`).
- **Plan:** `buildPlan(...)` → `{..., weeks:[{weekNumber, startDate, phase,
  sessions:[{id, date, type, desc, km, pace, done}]}]}`. Session types: EASY,
  TEMPO, INTERVALS, LONG, RACE, WALK, OTHER.

## Conventions
- **Comments are terse.** Default to no comment — well-named code should be
  self-explanatory. When one is genuinely needed (a non-obvious constraint,
  invariant, or workaround), one line max. Going longer to document a truly
  unclear trade-off should be rare, and points at `docs/` for anything
  architectural rather than restating it inline. **Keep the constraint, drop the
  story**: how a bug was found, what a user did, how many rounds it took belong
  in the commit message, not above the fix. If a comment needs a paragraph, the
  paragraph goes in `docs/` and the comment is the one line that links it.
  Lint caps a comment block at 4 lines.
- **French and Spanish copy:** French uses informal `tu` everywhere: the app,
  marketing and the public watch page, so a visitor meets one voice from the
  first page to the app (never `vous`). Spanish stays informal (`tú`, never
  `usted`) and region-neutral throughout.
  Reserve `course` / `carrera` for organized races, `sortie` / `entrenamiento`
  for logged runs. No em dashes (`—`) in either locale (`src/lintRules.test.ts`);
  `src/i18n/i18n.test.ts` enforces `tu`; the register and
  vocabulary rules are on you to keep.
- **Plain words, one name per thing.** Every screen is read by beginners: plain
  word first, the runner's term second (a style is "Mostly easy" with "Polarized
  80/20" in its description), sentence case (never ALL-CAPS types or phases),
  and one name for one thing on every screen ("How to run it" on Home and Plan).
  Runner words a runner needs (Tempo, Intervals) stay, explained by
  `common.typeHints` inside "How to run it". `src/i18n/i18n.test.ts` pins it.
- **Animations are CSS-only** (no library): `--animate-*` tokens in the one
  `@theme` block in `src/index.css`, transform/opacity-only and short; behavioural
  changes use `usePrefersReducedMotion` (`docs/design-system.md`).
- **Review asks are timed by `StorePrompts` (`reviewCardDue`) and routed by
  `reviewChannelFor`**: Android gets the developer's own Home card, iOS Apple's
  native sheet; never the native review API behind a button or a "do you like
  it?" question. `docs/release.md` ("Store prompts").
- **Never `window.confirm`/`alert`/`prompt`** (lint): they block the WebView's JS
  thread, and one raised as the app backgrounds never answers. Confirm in the DOM
  with `ModalOverlay` + `ConfirmButtons`.
- **Any new modal/sheet must call `useDismissable`** (`src/hooks/`) so Android
  back / web Escape close it via the LIFO registry
  (`src/utils/backDismiss.ts`) — and so the header's go-Home reset
  (`dismissAll`) can clear it. Register in the overlay's OWN component; pass
  the guarded close where one exists. `OnboardingWizard` deliberately does NOT
  register (unskippable gate).
- Reuse existing pieces: `SessionConfigurator`, `GoalConfigurator`, `StylePicker`,
  `INPUT_CLS`/`LABEL_CLS`, `TCLR`, `DAYS`, the `fmt` helpers, `sessionSteps`
  (extend its parsers, don't special-case the UI) and `RunRow`; surface an async
  run change through `goToRuns(ids, label)`. Map tiles go through
  `cachedTileLayer` (lint; `/watch/` pages use `uncachedTileLayer`).
  Detail: `docs/ui-flows.md`, `docs/live-tracking.md`.
- Show whole-minute durations with `fmt.mins`, never `minutes / 60`.
- **No personal email address in the repo** (`src/noPersonalEmail.test.ts`).
  Mail to the maintainer goes to the `MAINTAINER_EMAIL` secret (repo secret in
  workflows, function secret in edge functions); a contact address shown to
  users is `VITE_SUPPORT_EMAIL` (repo variable `SUPPORT_EMAIL`), filled into the
  static legal pages at build time by `scripts/support-email.mjs`.
- **Icon-only buttons need an `aria-label`** (lint; plus `aria-pressed` for
  toggles); buttons with adjacent visible text don't get double-labeled.
- **An on/off control shows its state in colour, not only in its icon or label**:
  on = the feature's accent on a tinted fill, off = grey with no fill
  (`docs/design-system.md`).
- Number inputs: keep an emptied field empty while editing and coalesce at use
  time (lint flags `parseFloat(v) || 0` in `onChange`). Settings fields
  auto-save (commit on blur/Enter), keeping local string state.
- **Text controls render at 16px on iOS** — one `@supports
  (-webkit-touch-callout: none)` block in `src/index.css`. Anything smaller makes
  the WebView zoom in on focus and Capacitor disables pinch-zoom, so the app
  stays stuck zoomed. Don't defeat it with a stronger font-size rule, and never
  "fix" it via `maximum-scale`/`user-scalable=no` in the viewport meta — that
  kills pinch zoom for web users.
- **iOS safe-area insets:** any surface pinned to a screen edge must pad with
  the `--safe-top` / `--safe-bottom` CSS vars (`src/index.css`; 0 on
  web/Android) via inline `calc()`. Verify on a notched device.
- **Design system** (`docs/design-system.md`): Tailwind utility classes inline,
  but colours from the semantic tokens in `@theme` (`bg-surface`, `text-fg-muted`,
  `bg-accent`; exact palette aliases) and buttons, cards, bottom sheets, notices
  and fields from `src/components/ui/`, whose `className` is layout only; every
  primitive and variant is on the gallery (`/?ds` in dev and PR previews). Lint rejects
  raw palette classes, arbitrary font sizes and colours. Check visual changes with `npm run
  ui:snapshots -- --compare <baseline>`; a pure swap must be 0 px.
- Dates are `YYYY-MM-DD` strings; use `ymd()` and `fmt.*`
  (`src/utils/format.ts`). Parse local dates as `new Date(s + "T00:00:00")`.
  A component reads today through `useToday()` (`src/hooks/useToday.ts`: current
  across midnight and app resumes), never `new Date()` in render, nor a helper
  that reads the clock for it.
- **UI flows** (`docs/ui-flows.md` holds the full rules):
  - Onboarding branches on `settings.intent` via `onboardingSteps`; the Health &
    safety step is the unskippable medical gate (Skip jumps to it, only the last
    step calls `onComplete`); the screening answer and "How did you find us?"
    are never persisted (the latter is counted anonymously).
  - One-time signposts are seeded `false` at onboarding and absent means never
    show: read `=== false`, never `!flag`, and mark seen only once it actually
    has been (`useSeenOnScreen` for an in-page hint).
  - One screen, one job: `LogView` is the manual form, never a chooser; a
    device-measured run goes to `RunReview`; a plan session offers exactly two
    verbs everywhere, **Start run** and **I did it**.
  - Home shows ONE attention `slot`; a new Home card joins its order, never
    stacks as another always-on card.
  - Duration is one masked digit field (`durToSec`/`formatDur`/`secToDur`,
    `DurationInput`); the run form is two tiers, a required-field message
    renders on its field, and effort 0 means "didn't say" (saves `null`).
  - Settings = configure, not analyse: sub-pages register their own
    `useDismissable`; a nudge to "set it up in Settings" names the sub-page
    (`openSettings("integrations" | "training")`); a synced "don't ask me" flag
    needs a visible way back on.
## Git / PR workflow
- **Open a PR automatically when a task is finished** — committed, pushed, and
  lint/typecheck/tests green locally. This standing maintainer instruction IS
  the explicit opt-in. Exceptions: trivial/no-op changes, a PR already open for
  the branch (push to it instead), or the maintainer said to hold off. Fill in
  `.github/pull_request_template.md` — keep its headings, drop the guidance
  comments and any section that doesn't apply.
- **Never merge a PR unless explicitly asked.** A typed `/ship`
  (`.claude/skills/ship/`) is that ask, review and release included; a green
  PR alone never is. Production promotion and the update prompt are a
  separate ask: `/promote` (`.claude/skills/promote/`).
- **After opening a PR, track its CI and auto-fix failures:** call
  `subscribe_pr_activity`, then end the turn. On CI failure, investigate and
  push in-scope fixes until green; use `AskUserQuestion` for ambiguous or
  architectural calls; surface (don't go silent on) out-of-scope or
  non-converging failures. Green CI is the terminal state — report it.
  **Don't schedule an hourly self check-in** — `subscribe_pr_activity`
  delivers CI/review/mergeability events as they happen, so a polling
  check-in on top of it just burns tokens.
- We squash-merge. A reused branch diverges after its squash-merge: before the
  next PR from the same branch, `git fetch origin main && git rebase
  origin/main` then `git push --force-with-lease`.
- PR APK builds are opt-in via the `apk` label on the PR (`android-pr.yml`);
  details + CI caching layout in `docs/release.md`.

## Deep-dive docs (`docs/`)
- `docs/marketing.md` — landing page, copy commitments, SEO, brand mark.
- `docs/training-plan.md` — buildPlan opts, methodology styles, fitness signal.
- `docs/release.md` — store releases, store listing text and screenshots, iOS signing, versioning/update gate, edge-function deploys, CI caching.
- `docs/auth.md` — auth callbacks, GoTrue errors, the login form, Apple/Google, email change, SES auth mail and template sync.
- `docs/captcha.md` — the captcha on email sign-in (built, off): how the app asks for it, the framed page, turning it on.
- `docs/live-tracking.md` — GPS pipeline, routes, native shells, native rules, permission gotchas, R8, npm patches.
- `docs/health-integrations.md` — HR sources, watch/file/cloud imports, dedupe rules, Health Connect/HealthKit.
- `docs/indoor-sessions.md` — indoor/static cardio (bike, elliptical): the cross-training run shape, the GPS-free recorder, live HR zones.
- `docs/background-location.md` — Android background-location policy.
- `docs/cheers.md` — cheers from the public watch page: ledger counter, `live-cheer`, finish-screen line, share card pill.
- `docs/live-sharing.md` — live run sharing: transport, cadence, staleness, cleanup, the standing `/watch/:token` link, following several runners.
- `docs/watch-cta.md` — the public watch page's finish recap and web CTA (built); race context (design only, not built).
- `docs/guided-workouts.md` — the recorder's "Today's run" + audio guidance: workout spec, compiler+engine, cue seams, native step engines.
- `docs/reminders.md` — retention loop: overdue sessions, scheduled session reminders.
- `docs/motivation.md` — notification kinds (training, plan check-ins, stretching), reminders that adapt when sessions go untouched, runs left, the runner's own reason (Parts 1 to 4 built; the projection and "Later" are design only).
- `docs/social.md` — social features: what is decided, what is rejected and why (rankings, leaderboards).
- `docs/link-source.md` — which link brought a new runner: anonymous monthly count, Play install referrer, web stash.
- `docs/share-card.md` — post-run share card: Canvas 2D rendering, pre-selection, route masking, web/native sharing, analytics.
- `docs/home-widget.md` — home-screen and lock-screen widget (Android and iPhone built): the look, what each state says, the come-back lines, the invitation, tap counts, the payload contract and native refresh, follow-ups.
- `docs/share-moments.md` — sharing beyond one run: badge and stats cards, the year-in-review story, the builder shell they share.
- `docs/share-link.md` — the address on every card and the public `/c/<token>` page: storage, `c`, `share-card-publish`, threat model.
- `docs/races.md` — race catalogue (server-side search, filters, race page and goals), contributions, badges.
- `docs/race-field.md` — the race field: who else is running your race, the 3-runner floor, the security model.
- `docs/race-group.md` — running a race together: private groups by invite link, the invite page, Home's return card, the security model.
- `docs/race-crawler.md` — the scheduled catalogue crawler: sources, curated policy, matching.
- `docs/best-efforts.md` — best-effort extraction, PB ranking, post-run reward.
- `docs/run-celebration.md` — the finish-screen celebration: headline pools, own-log facts, the rare draw.
- `docs/run-analysis.md` — the moving clock (paused time out of splits and pace) and the running-only (run/walk) breakdown.
- `docs/hr-zones.md` — the zone method, its inputs, what the bands do and don't claim.
- `docs/race-predictions.md` — the two race projections, the HR model's prior, gating.
- `docs/coach-agent.md` — coach architecture, validator, evals, resiliency.
- `docs/telemetry.md` — analytics/crash-reporting seam and consent.
- `docs/email.md` — news email vs account mail, consent, per-account unsubscribe link and one-click headers.
- `docs/feedback.md` — the feedback button.
- `docs/design-system.md` — colour/type/radius tokens, the `ui/` primitives, the snapshot harness.
- `docs/ui-flows.md` — onboarding, one-time signposts, run entry (Log/Review), Home's attention slot, duration field, run form, Settings hub.
- `docs/stretching.md` — stretching (free): research and what copy may claim, routines, poses-as-data, Home suggestion rules, the player.
- `docs/capacity.md` — recorded rate limits (Supabase Auth, SES, edge-function budgets) and what caps throughput.
- `docs/backups.md` — daily DB backup to S3, retention, the one-account restore workflow, restore by hand.
- `docs/monitoring.md` — the daily Supabase log scan and Claude's daily triage of logs, app crashes, beta feedback and race contributions: thresholds, setup, tuning.
- `docs/store-redirect.md` — the flyer QR code's `/get` redirect: per-device store routing and anonymous scan counts.
- `docs/admin-panel.md` — the maintainer admin panel: pages, stats periods, the `admin` function's gate and security model, going live.
- `docs/product-metrics.md` — maintainer metrics: `admin_metrics()`, the `admin-metrics` function's two doors, the weekly digest.
- `docs/route-finder.md` — loop route suggestions (ORS proxy, scoring, guide layer).
- `docs/integrations-polar.md` — Polar cloud import.
- `docs/integrations-suunto.md` — Suunto cloud import.
- `docs/integrations-coros.md` — COROS cloud import (scaffold: dormant until COROS documents its API).
- `docs/integrations-garmin.md` — Garmin Connect import: push-only webhook, tiers, attribution rules, activation steps.
- `docs/monetization.md` — monetization direction, the premium seam, payments path.
- `docs/engineering-backlog.md` — open engineering items with evidence and measured baselines (bundle, CI, DB, tests, dependency blockers); prune when done.
- `infra/README.md` — Terraform-managed AWS resources, remote state, OIDC trust.
