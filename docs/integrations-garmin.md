# Garmin Connect import

Fourth vendor-cloud import, on the seam Polar established (`docs/integrations-polar.md`)
and Suunto and COROS extended. It has a client `ImportProvider`
(`src/imports/providers/garmin.ts`), two edge functions holding every secret
(`garmin-import`, `garmin-webhook`), and service-role-only rows in the generic
`integration_connections` / `integration_staged_workouts` tables. **No migration
is needed.** Those tables are keyed by a free-text `provider`.

It is **not yet verified against a live account**. It stays dormant behind
`VITE_GARMIN_CLIENT_ID` (client) and `GARMIN_CLIENT_ID`/`GARMIN_CLIENT_SECRET`
(server), like every other cloud provider.

## Sources

Two facts below come from Garmin's own pages, read in December 2026:

- **The OAuth 2.0 PKCE specification**
  (`developerportal.garmin.com/sites/default/files/OAuth2PKCE.pdf`): the
  endpoints, token lifetimes, user id, deregistration and permissions.
- **The program overview** (`developer.garmin.com/gc-developer-program/overview/`):
  the tiers.

The brand rules come from the **API Brand Guidelines** PDF (v6.30.2025).

The push payload field names come from Garmin's Activity API specification as
third-party integrations quote it. The full spec is inside the Developer Portal,
which needs program access. Everything not yet confirmed against it is marked
`CALIBRATE` in the code.

## What Garmin does differently

**1. Data is pushed, never listed.** There is no "list my activities" call to
page through. Garmin POSTs each activity to our webhook once the watch syncs. The
**Starter** tier (the one new apps get) is **push only**. Ping/Pull is an
Enterprise option. So `garmin-webhook` is the data path, and `garmin-import`
only drains what it staged.

**2. Starter has no history.** The program overview lists "Historical Data: Not
included" for Starter and "1 month +" for Enterprise. The backfill call
(`/backfill/activityDetails`) is still made on connect, but it is best-effort:
a refusal is logged (`garmin-import backfill 403`) and ignored. User-facing copy
therefore promises new runs only, and points at the `.fit` export for older runs.
Never promise a history import while the app is on Starter. Set
`GARMIN_BACKFILL_DAYS` (default 30) once on Enterprise.

**3. Garmin signs nothing.** A push carries no signature. The webhook is
authenticated by a secret in the URL we register with Garmin (`?token=`,
compared in constant time). A forged request needs both that secret and the
victim's Garmin user id.

**4. Refresh tokens rotate.** The access token lasts 24 h and the refresh token
about 90 days. Every refresh returns a new refresh token, so `getFreshToken`
uses Suunto's compare-and-swap. `sync` refreshes opportunistically, so an active
user's grant never lapses. Push delivery does not depend on our token. The token
is only needed for deregistration and backfill.

**5. Disconnect must deregister.** The spec says `DELETE /user/registration`
**must** be called when the app offers its own disconnect. `disconnect` does it
before deleting the rows. In the other direction, Garmin sends
`deregistrations` when the user unlinks in Garmin Connect, and the webhook
deletes the rows.

**6. Users choose permissions on the consent screen.** If `ACTIVITY_EXPORT` is
not granted, `exchange` stores the row flagged `needs_reauth` and reports
not connected. A later `userPermissionsChange` push flips the flag either way.

**7. Attribution is a licence condition** (see the attribution section below).

## How it's wired

- **OAuth**: `makeCloudOauth` with `pkce: true` (required by Garmin) and an empty
  scope (Garmin's scope is fixed per app). Auth is at
  `connect.garmin.com/oauth2Confirm`; tokens come from
  `connectapi.garmin.com/di-oauth2-service/oauth/token`
  (`GARMIN_TOKEN_URL` overrides it). Return plumbing is shared:
  `garmin_import` state prefixes and the
  `solutions.camboulive.run://garmin-callback` deep link with its
  AndroidManifest filter.
- **`_shared/garmin/activity.mjs`** is the only place that knows Garmin's
  vocabulary. `normalizeActivity` turns a summary or details record into our
  staged shape: activity families sorted into run/walk, the compact trace
  `[lat,lng,tMs,alt]`, the HR series `[tMs,bpm]`, and the device label.
  `readNotification` sorts a push body into workouts, deregistrations and
  permission changes. Vitest covers it (`providers/garmin.test.ts`).
- **`garmin-webhook`** (public, `verify_jwt = false`) does the following:
  - It checks the token and maps `userId` to the connected app user.
  - Bodies over 32 MB answer 413. A push is read for at most 500 records, and
    an activity with more than 50,000 samples stages without its detail and imports without a map.
  - **Details upsert. A summary inserts only if nothing is staged**, so a
    summary arriving after its details never downgrades the row.
  - It always answers 200 for content problems, and 500 for its own failures
    (a database error), so Garmin redelivers; staging is idempotent. Input that
    could make a write fail on every redelivery is defused first: control
    characters are stripped from stored strings, every feed is capped at 500
    records, and user lookups go 100 ids at a time.
  - Each push also expires every user's staged rows older than 60 days, so a
    row staged as its link was being removed can't outlive the TTL. It logs
    counts only, never bodies, because a body is the user's location history.
- **`garmin-import`** (JWT) has these actions: `status`, `exchange` (tokens,
  user id, permissions, background backfill), `sync`, `ack` and `disconnect`.
  `sync` pages the staging by **keyset** (`after` = last `external_key`)
  because the client acks only after saving. It drops rows the client already
  has (`knownKeys`). It **holds a summary-only row for 2 h**, so a run whose
  details are a minute behind imports with its map. Staged rows expire after
  60 days.
- **Client** (`garminWorkoutToRun`) works like this:
  - It feeds the trace through the shared `activityToRun`, so **distance comes
    from the trace**: one definition app-wide.
  - The watch's own timer, average/max HR and barometric climb win over
    trace-derived ones, except a climb of 0 over a trace (no barometer
    reading), where the trace's climb stands. A run typed into Garmin Connect
    (`manual`) is credited to "Garmin Connect", not a device.
  - The date is on the watch's clock (`startTimeOffsetInSeconds`).
  - Treadmill runs (no trace) map from the summary plus the HR series.
  - The scan loop uses a deferred ack, a schema tripwire (a page of ≥3 records
    that all map to null is never acked), and the COROS backfill-continuation
    rule.

### Data we take and what we leave

Activity Details samples carry position, elevation, heart rate, speed,
cadence, power and temperature. We keep **position, elevation, time and heart
rate**, which is what the `Run`/route shape has a home for. We also keep the
summary's distance, duration, HR average/max and elevation gain. Cadence,
power, steps, calories, laps and temperature have no field today. Adding one
is a product decision, not an import detail. Laps would also give manual
pauses (`stats.pauses`). The **Activity Files** feed (the original `.fit`) is
not subscribed. Details JSON already has everything we store. If it's ever
wanted, the client's `parseFitFile` is ready, and the file arrives as a
callback URL to fetch with the user's token.

## Attribution (required before launch)

The API Brand Guidelines make **"Garmin [device model]"** attribution mandatory
on every view showing Garmin data:

- title displays, detail screens and history lists (a list may attribute once
  in its header)
- exports and share images
- **anything derived from it, including AI output**: the coach must say its
  advice draws on Garmin device data

Garmin may suspend access for non-compliance.

What is done: every imported run carries `device` (e.g. "Garmin Forerunner
965", or "Garmin" when unknown, built by `deviceLabel`; a run typed into Garmin Connect by hand has no device and reads "Garmin Connect") and the same text in
`notes`. `RunRow`, `RunDetailModal` and `RunReview` show it under the title;
the share card draws it on every style (`sourceTag`), and the public card page keeps "Garmin [model]" in a constrained shape (`normalizeSource`: a series word plus at most two figure or edition tokens, else "Garmin"); the coach footer adds
`coach.garminSource` whenever any run came from Garmin (`hasGarminData`); the
connection is labelled "Garmin Connect" in full.

## Known limits and accepted risks

- **The webhook secret rides in the URL** (`?token=`), because Garmin signs
  nothing and sends no custom header. Edge logs may record it, so anyone with
  log access to the project can read it. To rotate it, set a new
  `GARMIN_WEBHOOK_SECRET` and update the endpoint URLs in Garmin's portal at the
  same time. Pushes sent in between get a 403 and are lost.
- **A late details record can't upgrade an imported run.** A summary still
  without details after the 2 h grace window imports without a map. If the
  details arrive after that, the key is already in the log (`knownKeys`), so
  they are dropped. A run the user deleted can also come back if Garmin sends
  it again.
- **One Garmin account feeds one app user: the newest link wins.** `exchange`
  deletes any other user's Garmin connection and staged rows for the same
  Garmin user id, so a push never fans out to a second account. The older
  account sees Garmin as disconnected and can link again (taking it back).
- **Account deletion deregisters first** (`deregisterGarmin`, best effort),
  like Apple's grant revocation.
- **Token refresh**: `invalid_grant` (or a bare 400 that isn't `invalid_client`) flags a connection for reconnecting,
  and the flag is a compare-and-swap on the refresh token. `sync` refreshes
  once per scan, on its first page.

## CALIBRATE on the first live pass

1. Push body keys and record fields (`activityDetails`, `activities`,
   `samples[].startTimeInSeconds`, `latitudeInDegree`, …). If a live run imports
   with no map, read `garmin-webhook workouts=… skipped=…` first. A high
   `skipped` count means `normalizeActivity` is not recognising the records.
2. Whether `samples[].startTimeInSeconds` is epoch or an offset. Both are
   accepted.
3. The `deviceName` format (a slug like `forerunner965` is assumed).
4. The permissions response shape (a bare array is assumed).
5. Backfill: path, window cap (30-day chunks are sent) and the Starter refusal
   code.

## Activation (maintainer)

1. **Request access**: use the Starter request form linked from
   <https://developer.garmin.com/gc-developer-program/overview/> ("Request now",
   currently `garmin.com/en-US/forms/StarterGarminConnectDeveloperAccess/`).
   Use the business identity (company, privacy policy URL, app description).
   This is not the **Personal** tier, which is only for your own data. Once
   approved you get a **Garmin Developer Portal** login.
2. **Create the app** in the Developer Portal (the portal's own guides cover the
   exact screens):
   - Enable the **Activity API** and, inside it, **Activity Details**. Details
     have historically been opt-in per app. If they're missing, ask Garmin
     support, because without them runs import with no map or HR series.
   - Register the **redirect URL** `https://run.camboulive.solutions/`
     (trailing slash; it must equal `redirectUri()` in
     `src/imports/cloudOauth.ts`, byte for byte).
   - Note the **client id** (consumer key) and **client secret**.
   - Branding image (max 300×300): `https://run.camboulive.solutions/brand-300.png`
     (`public/brand-300.png`, the app icon resized from
     `store-assets/play-store-icon-512.png`).
3. **Generate a webhook secret**: `openssl rand -hex 32`.
4. **Configure push endpoints** in the portal's endpoint configuration, all on
   the same URL, each in **Push** mode:
   `https://<project-ref>.supabase.co/functions/v1/garmin-webhook?token=<secret>`
   - Activity Details
   - Activities (summaries)
   - Deregistrations
   - User Permissions Change
   Leave Activity Files off.
5. **Server secrets**:
   `supabase secrets set GARMIN_CLIENT_ID=… GARMIN_CLIENT_SECRET=… GARMIN_WEBHOOK_SECRET=…`
   Optional: `GARMIN_BACKFILL_DAYS` (Enterprise), `GARMIN_TOKEN_URL`.
6. **Client**: set the Actions repo **variable** (not a secret; the client id is
   public) `VITE_GARMIN_CLIENT_ID`. It's already wired into `deploy.yml`,
   `deploy-pr.yml`, `release.yml` and `android-pr.yml`.
7. **Deploy**: the functions deploy on merge to `main`. Set the secrets first.
   After the first deploy, curl the webhook with no token and expect `403`. A
   `401` means `verify_jwt = false` was ignored (see `supabase/config.toml`).
8. **Garmin's production review**: Garmin checks the integration and the
   attribution rules before lifting Starter's limits. Finish the attribution
   checklist above first.

## Announcing it

Existing runners learn about Garmin from one Home card (`GarminIntroCard`), not a
release note they may never read. It follows the slot rules (`Dashboard.tsx`,
last in the order, so anything more pressing goes first) and the one-time
signpost rules: `settings.garminIntroSeen`, absent = not shown yet, spent once
the card is really on screen (`useSeenOnScreen`). "Connect Garmin" opens
Settings → Integrations directly.

It shows only to accounts carrying the **`garmin_intro`** feature flag
(`profiles.features`, `docs/monetization.md` "Rollout by feature flag"), and
never while Garmin is dormant (`garminProvider.isAvailable()`) or connected.
A device that never checked asks the server once (`refreshCloudStatus`) and
drops the card if the account is already connected. The flag is client-side hiding, nothing more.

**Only flag accounts once a live connect and a synced run have been verified**
(see Verification): announcing an integration that fails on first use costs
the runners it was meant to bring back. Then flag every account created before
the integration shipped (2026-12-16):

```sql
update public.profiles p set features = array_append(p.features, 'garmin_intro')
from auth.users u
where u.id = p.id and u.created_at < '2026-12-16' and not 'garmin_intro' = any(p.features);
```

Undo with `array_remove(features, 'garmin_intro')`. Accounts created later meet
Garmin in Integrations, so they don't need the card. The email side of the
announcement follows `docs/email.md`.

## Verification

Local, with no credentials: the webhook answers `{skipped}` without its secret,
403 with a wrong or missing token, and 200 with the right one. `garmin-import`
answers `{skipped}` without client credentials.

Live:

- **Connect**: on web and Android, the row turns on and
  `garmin-import exchange permissions …` lists `ACTIVITY_EXPORT`.
- **Record a run and sync the watch**: the webhook logs `staged=1`. The next
  app scan imports it **with a map, an HR chart and the watch's device name**.
  A run with distance only means the details feed is off (activation step 2).
- **Treadmill run**: imports from the summary, with HR samples and no map.
- **Ignore the import toast**: the same run re-serves on the next scan. After
  "Import all" it is acked, and the staging row is gone.
- **Unlink the app inside Garmin Connect**: a `dereg=1` push arrives and the
  row disappears. **Disconnect in the app**: `garmin-import deregister 204`
  is logged.
- **Untick Activity export** in Garmin Connect's app permissions:
  `perms=1` arrives and Settings shows the row disconnected.
- **Force `expires_at` into the past**: the next `sync` rotates both tokens.
