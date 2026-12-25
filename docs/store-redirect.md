# Store redirect (flyer QR code)

One printed URL, `https://run.camboulive.solutions/get?src=<flyer>`, that sends
each phone to where it can install the app and counts the scan.

## Path

CloudFront behavior `/get` (`infra/site.tf`) → origin
`<ref>.supabase.co/functions/v1` → edge function `get`
(`supabase/functions/get/`, pure half in `_shared/storeRedirect.ts`), which
answers a `302`:

| User-Agent | Target |
| --- | --- |
| Android | Play listing, `&referrer=utm_source=<src>&utm_medium=qr` (Play Console → acquisition by campaign) |
| iPhone / iPod / old iPad | The App Store listing (with `pt`/`ct` campaign tags once `APP_STORE_PROVIDER_TOKEN` is set) |
| anything else | the web app, `?utm_source=<src>&utm_medium=qr` |

iPadOS 13+ Safari reports itself as a Mac, so iPads land on the web page, which
carries the store buttons anyway.

**The URL is printed, so it is permanent.** It stays on our own domain so the
backend behind it can change; never print a `supabase.co` address. The behavior
is uncached (`CachingDisabled`) because the answer depends on the User-Agent,
and the response is `no-store` for the same reason.

## Watch page taps

The public watch page's store and plan buttons go through the same function
(`docs/watch-cta.md`) with `src=watch-<placement>-<play|ios|web>` and an explicit
`to=play|ios|web` (unknown or absent = `auto`: route by device, so the flyers are
unchanged). For `watch-*` sources Play gets the page's own UTM tags on the listing URL
plus `referrer=utm_source=<src>&utm_medium=watch_page`, the one thing the app can read back
(`docs/link-source.md`), and the web target gets the same tags; `start=plan` is the
only param passed on, to the web target only. `platform` stays the visitor's device.

## Counting

Each counted scan is one `qr_scans` row: `created_at`, `platform`
(`ios`/`android`/`other`), `src` (lower-cased slug, max 40 chars, `none` when
absent). **No IP and no User-Agent are stored in `qr_scans`**, so nothing we
keep is personal data and no consent is involved (Supabase's own function logs
still see the request for their retention window). The `/get` behavior runs the
`watch-page` CloudFront Function to drop cookies before the origin request:
the domain's PostHog cookie carries the user id, and a custom origin request
policy would be a resource the CI apply role can't create.

`HEAD` requests, empty agents and known link-preview bots are redirected but not counted. The redirect never waits on
the insert (`EdgeRuntime.waitUntil`), and a failed one only logs. Counts are
approximate and can be inflated on purpose (no rate limit), which is why the
digest's per-source line shows only the top 20 `src` values. The table is
service-role only (RLS on, no policies).

The numbers arrive in the weekly digest (`admin_metrics()` → `qr`; see
`docs/product-metrics.md`) as this week's scans by platform and by `src`. Share
cards print `share-<style>` (`src/share/shareImage.ts`), so they show up there as
a source next to the flyers. For the funnel past the redirect, read installs per campaign in
Play Console and, once the provider token is set, App Store Connect.

## iOS campaign attribution

`IOS_URL` in `_shared/storeRedirect.ts` is the listing (`APP_STORE_URL` in
`src/constants.ts`; a test pins the two together). Installs per campaign show
up in App Store Connect once `APP_STORE_PROVIDER_TOKEN` is set (App Analytics →
Campaigns). Redeploying the function is enough; nothing printed changes.

## Making a flyer code

Use a distinct `src` per flyer or venue (`?src=gym-oct26`) and generate the QR
code from the full URL. Scan it with both platforms before printing.
