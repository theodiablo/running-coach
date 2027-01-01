---
name: ship
description: Take a finished PR all the way out — independent review by one or more agents sized to the PR, fix what's verified, merge, then release the mobile apps to the beta testers (Play closed testing, TestFlight Friends + Others) when the change reaches them. Use when the maintainer types /ship [PR number].
disable-model-invocation: true
argument-hint: "[PR number]"
---

# Ship a PR

Invoking this skill IS the explicit ask CLAUDE.md's "Never merge a PR unless
explicitly asked" requires, and the ask to cut a mobile release and put it
in the beta testers' hands. It covers
the PR named in the request, else the one open PR for the current branch; if
neither resolves to a single PR, ask. Nothing else is implied: promoting a
store build to production and flipping the in-app update prompt stay
separate asks.

## 1. Ready to review

Check out the PR head and `git fetch origin main`. The PR must be pushed, CI
green on its head, no merge conflict; if not, drive it there first (CLAUDE.md
"Git / PR workflow"). If it touches native code — `android/`, `patches/`,
`package.json`/`package-lock.json` or `capacitor.config.json` — add the `apk`
label and wait for that build too: it is the only Gradle/R8 build before the
release, and a sandbox can't run one.

**Anything only a phone can show is checked after the release, not before
the merge** (CLAUDE.md, "Native platforms"): the maintainer installs the
Android closed-testing update from the store and has no iPhone, so iOS is
tried by a TestFlight tester. Do not stop for a device check or ask for the
PR's APK to be tried. For a native or platform-only change, the rendered
images and the platform reviewer in step 2 are the only check before testers
get it: hold both to that.

Wait on CI through PR events (`subscribe_pr_activity`, then end the turn), not
scheduled check-ins.

## 2. Independent review

Size the review to the PR. Every reviewer is read-only (never edits, commits
or pushes) and gets: the diff command (`git diff origin/main...HEAD`), what
the PR is for, CLAUDE.md and the relevant `docs/` page, and the seams its
lens covers. Each reports findings with a concrete failure path, severity
(blocking / should-fix / nit), and what it checked and found fine.

- **Small, contained change** (one module, no native/server/data surface) →
  one reviewer.
- **Complex or sensitive work** → as many reviewers as the risk needs, in
  parallel, each with ONE distinct lens so they don't overlap: e.g. the core
  logic's correctness; JS ↔ native (Kotlin/Swift) or app ↔ edge-function
  parity; persistence and migration of synced data (`app_state`, settings
  blobs); security (RLS, auth callbacks, premium gating, secrets); copy and
  i18n rules; test gaps. Split a large diff by area when one agent can't
  hold all of it.
- **A change the runner sees gets one journey reviewer who is given no
  diff**: only the task ("add the widget from Settings") and the code to
  read. It walks every step and says what the runner sees, where they land
  and what is unexplained. For a platform surface, a second reviewer checks
  each assumption about the OS against its documentation or source.
- Model per CLAUDE.md "Sub-agents": `opus` for security-sensitive review and
  anything adjudicating architecture or what a test protects; `sonnet` for
  the other lenses. A review that gates a release leans `opus` when unsure.

Merge the reports and drop duplicates before step 3.

## 3. Verify, then fix

Agents report false positives: re-check every finding against the code
yourself before acting.

- Real and in proportion → fix it, with a test that fails without the fix
  where one is feasible.
- Real but a product trade-off the maintainer already settled in the
  conversation → leave it, and say so in the final report.
- Real but needing the maintainer's call, or out of proportion → ask
  (`AskUserQuestion`) before merging.
- Not real → drop it, and say why in the report.

Run `npm run lint`, `npm run typecheck:all` and `npm test` (plus
`npm run infra:validate` when `infra/` changed), push, and wait for CI to be
green on the new head (step 1's `apk` rule applies to the fixes too). A fix
round that changes behaviour gets a second, narrower review of the fix diff
only.

## 4. Merge

Squash-merge (the repo's convention) with a title that says what changed for
the runner, then `unsubscribe_pr_activity`. Never merge a red, conflicted or
unreviewed head, or one with an unresolved blocking finding.

## 5. Release the mobile apps

Only when the merged change reaches the apps: `src/` (tests excepted),
`android/`, `ios/`, `public/`, `index.html`, `vite.config.ts`,
`capacitor.config.json`, `package.json`/`package-lock.json`, `patches/`, or a
`supabase/functions/_shared/` module the app imports
(`grep -rl functions/_shared src`). Skip it for docs-, infra-, migration-,
edge-function-only, CI- or test-only PRs, and say so.

First check the "Release mobile apps" runs for one already on this merge
commit (a re-invoked `/ship` or a resumed session); if there is one, watch it
instead. Otherwise dispatch `release.yml` on `main` with `bump: patch`
(minor/major only when the maintainer says so). It uploads to the Play
internal track and TestFlight and tags the version (`docs/release.md`).

A dispatched run on `main` sends no PR event: check on it until it finishes
(one delayed check-in or a background watch). A transient platform failure
(runner, network, store API) is retried with "Re-run failed jobs", which
folds `run_attempt` into the build number so the stores accept it. Never
dispatch again for the same merge: once one store shipped, the tag exists,
and a new dispatch bumps the version and re-ships both stores. A failure that
needs a code fix is diagnosed and reported, not retried.

### Beta testers

Once a platform's job is green on that release run, hand its build to the
testers. Write the tester notes once, for both stores, the way `/promote`
writes release notes (plain words, what changed for the runner, at most 500
characters, `|` for a line break), from the PR(s) this release carries.

- **Android → closed testing.** Dispatch `promote-android.yml` on `main`:
  `from_track: internal`, `to_track: alpha` (Play's closed-testing track),
  `rollout_percent: 100`, `release_notes`. Leave `version_code` blank only
  when this release is the newest completed one on internal; otherwise pass
  it from the release run's `running-coach-mapping-<code>` artifact name.
- **iOS → TestFlight "Friends" and "Others".** Dispatch `promote-ios.yml` on
  `main`: `target: testflight`, `version` named explicitly (blank picks the
  previous build while the new one is still processing), `groups:
  Friends,Others`, `release_notes`. It waits for processing and submits for
  Beta App Review when an external group needs it.
  **While Apple's review of the app is pending** (`docs/release.md`,
  "Waiting on Apple's review"), a `Submission limit has been reached` (422)
  is expected: the run ends green with a `::warning::` and the summary line
  "TestFlight: waiting on Apple's review" (the build is still in the groups).
  No re-run, no later re-dispatch; report that line and go on. Any other
  Beta App Review refusal still fails the run: report it as a refusal.

Watch both runs as above. A transient failure gets "Re-run failed jobs" once;
a refusal (a group name that doesn't match, Play rejecting the edit, Beta
App Review rejecting the build, an expired agreement) is reported with the
exact message and what clears it, never re-dispatched over. A platform whose
release upload failed gets no beta step. Neither step touches production or
the in-app update prompt.

## 6. Report

One short message: what the review found and what was fixed or left (and
why), the merge commit, the release version and run link, where each beta
step ended (Play closed testing; TestFlight Friends + Others, or waiting on
Beta App Review) with its run link and the tester notes used, what to check
on a phone when the change is native or platform-only (numbered steps and
what each should show, Android for the maintainer and iOS worded so it can be
forwarded to a tester; it is not verified until an answer comes back, and
what is found goes into a follow-up PR), and the
next steps: promotion to production (`/promote`) and, once the stores publish,
"Publish app version" (`/promote publish`). Offer them; don't run them
unasked.
