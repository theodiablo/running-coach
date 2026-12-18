# Link source: which link brought a new runner

Status: implemented (2026-12-18); the Android plugin is uncompiled until CI builds
it and needs a real device (see "Still to prove"). Decided by the maintainer:
**count it anonymously**. This is the "Carried" half of item 2 in `docs/social.md`
("Growth review"); the "Asked" half (the onboarding question,
`signup_source_counts`) is separate. Related: `docs/telemetry.md`
("Non-personal server counters"), `docs/store-redirect.md`, `docs/watch-cta.md`,
`docs/race-group.md`, `docs/product-metrics.md`.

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
| `none` | no link: organic Play install, an install older than 30 days, or a web visitor with no stash (on web this includes share-card and flyer visitors, whose `/get` hop leaves no stash) |

Nothing else: no platform, no `src` slug, no campaign name, no install time. The
value is computed in memory and only the enum leaves the device. Where it can't
be measured (iPhone, Android shells without the plugin, debug or sideloaded
installs with no Play) **nothing is written**, so the totals cover measured
sign-ups only and the digest says so. It is counted whether or not the
onboarding question was shown.

## Why its own table, and why monthly

`signup_link_counts (month date, link text, n bigint)`, unique `(month, link)`
(`20261218123147_signup_link_counts.sql`), written by the client-callable
definer `signup_link_count(p_link)` (signed-in callers only; the server's UTC
month; an unknown value fails the check and is dropped).

- **A joint key would shrink the cells.** `(month, source, link)` could reveal
  both answers of one runner; two tables give only marginals. Limit: on a day
  with a single onboarding, the difference between two daily backups gives the
  (source, link type) pair together and, through `auth.users.created_at`, the
  account. Monthly cells make that rare, not impossible.
- **Different denominators.** The question is counted on every platform when
  shown; the link only where measured, shown or not.
- **Old bundles keep working** and a failure in one count can't lose the other.
- **Monthly**: onboarding completion is dated in the runner's own `app_state`,
  so a daily `n = 1` could be matched to the account
  (`docs/telemetry.md`, "A counter raised at a moment the account's own data
  also dates").
- **The value says a little about the platform**: `share_card` and `flyer`
  arrive almost only through Play, `invite` only through the web today. Inherent
  to the values; a month's row still covers everyone with it.

## Where the link type comes from

- **`/get`.** `linkTypeForSrc(src)` (`_shared/storeRedirect.mjs`): `share-*` →
  `share_card`; `watch-*` → `live`; `invite-*` → `invite` (reserved); `none`
  (no `src`) → `other`; any other slug → `flyer`. Flyer and share targets are
  unchanged: Play already gets `referrer=utm_source=<src>&utm_medium=qr`. The
  **watch profile** keeps its direct tags and now also carries
  `referrer=utm_source=<src>&utm_medium=watch_page`, because Play's API returns
  only `referrer`. **Check before promoting:** whether Play Console still
  attributes those installs by the direct tags (one internal-track install).
- **Android.** The local plugin `InstallReferrerPlugin.kt` (`InstallReferrer`,
  registered in `MainActivity.java`, `installreferrer:2.2`) has one method,
  `read()`, resolving `{referrer, installBeginSec}` or rejecting
  (`unavailable`, `not_supported`, `timeout`, `failed`). It reads off the main
  thread, answers within 3 s, ends the connection on every path, wraps every
  callback, uses no coroutine, and stores and logs nothing. A keep rule for
  `com.google.android.finsky.externalreferrer.**` is in `proguard-rules.pro`.
- **JS seam** `src/utils/linkSource.ts`. `linkFromReferrer` (pure): install
  older than 30 days or missing/odd input → `none`; empty, `utm_medium=organic`
  or `utm_source=google-play` → `none`; `utm_medium=watch_page` → `live`;
  `utm_medium=qr` → `linkTypeForSrc(utm_source)`; anything else → `other`; first
  512 characters only. `readAndroidLink` is null off Android, without the
  plugin (`Capacitor.isPluginAvailable`), on rejection, or after a 5 s cap.
  `landingLinkType` (web) derives the type from the landing stash, never stored
  in it: a join → `invite`, the watch plan intent → `live`, else `none`.
  `countSignupLink` is the one entry point: web counts the stash type, Android
  counts the read, iPhone nothing.
- **Call site.** `OnboardingWizard` reads the web stash into state at mount
  (the app spends it as onboarding begins) and calls `countSignupLink` once from
  `complete()`, behind its own ref. Never awaited, never retried, no toast.

## iPhone: unmeasured

TestFlight drops every parameter. Once the App Store listing exists and
`APP_STORE_PROVIDER_TOKEN` is set, App Store Connect shows installs per
campaign token; there is no in-app read. The digest line says "Android and web
only".

## Digest and privacy

`formatDigest` shows "Which link brought new runners" (this month, last month,
all time) when the field is present. `public/privacy.html` carries the line.

## Play Console

Nothing leaves the device but an anonymous monthly increment, which reads as
not collected under Play's Data safety definitions. The maintainer confirms that
reading before the release; it is the one store declaration this touches.

## Still to prove

CI cannot run these; do them on the internal track with a **release** build:
the plugin compiles; an install through `/get?src=share-route` reads
`share_card`; a direct install reads `none`; the plugin answers in release (R8);
the merged manifest has the library's permission and `<queries>` entry; the
Play Console series for watch installs are unchanged. A Play store release is
needed for counts to start on Android.
