# Link source: which link brought a new runner (design, not built)

Status: design for review (2026-12-18). Decided by the maintainer: **count it
anonymously**. This is the "Carried" half of item 2 in `docs/social.md`
("Growth review"); the "Asked" half (the onboarding question,
`signup_source_counts`) is built. Related: `docs/telemetry.md` ("Non-personal
server counters"), `docs/store-redirect.md`, `docs/watch-cta.md`,
`docs/race-group.md` ("Carrying the invite through sign-up"),
`docs/product-metrics.md`.

## What is counted

When onboarding completes, **one** is added to this month's total for the kind
of link that brought the runner:

| `link` | Meaning |
| --- | --- |
| `invite` | a race-group invite (`/join/<token>`) |
| `live` | a live-run watch page (`/watch/...`) |
| `share_card` | a shared run card (`/get?src=share-*`) |
| `flyer` | a printed code (`/get` with any other `src`) |
| `other` | a link we can't place: a Play campaign that isn't ours, an address typed with no `src` |
| `none` | no link: organic Play install, or a web visitor who came with no stash |

Nothing else: no platform, no `src` slug, no campaign name, no install time.
The value is computed in memory and only the enum leaves the device. Where it
can't be measured (iPhone, and Android shells without the plugin) **nothing is
written**, so the totals cover measured sign-ups only and the digest says so.

## Why its own table, and why monthly

`signup_link_counts (month date, link text, n bigint)`, unique `(month, link)`,
not a column on `signup_source_counts`:

- **A joint key shrinks the cells.** `(month, source, link)` splits each month
  into up to 48 totals instead of 8 + 6. A cell with `n = 1` would then reveal
  both answers of one runner together, where two tables only ever give
  marginals. The in-app promise covers each answer on its own.
- **Different denominators.** The question is counted on every platform, only
  when it was shown (`sourceAsked`); the link only where it is measured, but
  whether or not the question was shown. One row per completion would need an
  `unmeasured` link value, which on today's numbers means "iPhone" and puts
  back the platform the first table deliberately leaves out.
- **Old bundles keep working.** Shells already in the stores call
  `signup_source_count(p_source)`; a new function beside it changes nothing
  for them, and a failure in one count can't lose the other.
- **Monthly, for the same reason as the question.** The count is raised at
  onboarding completion, the moment `healthAck.at` dates in the runner's own
  `app_state` (and close to `auth.users.created_at`), so a daily total with
  `n = 1` could be matched to that account from the database alone. A UTC
  month makes each row cover everyone with that link that month
  (`docs/telemetry.md`, "A counter raised at a moment the account's own data
  also dates"). What remains is listed there: bookkeeping, two backups
  differencing an increment, and a month where every measured runner had the
  same link.
- **The value says a little about the platform.** `share_card` and `flyer`
  arrive almost only through Play (the web share and flyer landings carry no
  stash), and `invite` only through the web today. That is inherent to the
  values, not a column, and a month's row still covers everyone with it.

Migration (created with `supabase migration new signup_link_counts`, never a
hand-picked version):

- the table with `check (extract(day from month) = 1)` and `check (link in
  ('invite','live','share_card','flyer','other','none'))`, RLS on, `revoke all
  ... from anon, authenticated`;
- `signup_link_count(p_link text)`, `security definer`, `set search_path =
  ''`, returns without writing when `auth.uid()` is null, stamps the server's
  UTC month, `insert ... on conflict (month, link) do update set n = n + 1`;
  `revoke execute ... from public, anon`, `grant ... to authenticated`. An
  unknown `p_link` fails the check and is dropped (the client never retries);
- `admin_metrics()` re-created from **its latest migration at the time** (not
  from `signup_source_counts`'s copy: later migrations may have redefined it),
  adding `signup_link: { since, month, prev_month, total }` with the same
  `source_windows` shape;
- same PR: `signup_link_count` joins the accepted lint-0029 list in
  `src/migrationConventions.test.ts` and CLAUDE.md, and the table joins
  "Under it today" in `docs/telemetry.md`.

## Where the link type comes from

### `/get`: one mapping, shared

`linkTypeForSrc(src)` goes in `supabase/functions/_shared/storeRedirect.mjs`
(pure, Vitest-covered, imported by the app the way `planStyles.ts` re-exports
`styles.mjs`):

- `share-*` → `share_card`; `watch-*` → `live`; `invite-*` → `invite`
  (reserved: the invite page has no store button today, `docs/race-group.md`);
- `none` (no `src`, e.g. an address typed off a card, `docs/share-link.md`) →
  `other`;
- any other valid slug → `flyer` (flyers always carry their own `src`).

`/get` itself needs **no change for the flyer and share profiles**: the Play
target already wraps `utm_source=<src>&utm_medium=qr` in `referrer=`, which is
exactly what the Install Referrer API returns, and installs made before this
ships are read the same way. The app maps a referrer, not `/get`.

**The watch profile is the exception.** `docs/watch-cta.md` keeps the watch
page's Play link as it is today: the tags appended straight to the listing
URL, not inside `referrer=`, so the Play Console series keep their names. The
Install Referrer API returns only the `referrer` parameter, so those installs
would read as `none`. The watch profile therefore also appends
`referrer=utm_source%3D<src>%26utm_medium%3Dwatch_page`, pinned by a test in
`storeRedirect.test.ts`. **Open, check before merging:** whether Play Console
then attributes those installs by the direct tags or by `referrer=`; one test
install through the internal track settles it. If it renames the series, the
watch profile moves to `referrer=` only and the series rename is noted in
`docs/watch-cta.md`.

### Android: the Play install referrer, read once in memory

A small **local plugin**, `InstallReferrerPlugin.kt` (`@CapacitorPlugin(name =
"InstallReferrer")`), registered in `MainActivity.java` next to
`StoreBridgePlugin`. A separate plugin rather than a method on `StoreBridge`,
so the JS side can ask `Capacitor.isPluginAvailable("InstallReferrer")`: on an
older shell `StoreBridge` is present but the method isn't.

- Dependency: `com.android.installreferrer:installreferrer:2.2` in
  `android/app/build.gradle` (Google's library; binds to the Play Store's
  referrer service, no runtime permission; its manifest adds the
  `BIND_GET_INSTALL_REFERRER_SERVICE` permission and a `<queries>` entry,
  check both in the merged manifest).
- One method, `read()`, resolving `{ referrer: string, installBeginSec:
  number }` or rejecting with a short code (`unavailable`, `not_supported`,
  `timeout`, `failed`):
  - `InstallReferrerClient.newBuilder(context).build()`, `startConnection`
    with an `InstallReferrerStateListener`. On `OK`, read
    `installReferrer` / `installBeginTimestampSeconds` **off the main thread**
    (a single-use executor; it is a binder call), then `endConnection()`.
  - Any other response code, `onInstallReferrerServiceDisconnected`, or **3 s
    without an answer** (a main-looper `postDelayed`) rejects. An
    `AtomicBoolean` makes the first outcome win, so a late callback after the
    timeout never resolves twice, and the connection is always ended.
  - **Every body is wrapped in `try { } catch (e: Throwable)`** ending in a
    reject: the listener, the executor task and the timeout. An exception
    escaping any of them kills the process (CLAUDE.md, native platforms), the
    same as a coroutine's. No coroutine is used.
  - Nothing is written: no SharedPreferences, no file, no log line carrying
    the referrer (shell diagnostics included).
- R8: release builds are minified (`docs/live-tracking.md`, "Android release
  builds & R8"). The library reaches the Play service through AIDL stubs; if
  its AAR ships no consumer rule keeping
  `com.google.android.finsky.externalreferrer.**`, add that one keep rule to
  `proguard-rules.pro`. Either way, verify on a device with a **release**
  build from the internal track: a stripped class still compiles and only
  fails at runtime (here, as a silent `failed`).
- Play's referrer is kept for 90 days after install, and is the same for every
  account on the device. So the JS counts it only when the install began
  within **30 days** before onboarding completes; otherwise the runner counts
  as `none`. A second account onboarded on the same phone within that window
  is counted twice: accepted, rare.

### JS seam: `src/utils/linkSource.ts`

- `linkFromReferrer(referrer, installBeginSec, now)` (pure): parse with
  `URLSearchParams`; if older than 30 days → `none`; if `utm_medium` is `qr` or
  `watch_page` → `linkTypeForSrc(utm_source)`; empty, `utm_medium=organic` or
  `utm_source=google-play` → `none`; anything else → `other`. Bounded input
  (first 512 characters).
- `readAndroidLink(): Promise<LinkType | null>`: `null` unless `isAndroid` and
  `Capacitor.isPluginAvailable("InstallReferrer")`; plugin proxy boxed per
  CLAUDE.md (never resolved from a promise); any rejection → `null`.
- `landingLinkType()`: on the web, the kind of the stash the visitor created
  by tapping a button (`src/utils/landingIntent.ts`): a `join` → `invite`, the
  watch page's `start`/`race` intent (`docs/watch-cta.md`) → `live`, no stash
  → `none`. **The link type is derived from the stash, never stored in it**:
  the stash exists because the visitor asked for the action, and a field kept
  only for measurement would be storage for measurement, which needs consent
  (`docs/social.md`). A web visitor from a share card or flyer has no stash and
  counts as `none`: unmeasured on the web, by design.
- `countLinkSource(link)`: `supabase.rpc("signup_link_count", { p_link })`,
  destructures `error`, best-effort like `countSignupSource`.

**Where it is called.** `OnboardingWizard`:

- at mount, on the web only, `landingLinkType()` is read once into a ref,
  because the watch intent is consumed when onboarding begins
  (`docs/watch-cta.md`) and the join stash is spent after it;
- in `complete()`, next to `countSignupSource`, behind its own `counted` ref:
  web → `countLinkSource(ref)`; Android → `void readAndroidLink().then(l => l
  && countLinkSource(l))`; iOS → nothing.

Never awaited: `complete()` calls `onComplete` at once, and the read finishes
(or times out) after the wizard has unmounted. Offline: the plugin still
answers (the Play service is local), the RPC fails and the count is dropped.
A shell without the plugin, a sideloaded or debug install (no Play) and a
timeout all write nothing. No retry, no queue, no toast.

### iPhone: unmeasured

TestFlight drops every parameter, so nothing is counted on iOS. Once the App
Store listing exists and `APP_STORE_PROVIDER_TOKEN` is set,
`targetFor("ios", src)` already appends `pt=<token>&ct=<src>`
(`docs/store-redirect.md`), and **App Store Connect** shows installs per
campaign token, aggregated and thresholded there. There is no in-app API to
read it (unlike Play's referrer; AdAttributionKit is for ads), so the in-app
count stays Android and web; iPhone campaigns are read in App Store Connect.
The digest line says "Android and web only".

## Digest

`formatDigest` gains `signupLinkSection`, after the question's section,
omitted when the field is absent:

```
Which link brought new runners (Android and web, calendar months, approximate)
  This month        share card 3 · live 1 · invite 2 · flyer 0 · other 0 · none 11
  Last month        ...
  Since 2027-01     ...
```

`docs/product-metrics.md` gets the paragraph: what is measured, that iPhone
and old shells are absent, and that it is not comparable row by row with
"How new runners found the app" (different denominators).

## Privacy page line (`public/privacy.html`, "How your data is used")

"When you finish setting up the app, we note which kind of link brought you
(an invite, a live-run page, a shared run card, a flyer, or none). On Android
we read this from Google Play when setup finishes; on the web we know it only
if you came through an invite or live-run page button. It adds one to that
**month's total** for that kind of link. Nothing is kept on your device or
saved with your account, and the total holds no account, device or day."

French with `tu`, Spanish with `tú`, no em dash, in the same PR.

## Play Console

The Data safety form: nothing leaves the device but an anonymous monthly
increment, which reads as not collected under Play's definitions. The
maintainer confirms that reading before the release; it is the one store
declaration this touches.

## Tests

- `storeRedirect.test.ts`: `linkTypeForSrc` table (share, watch, invite,
  none, flyer slugs, junk); the watch profile's Play target carries both the
  direct tags and `referrer=`; flyer and share targets unchanged.
- `linkSource.test.ts`: `linkFromReferrer` for ours, organic, foreign
  campaign, empty, oversized, percent-encoded, 31-day-old install;
  `readAndroidLink` returns null with the plugin missing, on iOS and web, on
  rejection, and the plugin is mocked as a proxy; `landingLinkType` per
  stash, and **no storage write** (`localStorage.setItem` spy untouched).
- `OnboardingWizard.test.tsx`: counted once on completion on each path,
  never on a progress save or a skip that doesn't complete; a pending
  referrer read never blocks `onComplete`.
- `migrationConventions.test.ts` (definer list), `migrations.test.ts`,
  `serviceRoleGrants.test.ts` green; `adminMetrics` formatter test for the
  section and its absence.
- On device, before promoting: an internal-track install through
  `/get?src=share-route` reads `share_card`; a direct install reads `none`;
  the release build's plugin answers (R8).

## Release

- **Two PRs.** PR 1: migration, `linkTypeForSrc`, web counting, the watch
  profile's `referrer=`, digest, privacy line. It ships to the web on merge.
  PR 2: the plugin, gradle dependency, keep rule if needed, Android call site.
  The JS in PR 2 also deploys to the web at once and must no-op there and on
  every shell without the plugin (`isPluginAvailable`).
- The migration and the bundle land in any order: a call before the function
  exists fails and is dropped, like any best-effort count.
- **PR 2 needs an Android store release** (`docs/release.md`); counts start
  with installs that open that build. Installs made earlier still carry their
  referrer and are counted if they onboard on the new build within 30 days of
  install. iOS needs nothing.
