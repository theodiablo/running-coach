# Heart-rate sources & watch/file/cloud run imports

Native HR capture (BLE / Health Connect / HealthKit), phone-free watch run
import, and the import-provider registry (file + cloud imports). Moved out of
CLAUDE.md; keep this current when touching `src/hr/`, `src/watch/`,
`src/imports/`, or the health-store plugins. Polar specifics live in
`docs/integrations-polar.md`; the GPS-free indoor recorder that consumes the
live HR seam is in `docs/indoor-sessions.md`.

## HR sources (`src/hr/`)

**Same seam shape as GPS.** External HR capture mirrors `geoSource`:
`getHrSource` (`src/hr/source.ts`) returns a source or **null** (off / web /
unknown / wrong platform), so the web build is unaffected (HR capture is
native-only). Methods are platform-gated: `bluetooth` works on both shells,
`healthconnect` is Android-only, `healthkit` iOS-only — the Settings picker
renders the per-platform rows in `ConnectionsCard`, `getHrSource` resolves a
synced off-platform method to null, and `hrNudgeFor` (`src/utils/hrNudge.ts`)
keeps the other platform's setup prompt off screen. Two **narrow capability contracts**, not one fat interface — a source
carries a `live` flag:

- **Live** (`src/hr/ble.ts`, `bleSource`): a standard BLE Heart Rate Profile
  sensor (chest strap / armband / watch broadcasting, e.g. Amazfit "Heart Rate
  Push"). `isAvailable / scan / requestPermissions /
  watch(onSample,onErr,{deviceId}) / clearWatch`. `useRunTracker` streams it
  **alongside GPS**; samples are `{bpm,t}`, appended only while
  `state==="tracking"` (mirrors `onPos`), summarised by `hrSummary` into
  `stats.{hr,hrAvg,hrMax}`, and persisted in the `LIVE_RUN_KEY` recovery
  buffer. Parsing of the `0x2A37` characteristic is the pure, unit-tested
  `parseHrMeasurement` in `src/utils/hr.ts` (takes the plugin/Web-Bluetooth
  DataView). The watch opens **while the tracker is idle** — the HR analogue of
  the position preview, so the strap's bpm shows before Start and the run begins
  on an already-connected sensor — and is deliberately not torn down on the
  idle → tracking transition (`start`'s `startHrWatch` is then a no-op);
  `stop`/`reset`/unmount own the teardown. Pre-Start samples are display-only:
  they feed `stats.hr`/`stats.hrAt` via the `hrLast` state, never `hrSamples`,
  so `hrAvg`/`hrMax` stay strictly what the run recorded. `hr` and `hrAt` always
  come from the same sample — the lock-screen notification drops a reading it
  can't date. **Connection resilience** (the preview churns a connection per
  screen open/close, so the watch has to survive its own races): every attempt
  re-runs `initialize` (a failed first init must not wedge the watch);
  `clearWatch` teardowns chain and a new watch's first connect awaits the chain,
  so a closing watch's in-flight disconnect can never land on (and kill) a
  successor's fresh connection — the plugin serializes all calls through one
  global queue, which is what made that interleaving possible; a stopped watch
  whose connect resolves late only disconnects if no newer watch owns the
  sensor. After a failed direct connect the watch **re-discovers** the sensor
  with a short HR-filtered scan: Android can only connect to an unbonded
  peripheral it has recently seen advertise, and a sensor using resolvable
  private addresses invalidates the saved id when it rotates (pairing works,
  then "stuck connecting" forever) — the scan matches the saved *name* and a
  changed id is persisted via `onDeviceChange` → `setPairedDevice`.
  **A reconnect gets a longer deadline than the first connect**
  (`RECONNECT_TIMEOUT_MS`): the plugin's 10s default is shorter than the window
  Android's own direct connect uses to look for the peripheral, so a strap that
  had dropped and was re-advertising on its slow interval was given up on while
  the platform was still finding it — and each premature failure then set
  `scanFirst`, spending a re-discovery scan out of the small allowance below to
  do what the connect would have done for free. The first attempt keeps the
  default: it runs during the idle preview, where the sensor is in the runner's
  hands and quick "can't reach sensor" feedback beats patience.
  **Reconnect cycles alternate between two routes, and neither may be dropped.**
  The *auto* cycle uses Android's background-connection mode
  (`connectGatt(autoConnect=true)`, plumbed through our plugin patch): the OS
  holds the request and completes it the moment the strap advertises again, with
  **no app-side scan** — the one recovery Android's scan throttle cannot take
  away. The *direct* cycle is the re-discovery scan above. They alternate
  because each is blind to the other's failure: autoConnect aims at a saved
  address, so a rotated one would wait forever on an address that never
  advertises again, and only the name-matching scan gets it back; while a scan
  spends the allowance that a temporarily-absent strap does not need spent. An
  autoConnect **must always carry a deadline** (`AUTO_CONNECT_TIMEOUT_MS`) and
  must never become unbounded. Android delivers **no callback at all** for a
  pending background connection — not even a failure — so unlike a direct
  connect, which rejects in a second or two with a GATT status, an auto cycle
  against an absent strap runs its deadline out *every time*; that timeout is
  its only cancel. And because every `BleClient` call shares one JS queue, a
  connect in flight blocks our own teardown, the next watch's connect and the
  pairing screen's scan behind it — a `disconnect` cannot rescue it, since that
  call queues behind it too. **So keep the deadline short**: it is at once how
  patient we are, how long an address rotation takes to recover, how long after
  Finish a stopped watch can hold the radio, and how long a pairing scan can sit
  dead. The save path is immune by construction: `hrJournal.ts` talks to the
  plugin through its **own** `registerPlugin` proxy, not `BleClient` — don't
  "consolidate" it. `autoNext`/`scanFirst` deliberately survive a successful
  connect, so the first reconnect after a drop repeats the route that last
  worked.
  **When HR fails on a real run, read the diagnostic log before changing
  anything** — `hr-beat` / `hr-stall` / `hr-connect` / `hr-scan` / `hr-save`
  in `docs/live-tracking.md` separate a dead link from a delivery stall from a
  throttled re-discovery, and those are fixed in three different places.
  `useRunTracker` keeps the source object with the watch handle (teardown must
  reach the source that opened it, whatever `hrMethod` says now) and exposes
  `hrStatus` (`onStatus`: connecting / scanning / connected / unreachable);
  the record screen swaps "connecting…" for "can't reach sensor" once two full
  connect+scan cycles fail, while the watch keeps retrying with capped backoff.
  Three rules keep that retry loop from becoming the outage it is meant to fix
  (it was: runs came back with 5-15 minutes of HR out of 70, in bursts):
  **one attempt at a time** — the disconnect callback and a failed attempt each
  used to drive their own timer chain, which shared the backoff (so it hit the
  cap at once) and doubled the scan rate; **re-discovery has its own floor**
  (`SCAN_MIN_INTERVAL_MS`) because Android rate-limits an app to ~5 LE scan
  starts per 30s and silently returns nothing past that, so a per-attempt scan
  destroys exactly the mechanism it is running; and a **silence watchdog**
  (`STALL_MS`) tears the link down and reconnects, since a GATT link can sit
  nominally connected while notifications stop. The watchdog trusts itself only
  when it fires roughly on time (`STALL_GRACE_MS`): a frozen WebView stops its
  timers and its notification callbacks alike, so an overdue fire means "we were
  backgrounded", not "the sensor died" — acting on it would tear down a healthy
  link on resume, taking the native journal covering that stretch with it. And
  even an on-time fire only means **this stream** went quiet, which is not the
  same as the link going quiet: a backgrounded-but-alive recorder — a GPS run,
  whose location foreground service keeps the WebView executing — can stop
  receiving notifications while the GATT callback keeps firing in the app
  process. So before tearing anything down the watchdog asks the callback
  (`lastNativeHrBeatAt`, the patched plugin's `getHrLastBeat`) and re-arms if a
  beat landed inside `STALL_MS`. That asymmetry is why HR felt solid on an
  indoor session (foreground, or frozen and covered by the grace path) and
  dropped out mid-run: the teardown cost the beats the healthy link was still
  delivering, and the failed direct connect that followed fell into
  re-discovery and Android's scan throttle. Null (iOS, an unpatched shell, no
  beat yet) keeps the original behaviour.

- **Post-run** (`src/hr/healthconnect.ts`, `healthConnectSource`): reads HR
  from Android Health Connect after the run via
  **@pianissimoproject/capacitor-health-connect**, dynamic-`import()`ed lazily
  (not a static top-level import) so merely rendering the app can't touch the
  native Health Connect bridge. Chosen over the Cap-8-native flomentum plugin
  because its `readRecords({type:'HeartRateSeries'})` reads **continuous** HR
  over an arbitrary window — so the user does NOT also have to log a workout on
  the watch. Trade-off: its peer is `@capacitor/core ^7`, resolved via the
  package.json `overrides` entry so a normal `npm install` picks up Cap 8
  (`--legacy-peer-deps` is deliberately avoided — it silently drops recharts'
  `react-is` peer). `useRunTracker` never streams it —
  `LiveRunTracker.handleSave` calls `fetchRange(start,end)` over the tracker's
  `startedAt`/`stoppedAt` window; on an empty result it stamps
  `hrPending:{start,end,source}` and `flushPendingHr` relinks on next load (the
  `flushPendingRoutes` deferred pattern), **never overwriting** an HR the user
  has since entered by hand. Pending HR markers are validated and expire after
  ~3 days; invalid/stale/manual-filled markers are cleared before touching the
  native bridge. Boot-time retries may query Health Connect only when both the
  synced method is `settings.hrMethod === "healthconnect"` **and** this device
  has the local authorization marker (`HR_HEALTH_CONNECT_AUTH_KEY`) from a
  prior grant; a synced method alone is not enough because Android permissions
  are per-install. Actual reads re-check permission and clear the marker if
  revoked. Needs `READ_HEART_RATE` + a Play health-data declaration/privacy
  policy.
- **HealthKit (iOS post-run, `src/hr/healthkit.ts` + `src/healthkit/`):** the
  iOS mirror of the Health Connect pair — `healthKitSource` (post-run HR
  fetchRange) plus a workout-import provider — backed by the local Swift plugin
  `HealthKitBridgePlugin` (raw values only; pure TS mapping in
  `src/healthkit/mapping.ts`, HK workout UUIDs ride `hcId` with an `hk:` prefix
  so the ONE dedupe rule set needs no changes). **Gotcha: HealthKit never
  reveals READ authorization** — there is no trustworthy checkPermissions; the
  per-device marker (`HK_AUTH_KEY`, `rc_hk_auth`, one marker for both HR and
  workouts — a single sheet grants both) is set when the request flow completes
  and cleared only on availability failure, never by a probe. Empty reads mean
  "no data", so runs just stay pending. **Pending markers are per-platform
  FIELDS:** Android stamps `run.hrPending`, iOS stamps `run.hrPendingHk` —
  separate because already-shipped Android builds clear any `hrPending` whose
  source isn't "healthconnect", so an iOS marker there would be destroyed
  through the synced blob. The shared engine `src/hr/pending.ts` triages one
  field per flusher (`flushPendingHr` / `flushPendingHkHr`, both called at
  RunningCoach's boot + foreground sites, whose patch clears both fields — a
  run only ever carries one marker); never move iOS markers back into
  `hrPending`. The HealthKit provider deliberately has NO `disconnect` — its
  auth marker is shared with post-run HR, so clearing it on watch-import "Turn
  off" would break `hrMethod:"healthkit"`. Per-workout HR aggregates in Swift
  use `HKQuery.predicateForObjects(from: workout)`, never a bare time window.
  Both health-store import providers share the synced `settings.watchImport`
  flag via `providerEnabledInSettings` (`src/imports/registry.ts`).

**Never call the Health Connect bridge without an availability gate — an
uncaught exception in there kills the app process.** The plugin runs every
method inside a `lifecycleScope.launch` with no `catch`, and its lazily built
`HealthConnectClient.getOrCreate` throws whenever Health Connect is missing. An
exception escaping a coroutine reaches the thread's uncaught handler, so the app
simply *closes*: no crash overlay, no `ErrorBoundary`, and no rejected promise
for the caller's `try/catch` to see. Health Connect is part of the platform only
on **Android 14+**; below that it is a separate app most people never installed
— so `healthConnectSource.checkPermissions()`, which `HealthStoreRow` calls on
mount, closed the app for every one of those users the moment they opened
Settings → Integrations (reported on a Fairphone 3). Two guards, keep both:
`checkPermissions` answers "not granted" without touching the bridge unless
`availability()` says `Available` (and `fetchRange` gates through it), and
`patches/@pianissimoproject+capacitor-health-connect+0.7.1.patch` routes every
coroutine failure back through `call.reject`. Our own `WatchImportPlugin`
already catches inside each coroutine — copy that shape in any new local plugin,
never the upstream one's.

Known gap on the same path: `getSdkStatus` reports `SDK_UNAVAILABLE` both for
"this device can never run it" and for "the Health Connect app just isn't
installed", so those Android 13-and-below users are told the store isn't
supported when installing it would work. Only
`SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED` currently routes to the Play Store
(`connectHealthConnect`'s `NotInstalled` branch).

**Method preference syncs; the device does NOT.** `settings.hrMethod`
(`"off"|"bluetooth"|"healthconnect"|"healthkit"`) is in the synced blob; the
bonded BLE device `{id,name}` is **per-device localStorage** (`src/hr/device.ts`,
`HR_DEVICE_KEY`) — like the consent / bg-disclosure flags — because Bluetooth
bonding is per-phone. Treat the synced method as a preference only: before
using it, derive local readiness from the per-device state (`getPairedDevice()`
for Bluetooth, `hasHealthConnectAuthorization()` for Health Connect).
`LiveRunTracker` uses an effective method (`"off"` when the selected source is
not ready here) and prompts the user to pair/authorize in Settings before
Start, without blocking the run. BLE pairing reuses the disclosure→OS-prompt
pattern (`HrSensorDisclosure`, `HR_BLE_DISCLOSED_KEY`). A skippable nudge (in
both recorders) offers setup on run start while HR is off, **once per account**
(`settings.hrSetupAsked`, synced, set however the sheet is closed): asked before
every run it stood between the runner and a run they were ready to start. After
that the idle "Connect a sensor" row is the standing surface. The GPS recorder
holds the question back until one run is logged (`firstRun`, unspent by waiting):
a first run on Android already passes the location primer and its OS prompts. "Don't record
heart rate" sets the synced `settings.hrOptOut`. The pair/re-authorize prompts
are about a setup the runner chose and that is broken here, so they keep
asking. None of them blocks Start.

**Both recorders go through one module either side of the seam.**
`src/hr/runHr.ts` holds `recorderHrSetup` (the synced preference narrowed by
this device's pairing / authorization, plus which setup prompt Start should
raise instead — one call, because the three per-device markers feed both) and
`resolveRunHr` (journal merge → coverage guard → post-run `fetchRange` →
pending marker), with `runHrFields` placing the per-platform pending marker.
The seam call itself stays at the call site (`getHrSource(setup.method)`). The
nudge sheet (`src/components/HrNudgeSheet.tsx`) and the live status ladder
(`liveHrStatusLine`, `src/utils/hr.ts`) are shared for the same reason — the two
screens ask the same question of the same seam, so they must not answer it in
two drifting copies.

HR lands in the **existing** run `hr`/`hrMax` fields (no shape change) via the
`RunReview` prefill — still correctable there — so all HR display (`HRZonesCard`,
`runZoneIndex`, Stats) works unchanged.

**Coverage is the guard on every run-level HR claim.** A partial stream's mean
is the mean of the fragment that survived, not the run's heart rate — one run
was logged at 85bpm avg from its cooldown after the strap dropped at minute 15.
`hrCoverage` (`src/utils/hr.ts`) scores measured seconds against the run's
duration, capping each per-sample gap so a hole can't count as measured. The cap
**adapts to the stream's own cadence** (median gap × 3, floored at 10s): a BLE
strap notifies at ~1-2Hz and sits on the floor, but `stats.hrSamples` is also
written by the watch / HealthKit / GPX importers, whose series can legitimately
be one sample a minute — a fixed 10s cap scored a perfectly continuous import at
17% and called it a dropout. Below `HR_MIN_COVERAGE` `handleSave` stores the samples but **no `hr`/`hrMax`**, and
toasts why. `RunDetailModal` re-derives coverage from the raw samples rather
than the stored field, so runs recorded before it existed are labelled too.

**The native HR journal** (`src/hr/hrJournal.ts` + the `bluetooth-le` patch) is
the HR twin of the GPS fix journal. A GATT notification callback runs in the app
process and keeps firing while the WebView is frozen, but `notifyListeners` only
reaches a running WebView — so those beats were lost. When armed, the patched
plugin appends `"<epochMs> <hex>"` per measurement to `run_hr_journal.jsonl`
(HR-measurement characteristic only); `handleSave` folds it into the live stream
with `mergeHrSamples` (±250ms dedupe — the same notification is stamped natively
and again on JS delivery). Its lifecycle mirrors `onHrSample`'s, not the
connection's: armed by `start`, **disarmed by `pause`** (the journal must observe the same breather the
live stream drops, or the merge folds a rest into the run), re-armed without
clearing by `resume` (arming is process state, so a crash loses it while the file
survives), disarmed by `stop`. Cleared by `reset`/`finalize`/`discardPrevious`
and by `start` — including when `start` finds no live watch to arm, since a
previous BLE run killed before it saved leaves beats on disk that must never
surface as someone else's heart rate. `handleSave` reads it only for a live
source, the same condition that armed it: a post-run source that inherited a
stale journal would both invent HR and, by producing an average, skip its own
store fetch. Android-only and best-effort: off Android, and on a shell built before the patch, it resolves
nothing and the JS stream stays the whole story. The same GATT callback also
stamps a last-beat timestamp (`getHrLastBeat`) that the stall watchdog reads,
and relays each beat to whichever foreground service is rendering the
lock-screen notification — the location service for a run, `IndoorSessionService`
for an indoor session. One callback, three consumers: data, liveness, display.

### Save-time HR resolution details (`src/hr/runHr.ts`)

- `resolveRunHr` reads the native HR journal only when the run's source was live
  BLE. Under a post-run source (Health Connect, HealthKit) the journal on disk
  belongs to an earlier BLE run: merging it would invent HR and skip the store
  fetch.
- `HR_STALE_MS` / `isHrStale` (`src/utils/hr.ts`) exist so a dropped strap shows as gone: without
  it the status line keeps reading "avg · max" for the rest of the run.
- `recorderHrSetup` reads the three per-device markers once, not per consumer: the
  recorder re-renders every second and each read is a localStorage hit.

## "What do you run with?" (the picker)

One question answers "which of these is mine?": `RunsWithPicker`
(`src/components/`) asks phone | watch | strap | nothing yet, and for a watch
the brand (garmin, polar, suunto, coros, apple, other). The answer is the synced
preference `settings.runsWith` / `settings.watchBrand`; it connects nothing and
a synced answer never touches a bridge on this device. The pure
`recommendedPath` (`src/utils/runsWith.ts`) turns (answer, brand, platform,
available cloud providers) into exactly ONE path: a cloud provider (whenever the
registry's own `isAvailable()` says this build has it, on every platform), else
the health store on a shell, else the file import (with the Garmin or Zepp
guide) on web; Apple Watch is Apple Health on iOS and "needs the iPhone app"
elsewhere; a strap is BLE on a shell. Never hardcode which providers are live.

It lives in two places. Settings → Integrations leads with it
(`RunsWithSection`): the answer, one sentence, and one button that runs the SAME
hook the matching `ConnectionsCard` row runs (`src/hooks/useConnections.ts`:
`useCloudConnection`, `useHealthStore`, `useBleSensor`), with everything else
below unchanged. The onboarding `hr` step only RECORDS it (no OAuth redirect or
OS prompt there), except a strap on a shell, which pairs inline.

A runner who said "a watch" and has connected nothing gets one Home card in the
attention slot (`WatchConnectCard`, flag `watchConnectSeen`, rule
`watchConnectDue` in `src/utils/watchConnectNudge.ts`). Onboarding seeds the flag
`false` only for that answer; absent never shows, and the card spends itself on
sight. Its button opens `openSettings("integrations")`.

## Connections UI (Settings)

Config UI is the unified **`ConnectionsCard`** (`src/views/ConnectionsCard.tsx`,
its own Settings card — it replaced the old `HrSensor` + `Integrations`
sections, which surfaced Health Connect twice): a BLE-sensor row, ONE
health-store row per platform (Health Connect / Apple Health) whose sub-toggles
write `hrMethod` and `watchImport`, registry-driven cloud rows (Polar), and on
web a single "in the mobile app" pointer (store links) instead of disabled
native rows — never render the OTHER mobile platform's store row. A fresh
health-store grant auto-enables watch import and — only when `hrMethod` is
`"off"` — post-run HR; it never silently replaces a configured method (BLE or
one synced from another device).

**A cloud row never waits on the network to paint.** Each row's "connected?" is
an edge-function round trip (cold starts run to seconds), so
`src/imports/cloudStatus.ts` keeps the last answer per account in localStorage
(cleared on sign-out, like the offline mirror), Settings prefetches it on open,
and the row's own check shares that request and wins when it lands. A row with
no answer yet says "Checking…", never "Not set up" with a live Connect button.
Every row and vendor guide carries a `ProviderLogo` tile
(`src/components/ProviderLogo.tsx`): the vendor's colour plus its CC0
(simple-icons) mark where one exists, its initial otherwise; swap in official
artwork there, one place.

It lives on the **Integrations** sub-page (`src/modals/settings/`), below which
`VendorGuides.tsx` explains the vendors we cannot connect to (Strava, Zepp — see
below). **Integrations is also the home of file import**: recording (the FAB's
`RecordSheet`) never mentions it, because a file is account admin rather than a
way to record today's run. `IntegrationsPage` carries a top-level "Import a
file" card so it doesn't hide behind a collapsed vendor guide; the manual form
keeps one quiet link (`log.haveAFile`) as the sole entry point outside Settings.

Each guide teaches the two paths we DO support, so "no integration"
never reads as "unsupported": export a file → the existing file importer (its
button calls `onImportFile`, which opens the importer screen), and vendor app →
platform health store → the connection above. The sync
copy is platform-branched (Health Connect / Apple Health / "use the mobile app"
on web). Adding a vendor is an entry in `guideVendors` plus its i18n keys under
`settings.guides.<id>` in all three locales. A vendor that gains a real
connection loses its guide the moment the connection is offered (Garmin, on
`garminEnabled`). Its steps for older runs then live in the connection's own
help (`settings.integrations.providers.garmin.help`), since Starter imports no history.

### Finding it in the first place

The Connections card is four taps from anywhere, so the entry points that
*point* at it carry the feature:

- **Onboarding, heart-rate step** — native only, offers the same
  disclosure-gated pairing (`useBlePairing` + `BleScanList`), and a strap paired
  there completes onboarding with `hrMethod: "bluetooth"`. Pairing IS choosing
  the source, exactly as in the card.
- **The recorders' Start prompt** — `hrNudgeFor` (`src/utils/hrNudge.ts`) picks
  which prompt; accepting deep-links to **Integrations**
  (`openSettings("integrations")`), and closing settings reopens the recorder
  that sent them, so setting up HR never costs the user their run start.
- **The tracker's idle HR chip** — with no source configured, the stat block
  keeps a tappable "Heart rate off · Connect a sensor" row, so the feature has a
  standing surface rather than only a modal the user dismisses to get going.
- **`HRTarget`'s "add your HR profile"** (dashboard, plan rows, plan builder) is
  about `maxHR`, not a device: it deep-links to **Training profile**.

`settings.hrOptOut` (the prompt's "don't record heart rate") is synced and
silences the prompt everywhere, so it must stay reversible: the card shows an
undo row while it is set, and choosing any HR source clears it (`withHrMethod`).

## Watch run import (phone-free runs)

For runners who leave the phone at home (e.g. Garmin Forerunner, Amazfit):
import a *finished* run's stats (distance, duration, elevation gain, avg/max
HR) after the fact, instead of live GPS. Native-only, opt-in
(`settings.watchImport`).

**Source is Health Connect exercise sessions, NOT the pinned HR plugin.** The
pianissimo plugin can only read `HeartRateSeries`, so this feature ships its
**own local Capacitor plugin**
(`android/app/src/main/java/solutions/camboulive/run/WatchImportPlugin.kt`,
registered in `MainActivity.java`) that reads `ExerciseSessionRecord`s +
aggregated `Distance`/`ElevationGained`/`HeartRate`/`ExerciseDuration`. The two
HC plugins coexist deliberately — don't merge them. The app module gets Kotlin
+ coroutines + `connect-client` (pinned to the pianissimo version).

**Gotcha — never put `kotlin-gradle-plugin` on the ROOT buildscript
classpath:** the root classpath is the parent classloader for every plugin
subproject, so a root KGP overrides the versions the Capacitor plugins resolve
for themselves (bluetooth-le needs 2.2.x for its `compilerOptions` DSL,
pianissimo builds with 1.8.x — a root pin broke one or the other in CI).
Instead the app module declares its **own** `buildscript` KGP (**2.2.20**,
matching bluetooth-le) in `android/app/build.gradle` and targets **JVM 21** via
`kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_21 } }`, matching the
Java 21 the generated `capacitor.build.gradle` sets.

New `READ_EXERCISE`/`READ_DISTANCE`/`READ_ELEVATION_GAINED` manifest scopes
need a Play health-data declaration update before release. **Garmin → HC is
one-way, Android-14+, opt-in inside Garmin Connect, and carries NO GPS route**
— imported runs have no map (`routeId` stays absent, which the app tolerates).
They DO carry an HR series: `readHeartRateSeries` (`WatchImportPlugin.kt`)
reads `HeartRateRecord` samples over the session window, origin-filtered to the
writer, attached as `ImportedRun.hrSamples` by `scanWatchSessions` → the
HR-only `hrRouteId` sidecar (detail time-in-zone card). It reuses the
already-granted `HeartRateRecord` read permission, so it needs **no** new
manifest scope or Play re-declaration. Deliberately no route read on HC (no
writer provides `ExerciseRoute`; `READ_EXERCISE_ROUTES` would force a Play
re-declaration for data that doesn't exist — revisit if that changes).
HealthKit is the opposite: `readWorkoutDetail` (Swift) imports the Apple Watch
**route** (`HKWorkoutRoute`) AND per-sample HR for one workout (lazy, new
workouts only), so an Apple Watch run gets a full map + pace + HR chart.
Third-party watches on HealthKit still import totals only.

**Everything interpretable is pure TS** (`src/watch/`): `plugin.ts` (lazy
`registerPlugin` bridge, raw `WatchSessionRaw`), `mapping.ts`
(`sessionRunType`/`sessionLocalDate`/`sessionToRun`/`classifyWatchSessions`/
`newWatchSessions` — all unit-tested), `import.ts` (`scanWatchSessions` +
per-device auth/seen-id helpers). The native side returns **raw**
metres/seconds/exercise-type ints so the mapping stays testable off-device.
Per-session aggregates are filtered to the session's own `dataOrigin` so two
apps syncing the same run can't mix. **Fields the watch app doesn't write to
Health Connect stay blank, not zero** — `sessionToRun` only sets `elevation`
when `elevationGainM != null`, and HR (`hrAvg`/`hrMax`) is HC's own
BPM_AVG/BPM_MAX re-aggregated over the session window, which legitimately
differs by a few bpm from the source app's own displayed avg/max. Common
reality (seen with Zepp/Amazfit): distance + duration + HR import, **elevation
gain does not** — a genuine source-data gap, not a bug. `newWatchSessions` is a
thin filter over `classifyWatchSessions`, which labels **every** raw session
with an import outcome
(`imported`/`not-run-type`/`too-short`/`already-seen`/`duplicate`/`invalid`)
using the ONE dedupe rule set — the single source both the import and the
diagnostics log read from. Whether Zepp writes exercise *sessions with
distance* to HC (vs wellness only) is **unverified on-device**.

**Watch-import diagnostics (dev-only sync log):** every HC scan (including
skipped/failed ones) is recorded to a per-device ring buffer
(`src/watch/scanLog.ts`, `rc_watch_scan_log`, **never synced**, capped at
`WATCH_SCAN_LOG_MAX`) with per-session outcome + raw
type/distance/elevation/origin. `scanWatchSessions` takes a free-form `trigger`
label (`"auto"`/`"manual"`, threaded through `scanAllProviders` → provider
`scan` opts). The viewer is `src/views/WatchSyncLog.tsx`, **hidden** behind
tapping the Settings section title 5× (`rc_watch_debug`); a raw debug surface
(type ids, package names), deliberately **not** wired through i18n. Use it to
answer "my watch run didn't import" / "its elevation is blank": a `null`
elevation row means the watch app wrote none to HC. No Android rebuild is
needed for it — the native plugin already returns all sessions raw.

**Same two-key rule as HR:** `settings.watchImport` is a synced *preference*;
the real HC grant is per-install (`WATCH_HC_AUTH_KEY`, `rc_watch_hc_auth`) and
must be present before the native bridge is touched. `scanWatchSessions` copies
`flushPendingHr`'s guard structure (never throws, clears the marker on revoke).

**One Health Connect consent for both features.** HC permissions are per-*app*,
not per-plugin, so the post-run-HR reader (pianissimo, `HeartRateSeries`) and
the exercise-import plugin (`WatchImport`, Exercise/Distance/Elevation/HR)
share one OS grant. Both Settings entry points go through the single
coordinator `connectHealthConnect` (`src/health/connect.ts`): it asks for the
**full** scope set on one consent screen (via the WatchImport plugin, which
lists all four record types), then reconciles each feature's marker
independently (`healthConnectSource.checkPermissions` →
`HR_HEALTH_CONNECT_AUTH_KEY`, `watchImportSource.checkPermissions` →
`WATCH_HC_AUTH_KEY`) so a partial grant is reflected per feature. It returns
`{availability, heartRate, activity}`, never throws, and routes the
`NotInstalled` case through the pianissimo request (the only one that opens
Google Play for HC). Granting the OS permission does NOT flip a feature on —
each entry point still sets only its own preference (`hrMethod` /
`watchImport`); the other feature is then one tap from ready. Don't reintroduce
a scope-narrow per-button HC request — route new HC entry points through this
coordinator.

## Import-provider registry (`src/imports/`)

All import sources go through the provider registry: `types.ts` defines
`ImportProvider` (+ `ImportedRun` = `Partial<Run>` with transient route
`points` the *caller* persists via `saveRoute` and strips before `addRuns`);
`registry.ts` lists providers and `scanAllProviders` merges scans with
**cross-provider dedupe** so the same run from two sources collapses. Adding an
integration = implement the interface + register it; the toast/goLog/addRuns
pipeline needs no changes. Three providers:

- **healthConnect** — wraps `src/watch/`, deliberately brand-agnostic (one
  "Watch" entry for Garmin/Zepp/etc., brand stamped into run notes via
  `dataOrigin.ts`).
- **file** — CSV via `parseRunsCsv` + GPX/TCX via `src/utils/gpx.ts` + **FIT**
  via `src/utils/fit.ts`, works on web; GPX/TCX/FIT return route `points` →
  LogView saves them so imported files get maps. **FIT is binary**, so
  `LogView.handleFile` reads a `.fit` as an ArrayBuffer and passes `bytes` (not
  `text`) into the provider `parse`; `fit.ts` is a dependency-free decoder
  (like `gpx.ts`) that pulls `record` messages and reuses the shared
  `activityToRun` reducer so a FIT map/stats agree with a GPX one. FIT is the
  recommended full-fidelity path for Zepp runs (HC drops route/elevation):
  export the activity from Strava's "Export Original" (the .fit Zepp uploaded)
  or Export GPX — the in-app import help (`log.import.perActivity`) spells this
  out.
- **cloud** — vendor cloud APIs (OAuth + server-side pull). **Polar**
  (`providers/polar.ts`, the first real one — see
  `docs/integrations-polar.md`) works on **web AND native** and is **dormant
  until configured**: the secret half lives in the `polar-import` edge function
  + `integration_connections` table (service-role-only), and the provider's
  `isAvailable()` is false without `VITE_POLAR_CLIENT_ID` (wired into
  `deploy.yml`/`deploy-pr.yml` AND `release.yml`/`android-pr.yml`) — so it
  ships as a safe no-op, like every cloud provider (Suunto, COROS, Garmin:
  `docs/integrations-*.md`). The edge function returns each exercise's raw **GPX**,
  parsed **client-side** by the app's existing `parseActivityFile`.
  `completePolarAuth()` (RunningCoach boot + the `rc-cloud-oauth-return` event)
  finishes the OAuth return, gated on a `state` marker so it never collides
  with Supabase's own `?code=` PKCE flow. **Native OAuth is a bounce**: Polar
  has ONE registered https redirect (the web origin), so a native connect marks
  its state `polar_import:native:<nonce>`, opens the system browser (Android
  via plain top-frame navigation / Bridge.launchIntent — never
  `@capacitor/browser` there; iOS via `Browser.open`), and the returning web
  page's `cloudOauthPreinit` forwards code+state to the
  `solutions.camboulive.run://polar-callback` deep link (scripted redirect +
  always-rendered tap fallback, since browsers gesture-gate custom-scheme
  navigation). `App.tsx` must route that deep link BEFORE its Supabase
  auth-code exchange (it also carries `?code=`); handshake values live in
  localStorage on native (sessionStorage dies with the killed app), and
  `completePolarAuth` only clears the stash when a code is actually consumed —
  wiping the nonce on a codeless boot would reject an in-flight return. The
  exchange passes the SAME https redirect_uri (`WEB_APP_ORIGIN`), never the
  WebView origin. All of that plumbing is provider-generic (`CLOUD_OAUTH` in
  `src/cloudOauthPreinit.ts` + `makeCloudOauth` in `src/imports/cloudOauth.ts`,
  with PKCE). **Suunto** (`providers/suunto.ts`, see
  `docs/integrations-suunto.md`) rides the same seam with a different sync
  shape: short-lived tokens (server-side refresh), **FIT** parsed client-side
  by `parseFitFile`, a server-held cursor + deferred ack (acked only after the
  runs are saved — `commitCloudScans` in the registry), full-history backfill
  on first connect, and `suunto-webhook` staging new workouts server-side.
  Credentials for every cloud provider live in the generic
  `integration_connections` table (service-role-only). **COROS** rides the same
  seam (`providers/coros.ts`, `docs/integrations-coros.md`), calibrated against
  the COROS API Reference V2.0.6 and dormant until `VITE_COROS_CLIENT_ID` is
  set. It needed no migration, but it bends the seam in three places worth
  knowing: its workout list is a **30-day date range** with a hard **3-month
  history floor** (so there is no full-history backfill, and the copy says so),
  its listing carries **no HR and no elevation** (both live only in the `.fit`,
  whose URL the listing hands over), and its token refresh **extends** the
  existing token instead of rotating it. Its OAuth `state` must also be
  alphanumeric, the one provider that carries no `:` separator.

**Strava API is deliberately excluded**: its agreement bans AI-model use of API
data and the coach reads runs — users' own CSV/GPX exports are fine, that's
data portability, not the API. Polar's agreement has no such clause (the reason
it's the pilot). There is **no usable Zepp cloud API** for indies (official one
is corporate-partner only); password-based scraping libs are ToS-violating —
Amazfit rides Health Connect or files. Both are covered in-app by the
Settings → Integrations guides (`VendorGuides.tsx`) rather than by silence.

## The ONE dedupe rule set

`src/imports/dedupe.ts` `isDuplicateRun`, run-shaped — watch scans map sessions
first, then dedupe once; never add a parallel session-shaped check, the two
drifted before:

1. per-device seen-id list (`rc_watch_seen_hc_ids`, survives run deletion),
2. `hcId`/`extId` id-spaces,
3. `startedAt` time-overlap (GPS saves + timestamped CSV imports stamp
   `startedAt` too),
4. when either side lacks a time window (hand-logged runs have no
   `startedAt`), same date AND distance within 10%, in two tiers:
   - **same duration** — `|Δ durationSec| ≤ max(60s, 2%)` as well. Always on,
     the file path included: a hand-typed copy of a watch run repeats its
     duration to the second, while a genuine AM/PM double almost never does.
   - **fuzzy** — distance alone. Auto-scans keep it (don't re-offer
     manually-logged runs); the file path disables it (`{fuzzy:false}`) so a
     same-day double of similar distance is never silently dropped.

   A file import counts every skipped row in its summary ("N already
   logged"), so nothing it drops is invisible. A GPS run stored without
   `startedAt` falls to this rule too, and its moving time rarely matches the
   watch's, so a file import catches it only if the durations agree; a
   timestamped GPS run is caught by rule 3.

**No sync cursor** — a rolling 7-day window rescanned each trigger handles a
late watch sync (5-min auto-scan cooldown); manual 30-day scan in Settings.

## Wiring into the hub

`RunningCoach.scanImports` (via a latest-ref, called from the boot `[loading]`
effect + the `visibilitychange` listener, throttled to one auto-toast per
session) drives `scanAllProviders` → **1 run** goes through `goLog` prefill
(`RunReview` + the offered plan session + race auto-detect),
**several** land as an `addRuns` batch. `markSeen` runs inside `addRuns` for
any run carrying `hcId`. `shared.scanImportsNow` drives the manual scan.

**The two paths must save the same run.** The batch path passes the mapped run
to `addRuns` whole; the 1-run path rebuilds it from the review screen's form, so
every field it can't edit must ride through `carryPrefill` in `RunReview.submit`
(`source`, `routeId`/`routeTmp`, `hrRouteId`, `bestEfforts`, `hrPending*`,
`startedAt`, and **both id-spaces, `hcId` AND `extId`**). A dropped id is
silent and compounds: the run exists but is invisible to the provider's
`knownKeys`, so every later sync re-lists that workout, re-downloads its FIT
against the daily quota, and then discards the candidate at step 3 above —
a sync that worked reports "no new runs". Add a field to an `ImportedRun`,
add it here.

**A scan's toast actions navigate, so they dismiss first** (`goVia` →
`dismissAll`): a manual scan is started from inside Settings, which otherwise
stays open over the destination and makes the sync button look inert.

**The toast names the source it came from** ("New run from Suunto"), because
with several sources connected a generic "from your watch" doesn't say which
one actually delivered. `scanAllProviders` stamps each candidate with
`providerId` — it's the only layer that knows, so never re-derive a source from
`extId` prefixes downstream — and `scanSourceId` collapses a scan to one id, or
`null` when a pass merged two (naming either would be wrong; falls back to
`app.toasts.sources.generic`). The stamp is transient: read it off the scan
result, not off `found`, which `persistImportedRoutes` has already stripped.

**Cloud rows are not windowed.** `days` reaches only the health-store
providers; a cloud provider syncs from its own server-side cursor, so its row
says "Sync now" and never names a window (`settings.integrations.syncNow`).
Run gains `hcId`/`startedAt`/`extId` (`src/types.ts`); new provider
enable-flags go in `settings.imports` (HC keeps `watchImport`).
