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
  `.tsx` in jsdom (booting jsdom was most of the suite's wall time); a `.ts`
  suite that needs `window`/`localStorage` opts in with a first-line
  `// @vitest-environment jsdom` docblock.
  Invariants over generated inputs live in `*.property.test.ts` (fast-check);
  bias generators toward the edge you are guarding, since uniform random input
  rarely reaches a corner, and check a new property catches a planted bug.
- `npm run lint` — ESLint (flat config). Keep it clean. ESLint and `tsc` cache
  under `node_modules/.cache`, so repeat runs are fast. A PostToolUse hook lints
  each file an agent edits.
- `npm run typecheck` — app TS check; `npm run typecheck:supabase` — Deno check
  for edge functions; `npm run typecheck:all` — both (CI runs this).
- `npm run build` — production build (runs `typecheck` first) → `dist` for
  S3/CloudFront.
- `npm run infra:validate` — `terraform fmt -check` + `validate` on `infra/`
  (no AWS credentials needed); run it before pushing an `infra/` change.

## Lint rules
Many conventions here are enforced by project rules (`eslint-rules/`, plus the
`seams/*` aliases in `eslint.config.js`), and each error message says why. An
exception is a colocated `// eslint-disable-next-line <rule> -- <reason>`, never
a config allowlist, and never a bulk `--suppress-*` baseline. A whole surface
with its own design language may be scoped out of a style rule in config
(`src/marketing/` from `no-arbitrary-design-values`); that is scope, not an
exception. Turn a new
mechanical rule into lint rather than prose; cross-file and non-JS checks stay as
tests (`src/migrationConventions.test.ts` pins the function rules below).

## TypeScript
- App source and tests live in `src/**/*.{ts,tsx}` (lint rejects `.js`/`.jsx`
  there). Use `.tsx` only for files containing JSX.
- **Stay on TypeScript 6.x**: `typescript-eslint` doesn't support the TS 7
  native compiler yet. Don't bump `typescript` past 6.x in a routine dependency
  update until it declares TS 7 support.
- Edge-function entrypoints are Deno TypeScript (`deno check` via
  `npm run typecheck:supabase`); keep Deno-specific code out of the browser
  ESLint config.

## Architecture
- **Entry gate (`src/App.tsx`):** one branch on the auth session. Signed-out
  web gets the lazy marketing chunk (`src/marketing/MarketingGate.tsx`) wrapped
  in `ChunkLoadBoundary` (fallback: the static `LoginScreen`; swallows only
  chunk-load errors) — keep any future top-level `lazy()` gate behind this same
  pattern. Web-only-and-heavy code goes behind the build-time
  `import.meta.env.VITE_NATIVE_BUILD` flag (constant-folded out of native
  builds), not a bare `isNative` runtime check, which still ships the code in
  the APK. Marketing copy commitments, SEO, and the brand mark:
  `docs/marketing.md`.
- **One route, no router.** `main.tsx` branches on `/watch/:token` (the public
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
- **Layout:** views in `src/views/`, modals/full-screen flows in `src/modals/`,
  reusable widgets in `src/components/`, pure helpers in `src/utils/`.
- **Persistence:** `db.get/set(STORAGE_KEYS.*)` (`src/db.ts`,
  `src/constants.ts`). Every state change is mirrored to `db` in the same
  handler that calls `setState`. Writes debounce ~600ms into a single upsert
  and flush on page hide/unload, one at a time (overlapping upserts on a slow
  link can land out of order). Every flush attempt first snapshots the cache
  to localStorage (`UNSYNCED_STATE_KEY`); a failed upsert retries (online
  event, foreground, and a timer backing off 30s → 5min) and a snapshot newer
  than the server row is restored on the next boot — an offline save must survive the process being killed. Each
  successful load/flush also mirrors the confirmed blob to `OFFLINE_STATE_KEY`
  for the offline boot below (cleared on sign-out — it's account data).
- **A failed load must never become a write.** The upsert replaces the whole
  `data` blob, so an unpopulated cache would erase the row. On a failed read `initStore`
  boots from the `OFFLINE_STATE_KEY` mirror when it has one for that user
  (≤7 days old) — a real copy of the row, so the invariant holds — returning
  `"offline"`; a read still pending after `BOOT_READ_BUDGET_MS` boots the same
  way (`"slow"`) and reconciles when it lands, so a weak network never holds
  the splash. The first server contact then *reconciles before any upsert*
  (foreign newer write wins over untouched/older local state, same
  last-write-wins rule as the snapshot restore; `subscribeStoreRefresh`
  remounts the app when the server row is adopted). With no usable mirror it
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
  this config can never destroy them. Detail: `infra/README.md`.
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
  `race_group_join`, `share_card_count`, `signup_source_count`, `signup_link_count`: the accepted lint-0029 findings, listed in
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
- **Auth callbacks:** every native deep link is classified by the pure
  `classifyAuthUrl` (`src/utils/authCallback.ts`) before App acts on it — Polar
  return first (its `?code=` is not a Supabase code), then provider error, then
  password recovery, then email-change OTP (`?token_hash=&type=`, which needs
  `verifyOtp`, not the PKCE exchange), then `?code=`, then GoTrue's bare
  `?message=` notice. Params are read from the query *and* the fragment.
  **Recovery outranks `?code=`**: exchanged as an ordinary sign-in it drops the
  user into the app with no way to set the password they came to replace, so
  `App.tsx` renders `ResetPasswordScreen` over everything — before the store,
  which it doesn't need and must not wait on — until a new password is saved. A recovery link must be redeemed into *its own* session (token_hash, code, or
  the implicit fragment's tokens via `setSession`) or fail — never fall through
  to whatever session the device already holds, which is another account's. Add new callback shapes there, with a
  test, not as another branch in `App.tsx`. **Every branch must end in visible
  feedback**: a signed-in user never sees `LoginScreen`, so an auth failure
  reported there is invisible — emit `AUTH_NOTICE_EVENT` (toasted by
  `RunningCoach`) instead. `profiles` has no email column — the account email
  lives only in `auth.users`; read it from the auth session (`user.email`),
  and admin SQL joins `auth.users` for address lookups.
- **Never print a GoTrue error verbatim.** `authErrorMessage`
  (`src/utils/authErrors.ts`) is the one map from a Supabase auth error to a
  copy key AND a tone: a mailer cooldown is `info` amber ("we already sent it,
  ask again in 52s"), never error red, which reads as "it failed" and sends the
  user back to the button. Unmapped errors keep the server's own message — don't
  trade a specific one for something vaguer. A successful send must also leave
  nothing to press again (`LoginScreen` swaps the form for "check your inbox"),
  or the user presses it into a run of 429s.
- **The login screen has one form, and it never asks the user to classify
  themselves.** No sign-in/sign-up tabs: `Continue` tries to sign in, and the
  one error that can't be told apart from the outside (`invalid_credentials`
  answers identically for "no account" and "wrong password" — anything that told
  them apart would be an account-enumeration oracle) opens a fork offering both
  ways out with the typed credentials carried over. `intent` picks the copy and
  which call goes first; it is not a mode the user sets. A `signUp` 200 is not
  proof a mail went out: an existing address gets a decoy user with
  `identities: []` and no email, which routes to the "already has an account"
  fork, never "check your inbox". Reset copy never claims
  an email was sent, for the same enumeration reason.
- **Google and Apple sit side by side above the form**, on every platform, and
  Apple is not optional: it is what satisfies App Store guideline 4.8. iOS gets
  the native sheet (`src/auth/appleSignIn.ts`), everything else the browser
  flow. An Apple grant is stored so account deletion can revoke it
  (`apple-auth`, 5.1.1(v)); setup and the nonce rule: `docs/release.md`.
- **Email change is one link + one notification, decided by server truth.**
  `double_confirm_changes` is **off**, so the confirmation goes to the new
  address only and the `email_changed` notification tells the old one — keep
  that notification on, it's the only guard against a silent takeover. The
  redirect can't tell you where the change stands (the link opens in the new
  inbox, usually another device, where its `?code=` is unexchangeable even
  though the change landed), so always `refreshSession` and let `user.new_email`
  decide what to say — `settleEmailChange` in `App.tsx`. Auth email templates
  are project config, not migrations: `supabase/templates/*.html` is the source
  of truth, synced to the hosted project by hand (`docs/release.md`). Auth mail
  leaves through **our own SES identity** (`mail.camboulive.solutions`, its DNS
  records included, in `infra/ses_sending.tf`), never Supabase's built-in SMTP — that one is capped
  at 2 emails/hour *project-wide* and its 429 is what the mailer-cooldown copy
  above exists for. News mail leaves from its own identity
  (`news.camboulive.solutions`, `infra/ses_news.tf`) and never goes through
  GoTrue, whose mailer is transactional-only (`docs/email.md`).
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
- **Plan building:** `buildPlan(raceDate, goalSec, planSessions, distanceKm,
  raceElevation, opts)` (`src/utils/plan.ts`) is the one plan author. Style
  pace multipliers live in `supabase/functions/_shared/coach/styles.mjs`
  (app re-export `src/utils/planStyles.ts`) — never hardcode the ratios.
  Every buildPlan call site passes `style: settings.planStyle` (lint). New styles must stay validator-clean by construction
  (`coachValidation.test.ts` matrix). Rebuilds that replace an existing plan go
  through `carryProgress` so done/skipped aren't wiped. **buildPlan always
  starts week 1 on the next Monday** (a plan replacing nothing adds a part-week
  before it via `opts.startNow`, marked `leadIn`, which rebuilds never pass:
  `docs/training-plan.md`, "Starting this week"), so a rebuild holds no elapsed date:
  `carryProgress` prepends the old weeks the new plan can't reach (capped at 8,
  ids prefixed `past-`, renumbered across the join) and re-stamps the rest **by
  calendar date, never by session id** — ids name a grid slot, not a day.
  A week that has elapsed is therefore a real thing in `plan.weeks`;
  `isElapsedWeek` (`_shared/coach/weeks.mjs`, wrapped for
  Date-taking callers by `src/utils/plan.ts`) is the one definition, and the past is read-only
  everywhere downstream: the coach's tools refuse it, its load rules never
  report against it, and only the trailing 2 weeks of it reach the model.
  The Run/Walk style's ratio is the runner's own ceiling, not a constant:
  `settings.runWalkRunSec`/`runWalkWalkSec` → `opts.runWalk`, ramped by
  `runwalkRunSec` (`src/utils/runwalk.ts`) and never exceeded — a 3 min interval
  handed to someone who caps at 1min30 is the plan being wrong, not the runner.
  **Ratios are seconds** (`sd.runSec`/`walkSec`; `runMin`/`walkMin` stay written
  for whole minutes and still read) and `runwalkRatio`
  (`src/utils/sessionSteps.ts`) is the one reader, shared by the prose and the
  guided schedule; sentence figures come from `fmt.interval`.
  **A steep plan is built as asked, then flagged**: the long run peaks within
  3 hours at the runner's pace (`LONG_RUN_MAX_SEC`), 3+ logged runs outrank the
  self-reported level, and a race plan whose build-up still breaks the ramp
  rule carries `plan.horizon` (`src/utils/horizon.ts`): a heads-up with
  worked-out fixes, never a cap.
  Detail (opts, long-run scaling, fitness level, suggested days, rebuild
  semantics, the ratio): `docs/training-plan.md`.
- **Recovery after the race is written by `opts.recovery` (`plan.recovery`);
  `canHoldTraining` (`_shared/coach/recovery.mjs`) is the one date rule for the
  validator, `planEdit` and the coach tools.** Plans built before it have none
  and get no derived recovery. Detail: `docs/training-plan.md`.
- **`goal.kind` absent = race; open/block plans have no `raceDate` (every reader
  tolerates `""`); the only automatic plan writes run in `runPlanAutomation`,
  after `isStoreReconciled()`.** A plan with no race is built by the same
  `buildPlan` (`opts.goal`), in 4-week blocks each ending in a checkpoint run;
  "What's next?" (`WhatsNextSheet`) is how a race plan becomes one. Detail:
  `docs/training-plan.md` ("Open plans and blocks"), `docs/races.md`.
- **Where the runner stands relative to the race is `planPhase`**
  (`src/utils/planPhase.ts`: active, raceWeek, debrief, choosing, recovery, and
  open for a plan with no race), derived from
  the plan on every read and never stored; its core is
  `_shared/coach/phase.mjs`, so the coach's `RACE STATUS:` line reads the same
  phase the app shows. The goal is `settings.goalSec`, never
  `plan.goalSec` (buildPlan substitutes 7200 for an empty one). Detail:
  `docs/training-plan.md` ("Where the runner stands"), `docs/races.md`.
- **Changing the plan has one door: `ChangePlanSheet`** asks what to change
  (race/goal, days, style, one session, the coach) and each answer opens one
  part. A new surface that changes the plan opens it (`openChangePlan`), never
  its own route into the editor; detail: `docs/training-plan.md` ("Changing the
  plan: one door").
- **The runner's own plan edits warn, never block.** Move/swap, retype,
  resize, add and delete go through `src/utils/planEdit.ts` (free for
  everyone); `editIssues` runs the shared validator and the sheet shows what an
  edit breaks as a heads-up. Only structural soundness is enforced. Detail:
  `docs/training-plan.md` ("Manual edits").
- **A test that builds a plan must pin the clock and derive its dates.**
  `buildPlan` reads the real clock to anchor week 1 on the next Monday, so an
  unpinned fixture changes shape with the weekday CI happens to run on, and a
  date written as a literal drifts out of the plan as real weeks pass (red one
  day in seven, then every day). So: pin with `vi.setSystemTime`, and prefer
  `describe.each` over BOTH alignments (a Monday anchor, where the race falls in
  an extra n+1-th week, and a midweek one) wherever plan *shape* matters —
  `ANCHORS` in `coachValidation.test.ts` and `sessionDesc.test.ts` is the
  pattern. Derive every date from the anchor or read it off the generated plan;
  never hardcode one. Validate as of the same pinned day the plan was built on.
  A property test (`*.property.test.ts`, fast-check) generates the anchor
  instead and pins it inside the property, so a failure shrinks to one date.
- **Distance has one definition**: `walkTrack` in `src/utils/geo.ts`, exposed as
  `distanceKm` and `flattenTrack`'s `cumKm` (gaps bridged by the straight line).
  Never sum `haversineM` legs anywhere else; ports (`runDigest.mjs`) mirror it.
- **Best efforts** (fastest 1K/5K/10K/half/marathon in a run) are extracted
  **once at save time** from the trace and stored on the run as `bestEfforts`,
  so every PB comparison is an in-memory scan of `runs` — never refetch traces
  to rank a run. Read them through `effortsFor` / `rankRunEfforts`
  (`src/utils/bestEfforts.ts`), never off the raw field — that's where the
  whole-run estimate fills the distances a trace missed, and where walks and
  `OTHER` entries are kept out of the pool. No surface may claim more than the
  log supports (`isFirstEffort` vs `isPersonalBest`, and `EffortRank.estimated`
  per distance). Detail: `docs/best-efforts.md`.
- **Which seconds of a run were walked is nowhere on the run** — the trace is the
  only record — so the running-only breakdown is derived at display time by
  `runWalkBreakdown` (`src/utils/runSegments.ts`), never stored, and split against
  the run's OWN pace distribution (no absolute walking threshold exists: a
  beginner runs at 9:00/km and a fit runner walks at 8:00/km). It returns null
  unless the run really reads as two modes, and the card says "estimate".
  Detail: `docs/run-analysis.md`.
- **A run and the session it settled are linked by `runId`, never guessed
  silently.** `src/utils/sessionMatch.ts` is the one matcher (±3 days, the
  `isCrossTraining` line, one run settles one session) and it only *proposes* —
  the save screen offers its match with a decline, "I did it" → "Pick a run I
  already saved" (Home and Plan) and an overdue row's link open `ReconcileSheet`; both apply through `linkSess`, which writes
  `done` + `runId` (and may re-date the session to the day it happened, only
  inside its own week). **A `runId` never outlives its `done` or its run** —
  unticking/skipping clears it, `deleteRun` calls `releaseRun`, `carryProgress`
  drops it with the `done` it drops — or the run is claimed by a session that
  reads as untouched and is offered to nothing. Undoing a link is `unlinkSess`,
  not the same call again. Detail: `docs/training-plan.md`.
- **Overdue plan sessions are derived, never stored** — `overdueSessions` /
  `nextSession` (`src/utils/overdue.ts`) are the one definition, and a session
  must never appear in both. Copy stays forgiving ("still open", amber, never
  red): the anti-streak stance in `badges.ts` applies to every surface that
  mentions a missed session. Session reminders schedule through the pure
  `reminderSchedule` (`src/utils/sessionReminders.ts`) and one effect in
  `RunningCoach.tsx` — never per plan-mutation site, and never with exact
  alarms. Detail: `docs/reminders.md`.
- **Indoor/static cardio is a cross-training run, not a new type**: `type:"OTHER"`
  (already the plan's cross-training type and already out of the best-effort
  pool) + `activity` + **`km:0`, with no field to type one into** — a bike's
  distance is not a running distance, so letting it in would distort volume,
  pace, PBs and the predictor. `isCrossTraining` (`src/types.ts`) is the one
  running/not-running line for aggregates; anything showing distance or pace must
  degrade when `km` is 0. The recorder is its own screen over
  `useRunTracker({indoor:true})` (no geo watch, own recovery key) — never a
  branch inside `LiveRunTracker`. Detail: `docs/indoor-sessions.md`.
- **Heart-rate zones have one definition**: `HR_ZONES` + `hrZoneBpm`
  (`src/utils/hr.ts`, Karvonen % of heart-rate reserve), ported by
  `runDigest.mjs` and explained in-app by `HrZonesInfoBody` — change the bands
  and you change all three. `docs/hr-zones.md`.
- **Race predictions project to the runner's own upcoming races**, not a fixed
  distance ladder — `raceTargets` (`src/utils/raceTargets.ts`) is the one source
  of targets, and `elevationKnown` keeps "flat" and "we don't know" apart,
  because a trail race projected as flat reads absurdly optimistic.
- **The HR race prediction is a shrunk fit, not a least-squares one** — a real
  log is all easy runs in a 15-20 bpm window, so OLS there is noise and the model
  hides itself however many runs are logged. `predictions.ts` blends the fitted
  pace/HR slope with a physiological prior and trims slow-side outliers one-way
  (a run is never accidentally fast); a hidden model must name which gate it
  fails (`hrModelBlocker`), never "needs more data". Never tune the thresholds
  against a synthetic straight line — it skips the shrinkage.
  `docs/race-predictions.md`.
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
  premium checks must degrade safely. **The tier unveils per account, by feature flag** (`profiles.features` /
  `app_config.enabled_features`, fail closed, `hasFeature` in `src/features.ts`)
  **only decides what the app shows**, never a security boundary, and no edge
  function reads it: gate every premium affordance the runner reaches for on
  `isPremium || premiumOpen` (threaded from `App.tsx`), never on `isPremium` alone.
  The free-tier switches (`COACH_WEEKLY_ALLOWANCE`, `ROUTE_FREE_TASTE`) are global:
  off during the cohort phase, on with the global flag. **Selling follows the no-nag
  contract**: no unprompted paywall, and no locked card in a free screen, so a
  surface the app raises itself (the weekly review's Home card) is `isPremium`
  only. New premium features land premium-first — never claw back something
  already free. See `docs/monetization.md`.
- **Telemetry:** everything goes through the vendor-agnostic seam
  `src/telemetry/index.ts`; only `src/telemetry/posthog.ts` imports the SDK
  (dynamic import, no-op until `VITE_POSTHOG_KEY`). Consent is opt-in,
  per-device (`localStorage`, not the synced blob), and **two independent
  channels** — crash reports (`getCrashConsent`) and product analytics
  (`getConsent`), each with its own switch, nothing pre-ticked. Anything that
  collects automatically belongs to one of them (never a borrowed consent), and
  a crash-only consent must stay crash-only. Autocapture and session recording
  stay OFF. The one exception is a **non-personal server counter** (no
  user/device/run/session id, no free text or location, enums only, read only
  as aggregates via `admin_metrics()`): it counts everyone without consent, and
  its definition and list live in `docs/telemetry.md`. Read `docs/telemetry.md`
  before adding/swapping a provider, an event or a counter.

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
  native bridge directly from UI code. **Both recorders sit either side of the
  same HR seam and must keep sharing what surrounds it** — `src/hr/runHr.ts`
  (`recorderHrSetup` for device readiness + which setup prompt, `resolveRunHr`
  for save-time resolution), `HrNudgeSheet`, `liveHrStatusLine`, and
  `RecorderChrome` for the controls they render identically: a rule copied into
  one screen is a rule that drifts in the other. **Finish is hold-to-confirm**
  (`HoldCtrl`) because one tap tears the recording down with no way back into
  the run, and **Discard never sits in the slot Pause just occupied** — the live
  and stopped rows share one geometry, so a thumb reaching for Pause after a
  slipped Finish would land on the one control that loses the run.
- **A live BLE link is alive when the GATT CALLBACK says so, not when this JS
  last heard from it.** The callback runs in the app process and keeps firing
  while delivery to the WebView stalls (a backgrounded run held up by the
  location service), so it is the one truth source for data (the HR journal),
  liveness (`getHrLastBeat`, read by `ble.ts`'s stall watchdog) and display (the
  per-beat relay both foreground services render). Never let a JS-side silence
  tear a link down on its own: the reconnect loses the beats the healthy link
  was still delivering and lands in Android's scan throttle.
- **An exception escaping a plugin's coroutine KILLS THE PROCESS** — the app just
  closes, with no overlay and no rejected promise for a JS `catch` to see. Gate
  every native call on its own availability check (`healthConnectSource`), and
  patch a plugin that `launch`es without a `catch` (`patches/`); a local plugin
  catches inside each coroutine (`WatchImportPlugin`).
- **Anything that must keep working with the screen off rides the accepted-GPS-fix
  render path, never a timer** — background JS timers are throttled to a crawl,
  which is exactly when a run is being recorded. The lock-screen notification
  (`useRunTracker`) and live-sharing uploads (`docs/live-sharing.md`) both do
  this; a stationary runner emits no fixes, so the *consumer* owns staleness.
- **Synced preferences vs per-device grants:** OS permissions and device
  pairings are per-install. A synced setting (`hrMethod`, `watchImport`) is a
  *preference*; check the local per-device marker before touching any native
  bridge.
- **A backgrounded WebView keeps EXECUTING while a foreground service holds the
  process** (measured on a real run, `docs/live-tracking.md`): JS runs unbroken
  with the screen off — fixes accepted every ~2s — and taps land on the live
  state behind a stale picture. **Never diagnose "frozen UI" as "dead app"**;
  the two are indistinguishable by eye, so check the diagnostics, never the
  screen. And **never diagnose it from the screen's own layer either**: Android
  System WebView is a Play-updated system app that can regress underneath a build
  that hasn't changed. Establish WHICH layer stalled before attempting a fix.
- **Backgrounded Android may run no JS** when nothing holds the process (a
  strapless indoor session). Once the app leaves the foreground the
  WebView's task queues are frozen — a native bridge callback does not wake it,
  so anything that must keep changing with the screen off (the live-run
  notification's distance/pace) has to be computed natively, with JS pushing a
  seed. Numbers read on the Java side need a `Number`-tolerant reader:
  `PluginCall.getDouble` returns its default for a `Long`, which every epoch-ms
  value becomes. Detail: `docs/live-tracking.md`. **A sample stream is data, not
  presentation, so it gets journalled instead**: GPS fixes (patched
  background-geolocation) and BLE heart-rate notifications (patched
  `bluetooth-le`) are appended to a file by the native callback and folded back
  in at save/recovery — never left to whatever JS happened to be awake for.
- **The per-fix native path runs on the MAIN thread** (`LocalBroadcastManager`
  delivers on the main looper), so nothing on it may block — no disk, no network,
  no lock held across either. A stalled UI thread looks exactly like a dead
  WebView (content is composited on it, so the last frame stays up while input
  dispatch stops), so a blocking write reads as the renderer being reclaimed.
  Detail: `docs/live-tracking.md`.
- **Shell diagnostics** (`ShellDiagLog.kt` → `src/diag/shellLog.ts`) record what
  died — renderer, process, or nothing — because the JS logs stop identically in
  all three. Always on natively; filed to `shell_diagnostics` only from the
  developer log's Send button, never automatically.
- **A notification that re-posts must not rebuild its `PendingIntent`.** Cache
  it and use `FLAG_UPDATE_CURRENT`: `FLAG_CANCEL_CURRENT` invalidates the record
  every holder points at, SystemUI included, so a re-posting notification
  cancels its own tap target — and any other notification sharing the key
  (package, request code, `Intent.filterEquals`).
- **A background app cannot start an activity** (Android 10+; a foreground service
  is not an exemption), and tearing the activity down stops the plugins' services
  with it — including the one recording the run. So a background recovery path
  must never relaunch or `finish()`: destroy what the platform forces you to,
  leave the process alone (it is what is still recording), and defer the rebuild
  to the next foreground. Detail: `docs/indoor-sessions.md`.
- **`navigator.wakeLock` does not exist in either WebView** (browser-only), so it
  holds the screen on the web and nowhere else. Don't "fix" that by pinning the
  display on native — a run is recorded screen-off in a pocket and the battery is
  the constraint. Native recording must survive backgrounding instead. The one
  screen-on surface is one read *while in use* (the stretch player), through
  `useKeepAwake` (keep-awake plugin on native); never a recorder.
- **A foreground service holds the app process, NOT the WebView renderer.** The
  renderer is a separate sandboxed process, and its default priority policy is
  *waived* as soon as the WebView stops being visible — so a backgrounded
  recording screen is the low-memory killer's first pick however many foreground
  services are running. `MainActivity` pins it with
  `setRendererPriorityPolicy(RENDERER_PRIORITY_IMPORTANT, false)`; keep both
  halves when adding anything that must survive backgrounding, and keep
  `onRenderProcessGone` as the net, since the policy raises the renderer's
  standing rather than making it unkillable. Detail: `docs/indoor-sessions.md`.
- **iOS 15.4 is the deployment floor, and a regex lookbehind (`(?<=`/`(?<!`)
  anywhere in the bundle breaks it** — JavaScriptCore before 16.4 fails to
  *parse* the module, so the whole chunk dies (a lazily-imported one as an
  unhandled rejection). It reaches us through dependencies, not our own code, so
  `scripts/check-bundle-regex.mjs` scans the build output and fails
  `npm run build`; fix a dependency with `patch-package` (our own regex
  literals are linted). Lookahead, named groups and `\p{…}` are fine.
- **`build.target` must never outrun `IPHONEOS_DEPLOYMENT_TARGET`** — WKWebView's
  engine is the OS version, so an iOS 15 shell runs a Safari 15 engine. Vite's
  default is `baseline-widely-available` (= ios16.4), so the target is pinned in
  `vite.config.ts` and `src/iosCompat.test.ts` fails CI if the two drift. It
  lowers *syntax* only — no regex feature is ever lowered, and no API polyfilled.
- **A screen before an OS permission prompt uses `PermissionPrimerButtons`**:
  one "Continue" on iOS (App Review 5.1.1(iv) rejects "Allow" and "Not now"
  there), the accept/decline pair Google Play's prominent disclosure needs on
  Android. `docs/release.md` ("What App Review checks beyond the binary").
- **Never resolve a promise with a Capacitor plugin proxy** (`async` returning
  it, `.then(m => m.Plugin)`): the proxy answers `then`, so the promise calls
  `Plugin.then()`, which rejects as unimplemented and never settles. Box it
  (`{ plugin }`, as `getHealthConnect` does), and mock plugins in tests as a
  proxy, since a plain object hides it (`docs/release.md`, Sign in with Apple).
- Detail, including the hard-won permission/signing/build gotchas:
  `docs/live-tracking.md` (GPS, shells, R8, patches),
  `docs/health-integrations.md` (HR, watch/file/cloud imports),
  `docs/background-location.md`, `docs/release.md` (stores, signing,
  versioning).

## AI coach agent
Propose-and-confirm plan **editor, never author** — `buildPlan` stays the
author. Model keys, validator, tools, rate limit, and audit log live server-side
in `supabase/functions/coach-agent`. The provider follows the `COACH_MODEL` name
(default `claude-sonnet-5-5` via the Anthropic SDK; Mistral models route through
the `_shared/coach/mistral.mjs` adapter — engine and tools stay
provider-agnostic); shared logic is plain ESM in
`supabase/functions/_shared/coach/*.mjs`, imported by both Deno and Vitest.
`confirm` makes no model call and no server write — the client applies the
returned plan via `applyCoachPlan`. `_shared/coach/runDigest.mjs` (the read-only
`get_run_detail` tool) ports `src/utils/{geo,runSeries,runSplits,hr}.ts` — keep
both ends in sync (parity-tested by `src/utils/runDigest.test.ts`); digests stay
coordinate-free. **Read `docs/coach-agent.md` before touching prompts, tools,
validator rules, or the chat client.** Evals: offline in `npm test`; live-model
in `evals/coach/` (`npm run eval:live`, the "Coach live eval" workflow).
**Live evals are paid per scenario: run only what the change touches** — the
scenarios you edited, whose graders you edited, or that exercise the prompt
rule/tool you changed — at 1 trial (3 only to measure a flaky one). A full run
(`all`) only when the model changes or the maintainer asks; offline tests and
`COACH_EVAL_MOCK=1` are free for everything else. `evals/coach/README.md`
"What to run". The premium **weekly review** is a `propose` whose report the app
writes (`review` action, one per runner per week); that report is read by the
safety detectors, so reword it only with `weeklyReview.test.ts` green.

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
  `expandHrSamples`, never raw). Manual pauses ride `stats.pauses`, and any
  trace analysis reads the trace through `tracePausesRemoved`
  (`src/utils/pauses.ts`) so it is on the run's moving clock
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
  for logged runs. No em dashes (`—`) in either locale (lint);
  `src/i18n/i18n.test.ts` enforces `tu`; the register and
  vocabulary rules are on you to keep.
- **Plain words, one name per thing.** Every screen is read by beginners: plain
  word first, the runner's term second (a style is "Mostly easy" with "Polarized
  80/20" in its description), sentence case (never ALL-CAPS types or phases),
  and one name for one thing on every screen ("How to run it" on Home and Plan).
  Runner words a runner needs (Tempo, Intervals) stay, explained by
  `common.typeHints` inside "How to run it". `src/i18n/i18n.test.ts` pins it.
- **Animations are CSS-only** (no library): keyframes + `--animate-*` tokens in
  the one `@theme` block in `src/index.css` (Tailwind v4 CSS-first, no
  `tailwind.config`). Transform/opacity-only and short. A global
  `prefers-reduced-motion` block degrades everything; behavioural changes use
  `usePrefersReducedMotion`. Enter animations re-fire by remounting via a
  changing `key`; modals animate enter-only; only the Toast animates exit (via
  `usePresence`).
- **Review asks are timed by `StorePrompts` (`reviewCardDue`) and routed by
  `reviewChannelFor`**: Android gets the developer's own Home card linking to
  the listing, iOS gets Apple's native sheet (5.6.1 refuses custom prompts),
  and never the native review API behind a button or a "do you like it?"
  question. Only installs whose review would be public. Play's update dialog
  follows Play, not `app_config`. `docs/release.md` ("Store prompts").
- **Never `window.confirm`/`alert`/`prompt`** (lint): they block the WebView's JS
  thread, and one raised as the app backgrounds never answers. Confirm in the DOM
  with `ModalOverlay` + `ConfirmButtons`.
- **Any new modal/sheet must call `useDismissable`** (`src/hooks/`) so Android
  back / web Escape close it via the LIFO registry
  (`src/utils/backDismiss.ts`) — and so the header's go-Home reset
  (`dismissAll`) can clear it. Register in the overlay's OWN component; pass
  the guarded close where one exists. `OnboardingWizard` deliberately does NOT
  register (unskippable gate).
- Reuse existing form pieces: `SessionConfigurator`, `GoalConfigurator`,
  `StylePicker`, `INPUT_CLS`/`LABEL_CLS` (`src/constants.ts`), type colors
  `TCLR`, day names `DAYS`, and the `fmt` helpers (`src/utils/format.ts`).
- Session "how it unfolds" breakdowns come from the pure `sessionSteps` helper
  (`src/utils/sessionSteps.ts`) — extend its parsers (and tests) for new desc
  formats rather than special-casing the UI.
- A logged run renders as `RunRow` (`src/components/RunRow.tsx`) — shared by
  dashboard + History; use its props (`dateFmt`, `showNotes`, `actions`,
  `highlight`) rather than re-rolling the markup.
- **Map tiles go through `cachedTileLayer`** (`src/components/cachedTileLayer.ts`;
  cache-first IndexedDB, 30-day TTL, stale fallback offline; lint). The one exception
  is the public `/watch/` pages (`cacheTiles={false}`): a stranger's device gets
  nothing stored they didn't ask for, and their layer is `uncachedTileLayer`,
  never a bare `L.tileLayer` (`docs/live-sharing.md`).
- **Surfacing an async run change** (HR relink, watch import): go through
  `goToRuns(ids, label)` (`RunningCoach.tsx`) — transient highlight + navigate
  + scroll — not a bare text toast.
- Show whole-minute durations with `fmt.mins`, never `minutes / 60`.
- **No personal email address in the repo** (`src/noPersonalEmail.test.ts`).
  Mail to the maintainer goes to the `MAINTAINER_EMAIL` secret (repo secret in
  workflows, function secret in edge functions); a contact address shown to
  users is `VITE_SUPPORT_EMAIL` (repo variable `SUPPORT_EMAIL`), filled into the
  static legal pages at build time by `scripts/support-email.mjs`.
- **Icon-only buttons need an `aria-label`** (plus `aria-pressed` for
  toggles); buttons with adjacent visible text don't get double-labeled.
- **An on/off control shows its state in colour, not only in its icon or
  label**: on = the feature's own accent on a tinted fill (e.g. `text-orange-300
  bg-orange-500/10`; emerald for live sharing, sky for the route finder), off =
  grey with no fill. An icon swap alone (speaker ↔ crossed speaker) reads as
  decoration, and two toggles side by side must not show "on" two ways.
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
  primitive and variant is on the gallery (`/?ds` in dev and PR previews). The raw
  palette in older files is legacy: swap only to an exact alias. Lint rejects
  arbitrary font sizes and colours. Check visual changes with `npm run
  ui:snapshots -- --compare <baseline>`; a pure swap must be 0 px.
- Dates are `YYYY-MM-DD` strings; use `ymd()` and `fmt.*`
  (`src/utils/format.ts`). Parse local dates as `new Date(s + "T00:00:00")`.
- **Onboarding (`src/modals/OnboardingWizard.tsx`):** branches on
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
- **One-time signposts are seeded `false`, and absent means never show.**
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
  unmounts it without running `onDismiss`).
- **One screen, one job.** `LogView` is the manual form (and, alone on its own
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
- **Home shows one thing that needs attention at a time.** The page is the
  phase card, today's session, ONE attention `slot` (in `Dashboard.tsx`, most
  pressing first: race date change, race-week link ask, stretch suggestion, open sessions, update,
  review ask; a Play download the runner already started tops them all, since its Restart
  tap is the only way it installs), the week card (`WeekStripCard`, with the next badge and the
  stretching row as its footer) and recent runs. A new Home card joins the
  slot's order; it never stacks as another always-on card. Badges also show on
  the finish screen (`docs/run-celebration.md`).
- **Duration is one masked field, not h/m/s boxes.** `RunFormValues.dur` is the
  raw digit string, filling right to left (`4300` → 43:00, `15207` → 1:52:07) —
  the order a watch face is already written in, and one keyboard on a phone
  instead of three. Read it with `durToSec`, render with `formatDur`, seed with
  `secToDur` (`src/utils/runForm.ts`); the field only ever appends or pops a
  digit, with the caret pinned to the end, so there is no caret arithmetic to
  get wrong. Every digit string is a valid duration, which is why there is no
  "hours or minutes at least" rule any more. `DurationInput`
  (`src/components/`) is the one field, shared with the race result and goal.
- **The form (`RunFields`, shared by Log and Edit) is two tiers**: what a run
  needs (when/what/how far/how long) is always visible, the optional metrics sit
  behind one row that opens filled when the form arrives carrying any of them
  (`runFormHasDetail`). A required-field message renders **on the field**
  (`runFormErrors`, per field) — never as a banner at the top, which on a long
  form appears off-screen above the button that triggered it. Effort 0 means
  "didn't say" (`EFFORT_UNSET`) and saves as `null`; it must never default to a
  middle value, which the coach would read as a real answer.
- **Settings = configure, not analyse.** `SettingsModal.tsx` is a hub whose root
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
- `docs/release.md` — store releases, iOS signing, versioning/update gate,
  edge-function deploys, CI caching.
- `docs/live-tracking.md` — GPS pipeline, routes, native shells, permission
  gotchas, R8, npm patches.
- `docs/health-integrations.md` — HR sources, watch/file/cloud imports,
  dedupe rules, Health Connect/HealthKit.
- `docs/indoor-sessions.md` — indoor/static cardio (bike, elliptical): the
  cross-training run shape, the GPS-free recorder, live HR zones.
- `docs/background-location.md` — Android background-location policy.
- `docs/cheers.md` — cheers from the public watch page, delivered to the runner after the run: the ledger counter, `live-cheer`, the finish-screen line, the share card pill.
- `docs/live-sharing.md` — live run sharing: transport, cadence, staleness, cleanup, the standing `/watch/:token` link and its ledger, following several runners at `/watch/`.
- `docs/watch-cta.md` — design for the public watch page's finish recap, web CTA and race context (not built until approved).
- `docs/guided-workouts.md` — the recorder's "Today's run" + audio guidance (free): workout spec, compiler+engine, status callouts, cue seams, native step engines.
- `docs/reminders.md` — retention loop: overdue sessions, scheduled session reminders.
- `docs/social.md` — social features: what is decided (share card, watch-page CTA, race field), what is rejected and why (rankings, leaderboards).
- `docs/link-source.md` — which link brought a new runner: the anonymous monthly count, Play install referrer plugin, web stash, what iPhone can't measure.
- `docs/share-card.md` — post-run share card: Canvas 2D rendering, pre-selection, route masking, web/native sharing, analytics.
- `docs/share-moments.md` — sharing beyond one run: badge and stats cards, the year-in-review story, the builder shell they share.
- `docs/share-link.md` — the address on every card (built) and the public `/c/<token>` card page: hybrid storage, `c` and `share-card-publish`, stopping it, threat model, the production check.
- `docs/races.md` — race catalogue (server-side search, filters, race page and goals), contributions, badges.
- `docs/race-group.md` — running a race together: private groups by invite link, the invite page, Home's return card, the security model.
- `docs/race-crawler.md` — the scheduled catalogue crawler: sources, curated policy, matching.
- `docs/best-efforts.md` — best-effort extraction, PB ranking, post-run reward.
- `docs/run-celebration.md` — the finish-screen celebration: headline pools, own-log facts, the rare draw.
- `docs/run-analysis.md` — the moving clock (paused time out of splits and pace) and the running-only (run/walk) breakdown.
- `docs/hr-zones.md` — the zone method, its inputs, what the bands do and don't claim.
- `docs/race-predictions.md` — the two race projections, the HR model's prior, gating.
- `docs/coach-agent.md` — coach architecture, validator, evals, resiliency.
- `docs/telemetry.md` — analytics/crash-reporting seam and consent.
- `docs/email.md` — news email vs account mail, consent, the per-account unsubscribe link and one-click headers.
- `docs/feedback.md` — the beta feedback button (and why voice input was removed).
- `docs/design-system.md` — colour/type/radius tokens, the `ui/` primitives, the snapshot harness.
- `docs/stretching.md` — stretching (free): the research and what copy may claim, routines, poses-as-data figures, Home suggestion rules, the player.
- `docs/capacity.md` — recorded rate limits (Supabase Auth, SES, edge-function budgets) and what caps throughput.
- `docs/backups.md` — daily DB backup to S3, retention, restore procedure.
- `docs/monitoring.md` — the daily Supabase log scan and Claude's daily triage of it: thresholds, setup, tuning.
- `docs/store-redirect.md` — the flyer QR code's `/get` redirect: per-device store routing and anonymous scan counts.
- `docs/product-metrics.md` — maintainer metrics: `admin_metrics()`, the `admin-metrics` function's two doors, the weekly digest.
- `docs/route-finder.md` — loop route suggestions (ORS proxy, scoring, guide layer).
- `docs/integrations-polar.md` — Polar cloud import.
- `docs/integrations-suunto.md` — Suunto cloud import.
- `docs/integrations-coros.md` — COROS cloud import (scaffold: dormant until
  COROS documents its API).
- `docs/integrations-garmin.md` — Garmin Connect import: push-only webhook,
  tiers, attribution rules, activation steps.
- `docs/monetization.md` — monetization direction, the premium seam, payments path.
- `infra/README.md` — Terraform-managed AWS resources, remote state, OIDC trust.
