# Share card: a card that leads somewhere (Level A built, Level B approved, in progress)

Status: **Level A is built** (2026-12-18: the address on every card, the caption
link on its own line; see `docs/share-card.md`). Level B
is **implemented** as a hybrid (2026-12), dark until `app_config.share_links` is
flipped; the production check is listed under "Unverified from the repo". Related: `docs/share-card.md` (the card), `docs/store-redirect.md`
(`/get`), `docs/link-source.md` (counting what a link brought), `docs/social.md`
("Growth review").

## The problem

The card image carries no address. The only link is in the share **text**
(`shareCard.shareText`, "Tracked with Running Coach. Get it at:
https://run.camboulive.solutions/get?src=share-<style>", `shareLink()` in
`src/share/shareImage.ts`), and many targets drop text that travels with an
image: Instagram and Facebook stories always, several chat apps on one platform
or the other. A card forwarded a second time (save image, send again) has lost
it for certain. So the share builder's output today names the app
("Running Coach" next to the brand mark) and nothing else: a viewer who wants
it has to search a store for a generic name.

What each style prints at the bottom today (`src/share/drawCard.ts`, card space
360 x 640, exported at `EXPORT_SCALE = 3`, so 1080 x 1920):

| Style | Bottom row |
| --- | --- |
| route | footer line at y 616, 11 px muted: `shareCard.footerStores` "Tracked with Running Coach · free on iPhone and Android" (`cardView.ts`); device tag right |
| number | brand mark + "Running Coach" at y 604; device tag right |
| week | brand mark + `shareCard.week.footer` "My plan, built by Running Coach" at y 615; device tag right |

## Level A: the address on the image (built)

Every style prints `run.camboulive.solutions/get` (`SHARE_ADDRESS`, pinned to
`WEB_APP_ORIGIN`'s host by a test) on its own line at y 622: untranslated, no
`src` (a typed visit files as `none` in "Store link scans", so `none` is now
mostly people typing the address off a card), nothing per run, drawn whole
(shrunk, never clipped). The caption is the text line, then the `/get?src=share-<style>`
link alone on the next line. Layout and wording:
`docs/share-card.md`. Tests: `drawCard.test.ts` (address on every style, below
and clear of the cheers pill and footer, en/fr/es), `shareImage.test.ts`
(two-line text). Not done from this
design: the digest label change (the `none` line is not relabelled) and the
`docs/product-metrics.md` note. Unverified: the reply-bar check on a real
Instagram or WhatsApp story; the address sits at y 600+ of 640, inside the
bottom ~8%.

A QR code was considered and rejected: it cannot be scanned where the card is
seen and costs the card's design. If ever added it must encode the per-style
constant only.

## Level B: a public page per shared card (hybrid)

Status: **implemented 2026-12** (security review applied). Still to do after
merge: the opus security review of the built code, the manual production check
below, then flip the switch.
A link such as `https://run.camboulive.solutions/c/<token>` that previews as the
card in a chat app and opens a page drawing the card, with the store buttons.

It fixes the **link-only** share (a link sent alone previews as the card, not
the homepage). It does not fix the problem above: image + link together show
the image, and stories drop the caption. A second way to share; Level A stays.

### The hybrid

The page is **drawn, not stored**: we keep the card's parameters, as
previewed, and the visitor's browser draws them with `drawCard` (one renderer,
nothing to drift). The **chat preview** is the PNG the runner's phone already
rendered, uploaded once on the tap and served as `og:image` for **30 days**;
after that the image URL answers a generic image, and the page still draws the
card. The **page never expires**: it lives until the runner stops sharing it
(per card or all at once), deletes the run, or deletes the account. A visitor
writes nothing but a report.

### What is stored: `PublicCard` v1

`src/share/publicCard.ts`: `toPublicCard(view, input, locale)` and
`fromPublicCard(card, t, locale): CardView`.

```ts
type PublicCard = { v: 1; locale: "en" | "fr" | "es"; source: string | null; cheers: Line | null } & (
  | { style: "route"; model: RouteModel; date: string /* YYYY-MM-DD */; footer: Line; showRoute: boolean;
      shape: { paths: XY[][] } | null }
  | { style: "number"; model: NumberModel; date: string /* YYYY-MM-DD */ }
  | { style: "week"; model: PublicWeekModel; runFigure: string; runLine: string });
// PublicWeekModel: WeekModel with days: {state, isRunDay}[], runDay: {weekday} only,
// and header.title replaced by header.editionId (race) | absent.
```

- **The route is paths only.** `toPublicCard` re-clips `routeShape`'s paths
  outside each circle at `maskRadiusPx + ROUTE_STROKE / 2`, so no stroke or
  round cap reaches into a circle, then rounds to 0.1 card px. `start`,
  `finish` and `maskRadiusPx` are **not stored**: they would give the offset
  centres and, with the radius in metres known (`MASK_M` + offset), the scale.
  The page draws with `drawRoutePaths` (a pre-clipped variant of
  `drawRouteLine`: box clip only, no circle clip); `fromPublicCard` hands it
  `{paths, preclipped: true}`, which `drawCard` dispatches on. The builder's PNG is
  unchanged. What remains is what the PNG already shows: a line in a box, with
  two gaps. A race's card has no circles (`docs/share-card.md`, "A race is
  drawn whole"): its paths are stored as drawn, start and finish included.
- **Dropped** since nothing needs them: `keptM`, `keptPoints`, `masked`,
  `WeekDay.date`, `dayLabels` (derived from the runner's locale on the page),
  and the week model's `stats` (`runFigure`/`runLine` carry what is drawn).
  `routeShape` already widens its own clip by half a stroke, so for a real
  trace the re-clip is a no-op kept as a second wall; its test aims lines at
  the circles. A card whose route is empty after the clip stores
  `showRoute: false` and no shape. A pace slower than 99:59 /km is not shown on
  any card (a typo or a stroll, and past the pace format).
- **Text is keys + vars, resolved in the runner's locale on the visitor's
  device.** The model is already `Line`s, and it keeps what an account can
  host indefinitely narrow: every key matches an allowlist, so no card holds
  prose of the runner's choosing. Cost: a wording fix to a `shareCard.*` key
  shows on old pages, and a removed key would draw raw, so a test fails when
  an allowlisted key is missing from en/fr/es. The page loads the runner's
  bundle without switching the visitor's (`loadLocaleBundle` +
  `i18n.getFixedT(locale)`, new in `src/i18n/index.ts`), and formats `date`
  and day names with that locale's tag (locale-taking variants of `fmt.sht`
  and `dayName`).
- **Normalised at publish** (functional fixes): `runDay: {today: true}` is
  stored as its weekday (a page read next week must not say "Today"); an
  unknown `activity` or run type is mapped to `other` / `OTHER` in
  `cardModel` before the key is built (the builder's PNG printed the raw key);
  the race title is not stored, only the catalogue `editionId`. `c` adds
  `header.title` to the card it serves (`servedCard`); a stored card with a
  `title` is `invalid`.
- **Styling is today's**: a redesign restyles old pages; a breaking
  `CardView` change ships an upgrade in `fromPublicCard` (`v`), and committed
  v1 fixtures must keep drawing. Fonts: `loadCardFonts()` before the first
  draw.

### Validation, server-side

`supabase/functions/_shared/shareCard.ts` (shared by Deno and Vitest):
`validatePublicCard(json)` **rebuilds** the card field by field (input is never
passed through) or answers `invalid`. The client runs it before sending.

- Body ≤ 64 KB, card JSON ≤ 48 KB compact (this binds before the point cap:
  4000 points is ~56 KB). The column check is **64 KB of `card::text`**, jsonb's
  spaced form (up to ~1.25x the compact bytes), so an accepted card never
  fails the insert (`shareCardFunctions.test.ts` pins the densest shapes). `v`, `locale`, `style`, day state, `unit` (`km`, `/km`,
  `bpm`, `m`) are enums.
- **Keys**: `shareCard.head.run.r[1-6]`, `shareCard.head.pb.p[1-3]`, the named
  `shareCard.*` leaves the model emits, `shareCard.activity.<bike|elliptical|
  rower|other>` (the locales have no `swim`), `bestEfforts.dist.<1k|5k|10k|hm|fm>`,
  `common.phases.<enum>`, `common.types.<enum>`. Vars: `count` only on the
  cheers key, an integer 1 to `CHEERS_MAX`; `delta` only on
  `shareCard.number.faster`, `^\d{1,2} s$` or a duration.
- **Per-field figures**: duration `^\d{1,3}(:\d\d){1,2}$|^--(:--)?$`; km
  `^\d{1,4}([.,]\d)?$`; pace `^\d{1,2}:\d\d$|^--:--$`; elevation
  `^\+\d{1,5}$`; heart rate `^\d{2,3}$`; `runFigure` a duration or
  `<km> km`; `runLine` figures with their units joined by ` · `, ≤ 64, empty
  for an indoor session with nothing past its time. Each stat's label fixes its
  format and its one unit (`time` has none). Unknown fields anywhere are
  `invalid`, not dropped.
- **Dates**: `date` `^\d{4}-\d{2}-\d{2}$`, a real date.
- **`source`**: an allowlisted brand (`Garmin`, `COROS`, `Suunto`, `Polar`,
  `Apple Watch`); only Garmin keeps its model, because its licence requires
  "Garmin [device model]" on anything derived from its data: a series word from
  a fixed list (Forerunner, Fenix, Edge, Connect, ...), then at most two tokens,
  each `^\d{1,4}[A-Za-z]?$` or from a fixed edition list (Pro, Solar, ...).
  Anything else for Garmin degrades to `Garmin` (no prose, no 5-digit run); other
  brands are brand-only; anything else is null. One definition, `normalizeSource`,
  on both ends.
- **Race title**: `editionId` ≤ 64 chars of `[A-Za-z0-9_-]`. `share-card-publish`
  keeps it only when the edition and its race are `verified` rows (else the card
  stores `editionId: null`, `withVerifiedEdition`). `c` serves **only the
  rebuilt `title`** (verified rows, a port of `editionLabel`, parity-tested),
  never the raw `editionId` (the key stays, null), else no title. No runner
  text reaches the page through it.
- **Any figure or free-form string** (never a key, whose dots are its shape)
  is NFKC-normalised (a fullwidth `．` folds to `.`) and lowercased before the URL checks
  (`://`, `www.`, `@`, `\.\p{L}{2,}`), and rejects control and bidi
  override/isolate characters and `<`, `>`. With the rules above, these are a
  second wall.
- **Numbers** finite and ranged (`weekN`, `weekM` 1-60; `done`, `planned`
  0-21; `weekKm` 0-2000; `daysToGo` 0-1000; `block` 1-200; `weekday` 0-6).
  **Route**: ≤ 64 paths of ≥ 2 points, ≤ 4000 points, inside `ROUTE_BOX` ± the
  stroke. `toPublicCard` keeps the longest paths within 64 and 2800 points
  (the 48 KB cap binds first), so a trace with many GPS gaps still publishes.
  `validatePublicCard` answers `{ok: true, card}` | `{ok: false, reason}`
  (the reason is for logs); the rebuilt card is in a fixed key order, which is
  what `card_hash` hashes.

### The token: server-minted

`share-card-publish` mints 128 random bits, base64url, 22 chars
(`SHARE_CARD_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/`, pinned to the SQL check;
`parseCardToken` is case-sensitive, never lowercased). The phone no longer
needs to mint it: the parameters land in one small request (~300 ms), and a
phone-minted token offline would hand out a URL that never comes to exist.
Nobody can choose a token (the race-group lesson), so tombstones aren't a
reclaim defence; they stay so the primary key rules out reuse even through a
bug, and removed rows count toward the daily cap.

### Tables (`supabase migration new share_cards`)

- `share_cards (token text pk check (token ~ '^[A-Za-z0-9_-]{22}$'), user_id
  uuid null references auth.users on delete set null, run_id text null, style
  text check in ('route','number','week'), card jsonb null, card_hash text
  null, created_at, image_expires_at timestamptz null, revoked_at timestamptz
  null)`, checks `(revoked_at is null) = (card is not null)` and `(revoked_at
  is not null or user_id is not null)`.
- `share_card_images (token pk references share_cards, png bytea check
  (octet_length ≤ 512 KB), sha256 text, uploaded_at)`. **Postgres, not
  Storage**: the project uses no Storage, Storage has no lifecycle rules, and
  its objects can't be deleted from SQL. The export is ~175 KB.
- **A live image** means an image row exists **and** `image_expires_at >
  now()` and the card is not revoked; every reader (the `.png` route, the
  publish dedupe) uses that one definition.
- **Tombstone by update, never delete.** A `before update` trigger: when
  `revoked_at` is set or `user_id` goes null, it nulls `card`, `card_hash`,
  `run_id`, `image_expires_at`, sets `revoked_at`, and deletes the image row;
  on a row already revoked it **raises** for any change except `user_id`
  going null (the FK's `set null` when a tombstone's account is deleted). A
  `before delete` trigger raises; no role has `delete`. So **account deletion
  tombstones every card with no change to `delete_my_account`**, and a
  dashboard delete too.
  A live row also refuses a change of `token`, `style` or owner. Built in
  `20261218192052_share_cards.sql`; a card over 64 KB of `card::text` is refused by a check.
- **The caps live in the database** (a count-then-insert across requests is
  racy): a `before insert` trigger on `share_cards` takes
  `pg_advisory_xact_lock(hashtext(user_id))`, then counts the user's cards
  created in the last day (`RC001`, `day`) and live (`RC002`, `total`); one on
  `share_card_images` refuses a card that is not live (`RC004`, `invalid`; a
  `for share` lock on the card row also orders it against a revoke) and takes a
  global lock to count the day's images (`RC003`, `global`). The functions keep
  their count reads as a fast path and map these errcodes. Scratch-Postgres
  check: 40 concurrent inserts end at exactly 20 rows, 40 concurrent images
  stop at 2000.
- **The publish dedupe** filters `revoked_at is null`.
- **Report rows**: `c` files `race_reports (reason = 'share_page', note =
  token)` and dedupes only against rows with `reporter_id is null`; the client
  insert policy on `race_reports` refuses `reason = 'share_page'`, so a signed-in
  user can't pre-file a row to silence a report.
- RLS everywhere. Owner `select (token, run_id, style, created_at,
  image_expires_at, revoked_at)` on own rows; **no client write**, so
  validation can't be bypassed. `share_card_images` and `share_card_opens` are
  service-role-only (`revoke all ... from anon, authenticated`).
- **Explicit `service_role` grants** (listed for `serviceRoleGrants.test.ts`):
  `share_cards` select, insert, update; `share_card_images` select, insert,
  delete; `share_card_opens` select, insert, update; `app_config` select;
  `race_reports` select, insert; `races`, `race_editions` select (already
  granted); execute on `purge_share_card_images()` and on
  `share_card_open_count(outcome)`, an atomic bump of the weekly opens row that
  `c` calls (a supabase-js upsert cannot increment).
- `app_config.share_links boolean default false` (added to the column-level
  select grant for `anon` and `authenticated`): the client shows the button
  only when on; when off, publish answers `off` and **`c` serves the generic
  image for every token** (the kill switch for image abuse).
- **Staged rollout through the feature flags** (`src/features.ts`):
  `"share_links"` in `profiles.features` turns it on for one account; the
  global switch is `app_config.share_links`, never `enabled_features`, which no
  server check reads (so the client ignores it too). The server admits publish and image upload when `app_config.share_links`
  **or** the caller's `profiles.features` holds it, and `c` serves a stored
  `.png` when the switch is on **or the card owner's** `profiles.features` holds
  it (a missing column reads as no flag). **A flagged account stays outside
  the kill switch** (flipping `share_links` off does not stop it: remove the
  flag). The order: flag the maintainer's account, publish, curl and unfurl,
  then flip the global switch.
- **30-day purge, no new secret**: `purge_share_card_images()` (invoker,
  `search_path = ''`, service-role-only) deletes image rows past expiry, of a revoked card, or with no expiry an hour after upload (an upload that never completed), at most 1000 a call; the job runs hourly at
  :17. The
  migration runs `create extension if not exists pg_cron with schema
  pg_catalog` and `cron.schedule` by name (re-running updates). The publish
  function also calls it opportunistically. `c` never serves an expired image
  whatever the purge did, so 30 days is exact for visitors.
- **Purge alarm**: `c` (on a `.png` read) and publish (on its purge) log a
  `share_card_images_stale` line when they meet an image row more than a day
  past expiry, and `scripts/log-scan.sql` alarms on it (`docs/monitoring.md`).
  Log-scan reads only logs, so a day with no traffic can't alarm; nobody is
  served on such a day.
- `db-backup.yml` gains `--exclude-table-data=public.share_card_images`.
- **Restore** (`docs/backups.md`, "Before a restored database serves any app
  traffic"): add `update public.share_cards set revoked_at = now() where
  revoked_at is null;` (a snapshot would bring back cards runners stopped
  sharing after it; runners re-share), and re-run the `cron.schedule` call,
  since the dumps don't carry the `cron` schema.

### Writing it: `share-card-publish` (JWT)

- Requests are JSON `{action: "publish" | "remove" | "remove_run" | "remove_all", ...}`
  (the image is the raw `image/png` POST). **`publish {runId, card}`** → `{status: "ok", token}` | `limit` (`which:
  "day" | "total" | "global"`) | `invalid` | `off`. Caps: **20 created per
  user per rolling day, tombstones included; 1000 live per user**. An
  identical live card (same run, same `card_hash`, `revoked_at is null`) **with a live
  image** answers its token, so re-taps don't sprawl pages that never expire.
- **`image`** (raw `image/png` body, token in an `x-card-token` header, which
  is in the CORS allow-headers): owner only, **once per token, within 10
  minutes of publish**; a retry with the same bytes (same sha-256) answers
  `ok`. **Global cap** of 2000 images a day across all users (`limit`
  `global`). The 512 KB cap is enforced while streaming. Header parsing, then the
  IDAT stream is concatenated and inflated with `DecompressionStream("deflate")`
  (Deno and Node): it must be **exactly** `1920 * (1 + 1080 * bpp)` bytes (bpp 3
  or 4 by colour type) with a valid filter byte (0 to 4) at each row start, and
  inflation aborts once the output passes that size (a zip bomb costs one image
  of memory). Text or HTML in an IDAT is refused. Structure:
  signature; `IHDR` first, length 13, exactly 1080 x 1920, bit depth 8, colour
  type 2 or 6, no interlace; ancillary chunks allowed only from `sRGB`,
  `iCCP`, `gAMA`, `cHRM`, `pHYs`, `iDOT`; reject `acTL`/`fcTL`/`fdAT`
  (animation), `tEXt`/`zTXt`/`iTXt`/`eXIf`, and any byte after `IEND`. Tested
  against real exports from Chrome, Android WebView and WKWebView (committed
  fixtures). Sets `image_expires_at = now() + 30 days`.
- **`remove {token}`, `remove_run {runId}`, `remove_all`**: tombstone.
- Any database error (incl. deploying before the migration) is a 503, never a
  false `limit`.

**On the tap, never ahead of it.** The export is prepared early
(`docs/share-card.md`, "Speed"), but nothing leaves the phone until the one **Share**
button is tapped with the **Add a link** switch on (the default): publish, then
upload the prepared PNG, then the OS sheet carries the image and the card's URL.
**Native**: the sheet opens when the upload lands or 1.5 s after the token,
whichever is first (`publishCardLink`, `src/share/shareLinkPublish.ts`).
**Web**: the upload runs in the background, because awaiting it would outlive
the tap's transient activation; if the publish itself lapsed it
(`navigator.userActivation`), the builder says "Your link is ready. Tap Share to
send it." and the next tap shares the cached URL with nothing awaited. One URL
per card as drawn (the builder's `prepKey`): sharing it again reuses the URL,
changing the card publishes a new page. There is no Copy link button; the OS
sheet offers Copy. A failed publish still shares the image, with the store link
and an amber notice. An unfurler that fetches
before the image lands caches the generic image; the page is already whole. A
failed upload retries once, then the page lives on with the generic preview.
A failed **publish** shows an inline amber notice and shares nothing (sending
`/get` instead would hand out the homepage when the runner asked for their
card).

### What serves the head and the page

Unfurlers run no JavaScript; `/c/<token>` needs a per-URL `og:image`. No
user-agent sniffing: every client gets the same bytes.

| Option | Verdict |
| --- | --- |
| **Edge function `c` behind `/c/*`, returning the built SPA page with its head swapped** | **Chosen.** One answer for unfurlers and humans; the HTML depends on the token alone and carries no user text. |
| Function answers a head-only page that loads the app | Rejected: it still needs the current asset hashes, and a redirect or meta refresh sends some unfurlers to the homepage. |
| CloudFront Function → static `card.html` (`/watch/*`'s pattern) | The **fallback**: no origin, every card previews generically. |
| Lambda@Edge; per-card files in the site bucket | Rejected: a new IAM role; client writes to a bucket `deploy.yml --delete` prunes. |

**Template.** `npm run build` gains `scripts/card-page.mjs` (the
`watch-page.mjs` pattern: exactly-once swaps or the build fails) writing
`dist/card.html`: `index.html` with a generic title, `noindex, nofollow`,
`no-referrer`, no canonical/`og:url`/JSON-LD, and a sentinel `<meta
name="rc-page" content="card">`. `release.yml` `rm`s it with the other
web-only files.

**The function `c`** (`verify_jwt = false`, commented in `config.toml` like
`live-watch`; pure half in the shared core; `SITE_ORIGIN` a constant pinned by
a test, never read from the request):

- `GET /c/<token>`: **no database read.** Fetches `SITE_ORIGIN/card.html`
  (CloudFront's copy of the current deploy; no in-isolate cache, which could
  point at asset hashes a deploy just removed). For a well-formed token,
  `cardPageHtml(template, token)` sets `og:image` and `twitter:image`
  (exactly once each) to `SITE_ORIGIN/c/<token>.png`, 1080 x 1920; a
  malformed token gets the template unchanged. Always 200, `Cache-Control:
  public, max-age=0, s-maxage=60`, `X-Robots-Tag: noindex, nofollow`, and the
  `x-rc-html: 1` marker. A template without the sentinel (deploy gap) is
  served unchanged. **No rate limit** on this path (it is edge-cached and
  touches nothing).
- `GET /c/<token>.png`: the stored PNG when the switch is on and the image is
  live (`s-maxage=60`); **otherwise the generic image's bytes** (fetched from
  `SITE_ORIGIN/og-image.png`) with `no-store`, so dead, unknown, expired and
  not-yet-uploaded all answer alike and nothing turns into `index.html`.
- `POST /c {t, open?}`, called direct on `supabase.co` with the anon key like
  `group-invite` (token in no URL log, every open reaches the counter): `200
  {status: "ok", card}` (title rebuilt from the verified catalogue) |
  `{status: "gone"}`, `no-store`; `503` on a database error (the race-group
  rule: a dead link and a broken server read differently).
- **`POST /c {t, report: true}`**: inserts `race_reports (reason =
  'share_page', note = token)` **only when the token is live, at most once
  per token per UTC day** (the table has no token column: the dedupe reads
  `note = token` since midnight UTC), and logs a `share_card_report` line that
  `scripts/log-scan.sql` alarms on (log-scan over email: it keeps SES
  credentials out of a public function). Always `202`.
- Per-IP limit (`live-watch`'s code) on the POSTs and `.png`: 60/min reads,
  5/min reports, `429`. A malformed token skips the database.

**Takedown** (maintainer, after a report): view the image at
`/c/<token>.png` (or `select encode(png, 'base64') from
public.share_card_images where token = '<t>'`), then `update
public.share_cards set revoked_at = now() where token = '<t>';`. Documented in
`docs/monitoring.md` next to the alarm.

**Supabase serves a function's `text/html` as `text/plain` on
`*.supabase.co`** (a platform limit). The fix rides the existing CloudFront
Function: `watch-page.js` also handles `viewer-response` (branching on
`event.context.eventType`) and, on `/c/*`, sets `content-type: text/html;
charset=utf-8` when the origin sent `x-rc-html: 1`, then drops the marker.
Reusing it matters: the Terraform role's `ManageWatchPageFunction` statement
is pinned to that function's ARN, and widening it is a workstation apply
(`DenySelfModification`). `src/marketing/watchPage.test.ts` gains the
viewer-response cases (marked and unmarked).

**Infra** (`infra/site.tf`, applied on merge): one `ordered_cache_behavior`
`/c/*`, **appended after the existing ones**, → `supabase-functions`,
`CachingOptimized` (path only: no query, cookie or header reaches
`supabase.co`), the security headers policy, and `watch_page` on
`viewer-response`. No new resource, no IAM change.

**Deploy ordering** (all unordered on merge): behaviour before function → 404
→ `index.html`; function before `card.html` → template served unchanged,
header noindex; function before migration → generic image, 503 reads.
**Nobody holds a `/c/` link until `app_config.share_links` is flipped by hand
after merge**: first `curl -sI /c/AAAAAAAAAAAAAAAAAAAAAA` must show
`text/html`, `X-Robots-Tag`, and a CSP of exactly `frame-ancestors 'none'`;
then one real card unfurls in WhatsApp and iMessage. If the content type can't
be fixed, the switch stays off and the static fallback ships instead.

### What the page shows

`main.tsx` branches on `parseCardToken(location.pathname)` before `<App/>`
like `/watch/` and `/join/` (lazy `src/card/PublicCard.tsx`,
`ChunkLoadBoundary`, folded out by `VITE_NATIVE_BUILD`, plain `fetch`; the
chunk imports no `src/supabase.ts`, though the shared entry may). Exactly the card: a canvas drawn from
`fromPublicCard(card, cardT, card.locale)` at the device pixel ratio,
`role="img"` with the builder's aria label, "Made with Running Coach", store
and web buttons through `/get?src=share-page-<play|ios|web>&to=<target>` (`share-*`
already files as `share_card`; a `card-page-*` slug would count as a flyer), and "Report this card". No name, map, other run or
live link. Dead: one "This card is no longer shared" page with the store
buttons. `noindex` and `no-referrer` while mounted, `Disallow: /c/` in
`robots.txt` (`robots.test.ts`), `scrubUrl` redacts `/c/<token>`, no
analytics (the `/join/` stance). PR previews can't serve `/c/`: test with
`npm run dev`. The page reads `POST /c` (`src/card/fetchCard.ts`), strips the `header.title` `c` adds so the validator accepts the card, then puts it back only if it is a clean string (`isCleanString`, ≤ 160). The alt text is `cardSummary` (shared with the builder) in the runner's language. Page strings live in `cardPage.*` (en/fr/es), in the visitor's language. Parameters reach the DOM only as React text in the aria label:
never `dangerouslySetInnerHTML`, never an `href` or `src`.

### Stopping it

- **Per card**: run detail "Shared as a link" (style, date), Copy link and
  Remove (`ModalOverlay` + `ConfirmButtons`).
- **All at once**: Settings → Account → "Shared run cards (n)", a sub-page
  with each card and Remove all.
- **With the run**: `deleteRun` calls `remove_run` best effort; a call that
  fails is **persisted** (`rc_card_removals` in localStorage: `{userId,
  runIds}`, cleared on sign-out like the offline mirror) and the sweep drains
  it with **no age floor**. The sweep (`useCardSweep`) then removes own live
  cards over 24 h old whose `run_id` is gone from the runs (covers another
  device). Its run ids come from the **store cache** (`db.get(RUNS)`,
  authoritative after the reconcile), never hub state, which can lag it, and an
  absent list is unknown, never empty. The 24 h floor counts the **card's
  age**, not how long a run stayed unsynced on another device: a run that
  stays unsynced past a day on a second device can lose its card to this
  sweep. It waits for the hub's own load (`loading` false) and the reconcile,
  and runs on reconcile, foreground and `online`, at most every 30 min once
  clean and every 5 min after a failure.
- **With the account**: the trigger. **Never by time**: only the image ends.
- **Not recallable**: previews already in chats and unfurler caches, and the
  edge cache for ≤ 60 s. The confirm says "Previews already sent stay in those
  chats."
- **Later, not v1: refreshing the preview.** The owner could read their own
  `card` (a column grant), redraw the PNG from it and upload again on an
  explicit "Refresh preview" or re-share, renewing 30 days; `image` would then
  accept an owner's upload whenever the image has expired. Never a visitor.

### Threat model

- **The link is a capability**: one card the runner chose to send. 128 bits;
  every dead token answers alike; a malformed one skips the lookup.
- **Stored XSS via parameters**: the HTML carries only a regex-checked token
  and a constant origin; parameters reach canvas `fillText` (not a markup
  sink) and React text. Tests plant `<img onerror>`, `javascript:`, bidi
  overrides, oversize and extra fields.
- **Content on our domain, indefinitely**: no free text is stored. Keys are
  allowlisted, figures and dates have per-field formats, `source` is a known
  brand (Garmin with a constrained model), and the race title comes from the verified catalogue. A runner can
  still publish false figures about their own run, as with an image. Report,
  then the takedown SQL.
- **Hosting abuse via the PNG** (arbitrary pixels: the largest risk, and why
  the image expires): 30 days, ≤ 512 KB, strict chunk rules, once per token
  within 10 minutes, 20 a day and 1000 live per account, 2000 a day overall,
  `image/png` + `nosniff`, Report, and the switch.
- **The route**: no circle centre, radius or scale is stored, and the paths
  stop a half-stroke outside the circles, so the stored shape is a subset of
  the PNG's line. Its two gaps still mark roughly where start and finish
  were, as in the PNG.
- **A masked route from home, up indefinitely.** The image share already
  shows it; the page adds a URL with no end. The **Add a link** switch's hint on a
  route card with the route on says "Anyone with the link can see this card
  until you remove it. Start and finish are hidden, but the route can still
  show your area." (the route switch sits right above); a race's whole
  course, "It shows the whole course, start and finish included."; other cards,
  the first sentence; and when heart rate is on, "It shows your heart rate."
  is added. Run detail shows "Shared as a link" for as long as it is.
- **New public door, no ids or coordinates**: security review (opus) before
  merge. CLAUDE.md's "two doors" paragraph is replaced by:

  > - **Runner data crosses users through four doors only.** Live sharing
  >   (`live-watch` behind `/watch/<token>` and the follow list at `/watch/`:
  >   the run in progress while it is shared; `live-cheer`: a visitor's cheer,
  >   a count only; `docs/live-sharing.md`, `docs/cheers.md`). The race field
  >   (`race_field()`: nothing until 3 others joined, no ids). The race group
  >   (`race_group()` for members, `race_group_preview()` behind the
  >   `group-invite` function for a link holder: public names and opted-in
  >   goals of people who joined by link, no ids). A shared card (`c` behind
  >   `/c/<token>`: one card's parameters, validated and rebuilt server-side,
  >   no free text, and its 30-day preview image; no ids, no run, no
  >   coordinates; `docs/share-link.md`). Memberships,
  >   `profiles.public_name` and published cards are server-side consent,
  >   never in the blob. Widening any is a design change with its own security
  >   review: `docs/race-field.md`, `docs/race-group.md`.

### Metrics (aggregate only)

- No publish counter: `admin_metrics()` aggregates `share_cards` (created in
  the 7 completed UTC days by style, live, removed, live images). The link
  hand-off stays out of `share_card_counts`: a daily `n = 1` beside
  `share_cards.created_at` would tie that visit's pre-selected/chosen values
  to the account (`docs/telemetry.md`, "A counter raised at a moment the
  account's own data also dates").
- `share_card_opens (week, outcome in ('ok','gone'), n)`: **weekly** like
  `race_group_opens` (an open is a visitor's act, not dated in the runner's
  data), well-formed tokens, no bots. Listed in `docs/telemetry.md`.

### Privacy page text (`public/privacy.html`, new section)

"**Sharing a run card as a link.** If you choose *Share as a link*, we keep
what the card says (its figures, labels, the date, and the route line as drawn
on it, start and finish hidden), never the run itself, its location data or
your name, so the link can draw the card. We also keep the card's image for 30
days so chat apps can show it as the link's preview; after that the preview is
a general one and the link still shows the card. Anyone with the link can see
the card until you stop sharing it, from the run or from Settings → Account →
Shared run cards; deleting the run or your account stops it too. Previews that
chat apps already made stay in those chats. A removed card's words can remain
in our encrypted backups for up to 30 days, and in our database provider's
own backups for their retention period."

### Copy (en; fr `tu`, es `tú`, no em dashes)

**Add a link**; "Creating link…"; "Your link is ready. Tap Share to send it."; "Couldn't create the link. Check your
connection and try again."; "You've made 20 links today. Try again tomorrow."
/ "You have 1000 shared cards. Remove some in Settings → Account." / "Links
are busy today. Try again tomorrow."; "It shows your heart rate."; "Shared as
a link"; "Stop sharing this card? The link will say it's no longer shared.
Previews already sent stay in those chats."; "Shared run cards", "Remove
all"; "Made with Running Coach", "Report this card", "Thanks, we'll take a
look.", "This card is no longer shared".

### Unverified from the repo

Check in production after merge, before flipping `share_links`: put
`share_links` in the maintainer account's `profiles.features`, publish a card,
curl and unfurl it, and only then flip the global switch. `/c/<token>` and
`/c/<token>.png` answer `text/html` and `image/png` through CloudFront, the
preview unfurls in WhatsApp, iMessage and Telegram, the cron job
`purge-share-card-images` exists, and Remove, delete run and delete account each
turn the page into "no longer shared".

- Supabase's `text/html` rewrite, and whether a `viewer-response` function may
  set `content-type` (and its order with the headers policy): provable only in
  production, since Terraform applies on merge. Hence the switch.
- Whether the migration role may create `pg_cron` (no extension precedent
  here); the PR's Supabase Preview branch runs the migration first.
- How WhatsApp and others crop a 9:16 `og:image` (likely a square thumbnail
  of the card's centre); a 1200 x 630 crop is a later option.
- Supabase's own backups and PITR keep data for their own retention, on top
  of ours (hence the privacy text and the restore step).

### Work packages (one PR; each leaves lint, typecheck and tests green)

1. **Core and serializer**: create `supabase/functions/_shared/shareCard.ts`
   (token, allowlist, per-field rules, brand list, `validatePublicCard`, PNG
   chunk check, `cardPageHtml`, edition-label port, rate helpers),
   `src/share/publicCard.ts` (re-clip, normalisation), `drawRoutePaths` in
   `src/share/drawCard.ts`; tests `publicCard.test.ts` (keys in en/fr/es,
   planted attacks rejected, `--`/`--:--`, "10.2 km", "12 s", v1 fixtures
   draw, PNG fixtures from Chrome, Android WebView and WKWebView accepted and
   crafted ones refused) and `publicCard.property.test.ts` (every generated
   `cardView` validates; `drawCard` on a recording context issues the same
   ops for a view and its round trip except the mask clip and the re-clipped
   path ends; the page's route pixels are a subset of the builder's, the
   `routeMask.pixel.test.ts` way); edit `src/i18n/index.ts`, `format.ts`
   (locale-taking date and day name).
2. **Migration**: tables, triggers, checks, RLS, grants,
   `app_config.share_links`, purge + `pg_cron`, `admin_metrics()`
   `share_page`; edit `db-backup.yml` and `docs/backups.md` (restore step and
   cron re-schedule). Green: `migrations`, `migrationConventions`,
   `serviceRoleGrants`.
3. **Edge functions**: `supabase/functions/share-card-publish/` and
   `supabase/functions/c/` (`index.ts`, `deno.json` each), `config.toml`,
   pure-half tests, digest section in `formatDigest`, `scripts/log-scan.sql`
   (report and stale lines) with `docs/monitoring.md` (alarm, takedown);
   `typecheck:all`.
4. **Infra**: `infra/site.tf` (`/c/*` appended, `viewer-response`
   association, comment), `infra/functions/watch-page.js` (response branch),
   `src/marketing/watchPage.test.ts`; `infra:validate`.
5. **Public page**: `src/card/PublicCard.tsx`, `src/card/fetchCard.ts`,
   `parseCardToken`, `scripts/card-page.mjs`; edit `src/main.tsx`,
   `src/telemetry/scrub.ts`, `public/robots.txt`, `robots.test.ts`,
   `package.json` (`build`), `release.yml`; component tests (live, dead, 503,
   report).
6. **In the app**: `src/share/shareLinkPublish.ts` (native wait, web
   no-wait); edit `ShareCardSheet.tsx`
   (Add a link switch, disclosure incl. heart rate, notices),
   `RunDetailModal`, `RunningCoach.tsx` (`deleteRun` hook, reconciled sweep);
   create `src/modals/settings/SharedCardsPage.tsx` from Account; tests.
7. **Copy and docs**: en/fr/es, `public/privacy.html`, `share-link.md`
   status, `share-card.md`, `telemetry.md`, `product-metrics.md`,
   `capacity.md` (caps), CLAUDE.md (four doors, docs index line). Then the
   opus security review; after merge, the manual check and the switch.

About 7 to 10 days and a review round.

## Recommendation

Level A is built (A1 + A2; no QR) and stays the main fix: the address is in
the pixels, so it survives every app and every re-share. Level B (hybrid) is
approved as the second way to share, for runners who send a link alone and to
give a share-card visitor a page worth landing on. Build it as one PR in the
order above, keep `app_config.share_links` off until the `/c/` content type and
one real unfurl are checked in production, then judge it by
`share_card_opens` and the `share_card` signup link count.
