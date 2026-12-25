# Engineering backlog

Open engineering items with their evidence, plus measured baselines that are costly to re-derive. It came out of the 2026-12-19 "operational excellence" review round (initial audits of docs, tests, dependencies, database, CI, bundle, security and hygiene, and the pre-merge reviews of PR #445), re-checked against the code after PRs #445 to #454. Delete an item when it ships; this is not a changelog. Anything marked "not re-verified" was in a report but could not be confirmed on the checkout.

Security and auth findings are not in this file: the repository is public, so the maintainer keeps them privately.

Who acts: **maintainer** = needs a GitHub, Supabase or store console, or a product call; **code** = an ordinary PR.

## Live sharing client (`src/hooks/useLiveRun.ts`)

Untested in `src/hooks/useLiveRunChannel.test.tsx` (it mocks the socket): `TIMED_OUT`, repeated `CHANNEL_ERROR` then recovery, a uid change, StrictMode double mount. A reviewer's worry that a fast leave then rejoin strands the channel was checked and dropped: realtime-js 2.120 defers the empty-channel disconnect by 50 s (`2 * heartbeatIntervalMs`) and a new channel cancels it.

**A successful rejoin re-reads the row; say so in `docs/live-sharing.md` "Transport"** (code, docs).

## Database

Baselines (Supabase project `run-app`, PG 17, eu-central-2; pg_stat_statements 2026-06-07 to 2026-12-19, about 195 days):
- Tiny: largest table `run_routes` 5.7 MB total, `app_state` 608 KB for 125 rows, 5 of 60 connections. No app-origin query exceeds 10 ms mean; `app_state` upsert 2.85 ms, 97% HOT updates.
- 79% of all DB time was the Realtime `postgres_changes` poller (1.6M calls, 5 ms mean) on `live_runs`. The client moved to Broadcast in #445 and `live_runs` left the publication in `20261219221629_live_runs_retire_legacy.sql`. Re-measure total DB time a week after that lands to confirm the poller is gone.
- Studio's `pg_timezone_names` (10%), pg_dump backup COPYs and about 9 PostgREST schema reloads a day are not app cost.
- Roles: `authenticated` statement_timeout 8 s, `anon` 3 s; `service_role` has none (fine at this size; revisit if an edge function scans a large table).
- Advisors (2026-12-19): security has only the 20 intended INFO `rls_enabled_no_policy`, the 8 accepted lint-0029 WARNs and leaked-password protection (above). Performance: INFO `no_primary_key` on `signup_link_counts`, `share_card_counts`, `signup_source_counts` (counters; harmless), and 9 `unused_index`.

**Drop the 4 old unused indexes only if they stay unused as data grows** (code, migration, low value).
`live_broadcasts_started_at_idx`, `entitlement_events_user_idx`, `run_debriefs_user_created_idx`, `share_cards_expiry_idx`. Tables are tiny, so "unused" mostly means a seq scan is cheaper; check the edge function filters first (the debrief list and share-card purge may want them). Do NOT drop the 5 FK indexes #445 added (they show unused only because deletes are rare; they protect `delete_my_account` cascades), nor any unique or PK index.

**Revisit seq scans on `races` and `race_editions` above a few thousand rows** (about 400 and 470 rows now; the planner is right today).

**Vector search: nothing to build until a feature needs it; then pgvector first** (decision, 2026-12-24).
No current use case: race search is names, places, distances and dates (`pg_trgm`, available but not installed, is the simpler fix for typos), a runner's Coach memory fits in the prompt, and similar runs are plain SQL. The trigger is search by meaning over more text than fits in a prompt, most plausibly a coach knowledge base.
- **Start with pgvector** in the existing Supabase project (`vector` 0.8.0 available, not installed): no new service, about no extra cost, and at this size (33 MB database, 445 races) an exact scan needs no index.
- **Alternatives only at millions of vectors, or if vector search slows the main database** (prices from a web search, partly third-party; re-check): Amazon S3 Vectors is pay per use (about $0.06/GB-month stored, $0.20/GB uploaded, $2.50 per million queries plus data scanned); turbopuffer has a $16/month minimum; Aurora Serverless v2 can pause at zero but takes about 15 s to wake.
- **Embeddings:** Supabase's built-in `gte-small` is English-only, so French and Spanish text needs a multilingual model, usually a paid API. Sending runner text to one is a new data processor: privacy review first.

## CI

Baselines (30 days to 2026-12-18, measured before #445's CI split and the test-config work, so re-measure before using as a target): about 360 CI runs, 56 PR branches, about 5 CI runs per PR; queue time about 0 s; the repo is public so hosted runners are free. Median wall clock: CI 2.8 min (p90 3.5), Deploy PR preview 1.0, Semgrep 0.9, Android PR APK 3.4 (gradle 145 s warm), Android seed 1.9, iOS PR compile 3.3 (p90 10.3 = cold SPM cache), Release mobile 6.0 (p90 13.4), DB backup 1.2, Race crawler 21.8 (max 58). Monthly estimate: about 3,640 Linux minutes and 470 macOS minutes. Cancelled runs (35 CI) are superseded pushes and show `cancel-in-progress` works. Every workflow job now has `timeout-minutes`; CI is two parallel jobs; `deploy.yml` sets cache-control on S3 objects.

**Restrict `android-main.yml` seed paths** (code, low value).
`.github/workflows/android-main.yml:21-29` still triggers on `src/**`, `public/**`, `index.html`, which rewrite the Gradle cache for no reason (67 runs, about 133 wall minutes a month). Keep `android/**`, `package*.json`, `capacitor.config.json`, `vite.config.*` and the workflow, and add a weekly `schedule` so the cache survives the 7-day eviction. Verify the PR APK build stays about 145 s.

**Cold iOS cache** (code, optional): there is no main seed for iOS by design (`docs/release.md`), so a PR touching iOS after a week of quiet runs about 10 min instead of 4. A weekly seed would fix it; macOS minutes are x10 only if the repo goes private.

**Smaller items** (code, low value): `security.yml:27` pins Semgrep by tag (`1.166.0`), not digest; `android-pr.yml:26` grants `pull-requests: write` workflow-wide, tighten to the commenting job (not re-verified beyond that line); `ubuntu-latest` floats on about 27 jobs; `deploy-pr.yml:182` syncs previews without `--cache-control` (previews only); no Dependabot config file (Dependabot runs as security updates only, version bumps come from the maintainer's scheduled dependency check, which works).

**Not worth doing** (decided in the audit): deduping the web build across CI, preview and deploy (about 40 s per push saved, high complexity, security surface); docs-only path gating (needs a `changes` job because skipped required checks stay pending, and some tests read `docs/`); shortening the 90-minute crawler timeout is optional.

## Bundle and web delivery

Baseline (trial build of this checkout, 2026-12-19; raw / gzip-9):
- Initial chunk `index-*.js` 1,525,139 / 464,253 (was 2,328,677 / 676,637 before #445's lazy surfaces; brotli-11 of the old chunk was 545,845, not re-measured). CSS 114,954 / 23,059. No modulepreload hints.
- Lazy chunks: `CartesianChart` (recharts, now off the first paint) 412,983 / 114,486; `module` (PostHog SDK) 338,581 / 113,927; `CoachChat` 188,462 / 55,324; fr locale 180,327 / 59,218; es locale 176,383 / 58,240; `SettingsModal` 75,919; `LiveRunTracker` 66,681; `ProgressView` 64,017; `RacesView` 56,372; `PublicWatch` 32,244; `StretchSheet` 29,688; `MarketingGate` 29,635. `RouteMap` (Leaflet) is its own chunk.
- What still dominates the first chunk: react-dom, the en locale JSON, supabase-js (auth-js, realtime-js, storage-js unused but not droppable with `createClient`), i18next, Dashboard/PlanView/LogView/RunReview, `plan.ts`. Android AAB is about 7.4 MB (R8 mapping included) with only about 1.3 MB of web content, so JS work moves startup parse time, not store download size.
- CloudFront `compress = true` (`infra/site.tf`) serves its own on-the-fly brotli, which was measured weaker than brotli-11 (732 KB vs 546 KB for the old chunk, and even larger than its gzip, 694 KB).

**Precompress to brotli-11 at deploy** (code + Terraform; the maintainer asked to keep it on the list).
Gain about 185 KB (about 25%) on a cold first load for the old chunk size, proportionally less now; re-measure the real CloudFront response for the current chunk before building it. Needs `deploy.yml` plus a `site.tf` function or `Content-Encoding: br` objects with correct `Accept-Encoding` routing (crawlers without br). A Terraform change applies on merge. Risk: medium.

**Drop dead font weight** (code, small).
`dist/assets` still ships 15 `.woff` files beside the `.woff2` (about 221 KB of dead weight on S3, downloaded by nobody modern); the native build carries `latin-ext` subsets (about 130 KB in the APK and IPA) although en/fr/es copy needs only `latin`, at the cost of glyph fallback for non-Latin names. Import only the woff2 `*-normal.css` files.

**Marketing screenshots to WebP** (code, small): 4 PNGs about 314 KB become about 156 KB (web landing only, lazy). Leave the OG images as PNG.

**Fix the two ineffective dynamic imports** (code, nit).
`RaceFormModal` is lazy in `src/lazySurfaces.ts` but statically imported by `OnboardingWizard`, so it never leaves a chunk; same for `@capacitor/browser` (static in `LoginScreen`).

**Split en locale namespaces with their views** (code, medium risk): stretch, races, settings, tracker, shareCard are about 80 KB raw together; gain about 20 KB gzip, risk a missing-key flash. Also `supabase/functions/_shared/shareCard.ts` and `coach/tools.ts` sit in the main chunk (about 60 KB raw). Low priority.

**Android baseline profile**: skip unless startup becomes a problem.

## Tests

Baseline (2026-12-19, 4 vCPU sandbox, `npx vitest run`): 390 files, 7,111 tests (4 skipped), 140 s wall (environment 38%, tests 28%, import 16%, setup 11%, transform 7%). The unit project runs with `isolate: false`; `testTimeout` is 15 s; the dom project must stay isolated (`App.joinCarry`, `App.nativeFastBoot`, `App.oauthCallback` fail otherwise). Per-test time is not the cost; environment boot is. Slowest files in the earlier audit (before the generator and timer trims, re-measure): `RaceFormModal.test.tsx` 5.0 s, `ShareCardSheet.test.tsx` 3.8 s, `publicCard.property.test.ts` 3.7 s, `geo/trackLog.test.ts` 2.7 s, `coachValidation.test.ts` 2.7 s (1,617 cases, cheap per case).
One of two full runs on 2026-12-19 reported 2 failing tests in 1 file (not identified; the second run was green): other edits were in progress in the same checkout at the time, so it may be nothing; otherwise suspect an order dependency from `isolate: false`.

**Make `trackLog` writes cheap** (code).
`src/geo/trackLog.ts:129-133` reads, pushes and re-serialises the whole buffer to localStorage on every `logTrack`, so filling the cap is O(n^2) (the cap tests cost about 2.7 s) and it is real work on a phone while recording with geo debug on. Batch the write or persist lazily; keep the "a run's worth of fixes never evicts the rows that explain it" tests.

**Decide on the `plan.test.ts` whole-plan snapshots** (maintainer judgement).
`src/utils/plan.test.ts` (lines 470 and 475) snapshots two frozen-clock plans in `src/utils/__snapshots__/plan.test.ts.snap` (1,477 lines), committed as a byte-for-byte pin of the balanced output before the multi-style refactor. Any intentional `buildPlan` change produces a very noisy diff, and `coachValidation` plus `plan.property.test.ts` cover the invariants. Keep them if the pin is wanted; otherwise replace with a few asserted structural facts. Gain: about 1,450 lines less to review, no wall time.

**Move `.tsx` suites that render nothing to `.ts`** (code, small; not re-verified): each saves about 0.3 to 0.5 s of CPU (jsdom boot). Candidates noted: `coachMarkdown.test.tsx`, `garminAttribution.test.tsx`. Per-file check needed.

**Pin the npm and Deno SDK versions together** (code, small).
`@anthropic-ai/sdk` (devDependency `^1.24.0`) and `aws4fetch` (exact `1.0.20`) exist in `package.json` only so `deno check` resolves the `npm:` imports and Dependabot sees them; `supabase/functions/coach-agent/index.ts:6` pins `npm:@anthropic-ai/sdk@1.24.0`. No test asserts the two stay equal (grep of `src/*.test.ts` finds none). Add one, or a one-line note in `docs/release.md`.

## Dependencies

State on 2026-12-25: TypeScript 7.1, Oxlint, fast-check 5, jsdom 31.3, Vitest 5 and Capacitor 9.2 are in (Node 24 in CI, AGP 9.4 / Gradle 9.8, compileSdk 37, iOS floor 16.4); `@revenuecat/purchases-capacitor` is at 15.5.0, `@capacitor-community/bluetooth-le` at 9.0.0 and `background-geolocation` at 2.0.1 (both patches regenerated). Beyond routine patch bumps, `npm outdated` shows only the Fontsource 6 family. `npm audit` is clean on 2026-12-25. No module applies its own Kotlin Gradle plugin any more (AGP 9 compiles Kotlin); RevenueCat still lists 2.2.20 on its buildscript classpath, so the moderate build-tooling advisory GHSA-r937-wjx7-w2jp (fixed in 2.4.20) is not proven gone.

**Bumping `bluetooth-le`** (code): the Kotlin sources are CRLF, so plain `patch` refuses the old patch. Three-way merge each patched file instead: `git merge-file ours base theirs`, with ours = old version + old patch, base = old version, theirs = new version, resolve, copy into `node_modules`, then `npx patch-package @capacitor-community/bluetooth-le` and delete the old patch file. Do it before `cap sync`, which rewrites the plugin's `Package.swift` (patch-package would capture that). `tsc` catches a typing that landed in the wrong interface. Test heart rate on a device. The same recipe carried `background-geolocation` to 2.0.1.

**Open after the Capacitor 9 move:**
- The move was compiled (debug APK, release bundle, iOS simulator build in CI) but not run on a device here. Before a store release, check on a phone: GPS recording with the screen off, the run notification, Bluetooth heart rate (9.0 changed `connect`: it now waits for services and retries an empty discovery), sign-in deep links on both platforms, Health Connect import, a purchase.
- Dispatch `release.yml` with `dry_run` before the first Capacitor 9 release: only a Debug simulator build has compiled the source-built Capacitor, never a signed Release archive. The dry run stops after the archive, so export and Apple's upload validation are first tested by the real release (TestFlight only).
- `Package.resolved` was edited by hand (capacitor-swift-pm pin dropped, ion-ios-geolocation 3.0.0) and does not list every remote package; regenerate it in Xcode after `cap sync`. No workflow enforces it.
- targetSdk stays 36 while compileSdk is 37. Raising it opts into Android 17 behaviour changes and needs its own device pass.
- iOS still boots from `Main.storyboard` + `SceneDelegate` (the UIKit scene path Capacitor 9 keeps supporting). Capacitor 9's template is a SwiftUI `App` struct; moving means `CapacitorView` wrapping `MainViewController` and re-testing every URL callback.
- Edge-to-edge on Android 14 and below is left off (`EdgeToEdge.enable` not called), so those phones look as before.
- `@pianissimoproject/capacitor-health-connect` 0.7.1 is abandoned (single release, last publish 2025-07-10, peer `^7` overridden to our core). It is patched for process-killing coroutine crashes and now for its AGP 9 build file; it is the biggest long-term maintenance and supply-chain risk. Consider vendoring it as a local plugin. `@capacitor-community/apple-sign-in` 7.1.0 has no Capacitor 9 release either (same build-file patch).
- Always bump with explicit package lists, never a bare `npm update`.
- The `minimatch ^11.0.1` override was never tested for removal.
- `background-geolocation` 2.0.1 is byte-identical to 1.3.1 in `BackgroundGeolocation.java`, so the NPE fix is still not upstream; keep the patch.
- Play: targeting API 36 satisfies the 2026 deadline (from memory); API 37 is due about August 2027. The app's only native library (`libandroidx.graphics.path.so`, from Compose) is 16 KB aligned.

## Docs and hygiene

**Trim the stale voice-input history in `docs/feedback.md`** (code, docs).
Lines 44-48 narrate a removed feature; two lines would do (dictation was removed; `input_mode` stays, always `"text"`; web speech streams to Google). Also `docs/coach-agent.md:318` cites `coachGolden` as if it were a symbol (it is the test file `coachGolden.test.ts`).

**Name the reason on `oxlint-disable` directives** (code, mechanical).
CLAUDE.md asks for `-- <reason>`; 15 of the 40 directives in `src` lack it, mostly `react-hooks/exhaustive-deps` (for example `src/components/RouteMap.tsx`, `src/components/LocationPicker.tsx:88`). Move the preceding comment onto the directive line, or add a lint rule that requires `--`.

**Split the long single-feature files only if they hurt** (code, optional).
`src/RunningCoach.tsx` is 1,717 lines (was 2,019; hooks already moved to `src/hub/`), `src/utils/plan.ts` 1,128 (per-style composers `composeBalanced`/`Polarized`/`Runwalk`/`Lowfreq`/`Hansons` could become a `plan/` folder), `src/App.tsx` 659 (auth deep-link handling into `src/auth/`). Heavily golden-tested, so low risk but a big diff. In docs, `watch-cta.md` is about half specification of the unbuilt race-context part.

**Server helper duplication** (code, optional): 15 edge functions define their own `CORS` constant or `json()` helper (grep `supabase/functions/*/index.ts`); a `_shared/http.ts` would remove them. `isCrossTraining`'s server twin `isCrossTrainingRun` in `_shared/coach/debrief.ts` differs on purpose (`|| !pos(km)`); keep that in mind before unifying.

**Feature flags to retire** (maintainer, needs a read-only SQL check; not re-verified).
`src/features.ts` declares `premium`, `share_links`, `garmin_intro`. If `share_links` or `garmin_intro` is on for everyone in `app_config.enabled_features`, delete the gate (consumers: `App.tsx`, `RunningCoach.tsx`, `Dashboard.tsx`, `ShareCardSheet.tsx`, `GarminIntroCard.tsx`, `shareLinkPublish.ts`).

**Play privacy-policy rejection of 13 Sep never examined** (maintainer): find the rejection mail or Play Console message, compare with the live policy page and the data-safety form, and record the outcome in `docs/release.md` ("What App Review checks beyond the binary").

**COROS** (nothing to do): the scaffold (`src/imports/providers/coros.ts`, `supabase/functions/coros-import/`, `docs/integrations-coros.md`, about 1,350 lines) stays dormant until the maintainer re-applies for API access; `coros-import` is a copy of `suunto-import`, so extract shared helpers to `_shared/` if COROS ever goes live.
