# Live run tracking (GPS) & the native shells

The GPS pipeline, route storage, run analytics, native permission flows, and
the Android/iOS shell build gotchas. Moved out of CLAUDE.md; keep this current
when touching tracking or the shells. Background-location policy detail is in
`docs/background-location.md`.

## GPS funnel & UI

- **Single GPS funnel:** `src/hooks/useRunTracker.ts` owns all geolocation
  (`watchPosition`), the start/pause/resume/stop state machine, moving-time
  accounting, wake lock, and a `localStorage` recovery buffer (`LIVE_RUN_KEY`,
  deliberately NOT synced to the app_state blob). Keep GPS access behind this
  hook so the source can swap without touching the UI.
- **UI:** `src/modals/LiveRunTracker.tsx` (full-screen, gated by `showTracker`
  in `RunningCoach`, opened via `shared.openTracker`). On finish it funnels
  into the normal save path — `goLog(prefill)` → `RunReview` → `addRuns` —
  passing measured `durationSec`/`elevation`, the trace ref, and the simplified
  trace as `previewTrack` (the review's tile-free route line; never stored).
- **Minimizing (browsing the app mid-run):** once a recording has started
  (tracking, paused, or stopped-unsaved) the header's chevron and back/Escape
  *minimize* the recorder instead of closing it. `RunningCoach`'s
  `recorderMinimized` keeps the recorder mounted but `hidden`, so
  `useRunTracker`, live sharing and the guided workout never notice; a
  `MinimizedRecorderBar` (`RecorderChrome`) above the nav leads back. Unmounting
  would tear the recording down (the hook's unmount cleanup), so the hide must
  stay a CSS hide. Every way into a recorder (FAB, a session's Start run) while
  one is open restores that one, and Android back at the root restores it rather
  than `exitApp()`, which would finish the activity and the services recording
  it. The header has one exit in every state, a chevron at the top left
  (`RecorderExitBtn`): it closes an idle recorder and minimizes a started one.
  Discarding a started run goes through Finish, whose stopped screen offers
  Discard with its confirm. Same contract for `IndoorTracker`.

## Crash recovery (interrupted runs)

An OS-killed recording (battery optimization is the usual culprit — a real user
lost a run this way) is recovered from three layers; the shared read/normalize
logic is `src/utils/runRecovery.ts`:

- **The localStorage buffer** (`LIVE_RUN_KEY`, persisted by `useRunTracker` on
  every accepted fix) is **never expired silently** — an old buffer is still
  offered; `RESUME_MAX_AGE_MS` only bounds the live-sharing sweep/watcher.
  `normalizeRecovery` also closes the moving-time segment left open by the
  crash (`accSec` alone undercounts a never-paused run to 0:00). It carries
  the recording account's `userId`, and another account on the same device is
  never offered it (hidden, not deleted, so its owner still recovers it).
- **The native fix journal** (Android): the patched plugin appends every fix
  its live renderer accepts to `run_fix_journal.jsonl` in app files, so points
  recorded after the WebView froze survive process death — JS can never have
  them in the buffer. Read via `getFixJournal` (`src/geo/fixJournal.ts`),
  merged by timestamp into the recovery offer on tracker mount; cleared on a
  fresh start and when the recovery is resolved (save/discard).
- **What counts as worth offering**: anything recorded — points, HR samples,
  moving time or an open segment. A GPS run with **no points** is still kept and
  offered (GPS can fail while the strap and clock record). `readRecoveryBuffer`
  runs on every boot, so a stricter rule silently deletes the run it rejects.
- **The Dashboard banner** (`RunningCoach` → `Dashboard`): a recoverable buffer
  is surfaced app-wide, not just inside the recorder — after a kill+relaunch
  the user lands on the dashboard and would otherwise never know. The tracker
  keeps sole ownership of resume/discard; the banner just opens it.

Related: the one-time **battery-optimization nudge** (`src/geo/battery.ts` +
`RunPermissionsPlugin.kt`) offers the OS exemption LIST screen while idle in
the tracker — deliberately not the direct request dialog, whose
`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` manifest permission is Play-restricted.
It never gates Start. Offline saves are covered separately: queued routes flush
on the `online` event too (`RunningCoach`), and the app_state blob snapshots
itself to localStorage around every upsert attempt (`src/db.ts`).

### After "Continue": the unsaved-run draft

The recorder clears its recovery buffer when it hands the run to `RunReview`, so from there to "Save run"
the run would live only in React state. `src/utils/runDraft.ts` keeps that hand-off in `localStorage`
(per user, without the preview trace). While a draft exists and the review is not on screen, the hub shows
the recorder's bar ("Run finished, not saved yet") above the nav; a restart brings it back. It goes on
save, or through the review's own Discard (confirmed, and it deletes the uploaded route). The recovered-run
card's Discard is confirmed for the same reason: it is the only copy.

There is one draft slot, so the draft is treated as a run everywhere a run would be: a recorder refuses to
open while it waits (it opens the review instead), an offline trace that uploads is relinked to it
(`relinkRoute`), the import scan dedupes against it, and its matched session is re-checked against the
plan when it is reopened. Sign-out keeps it: it is read only by its own user id, and a revoked session
is not a choice to lose a run.

## Lock-screen live stats

**Nothing the runner reads with the screen off may depend on JS.** While
tracking, both shells show live distance/pace/HR plus a ticking duration on the
lock screen — Android in the foreground-service notification, iOS as a Live
Activity (lock screen + Dynamic Island). The duration is never pushed by JS:
background WebView JS is frozen and a stationary runner (`distanceFilter: 5`)
produces no GPS callbacks at all, so a JS-driven clock freezes exactly when the
feature matters. Instead both platforms self-render it from a shared anchor,
`chronometerStartMs = now - movingMs` (moving time, pauses excluded): Android
via a notification **chronometer** (`setUsesChronometer(true)`, patched plugin
— see the patches section below), iOS via `Text(_, style: .timer)`.

Data pushes ride the render pipeline through one `useRunTracker` effect on
`[state, stats]` → pure `buildRunNotificationContent`
(`src/utils/runNotification.ts`, i18n-free, returns a `titleKey`) →
`pushRunNotification` (`src/geo/liveNotification.ts`, the platform-routing
seam: content-gated with ~3s chronometer tolerance, retries until native
confirms `{updated: true}`, never throws, no-op on web). **Never wire
notification updates to the tracker's `setInterval`** — that timer is exactly
what stops in the background; the foreground 1s-tick effect re-runs are
no-op'd by the content gate. Pause is an explicit state push (chronometer off,
frozen time in the text). Stop: Android tears down with the watcher; iOS ends
its Live Activity via `resetRunNotification` (idempotent `cleared` flag; the
first reset after mount also sweeps a stale card left by a crashed session).

**On Android a JS push is a seed, not the update mechanism.** Treat backgrounded
JS as unavailable and compute natively — but for the right reason, because the
obvious one is **wrong** and cost three misdirected fixes:

> ~~*no* JS runs with the screen off — not a throttled trickle, nothing: the
> bridge callback that delivers a fix does not wake it.~~

A capture from a real run disproves that flatly. With the location foreground
service holding the process, the JS tracker accepted fixes every ~2s for the
entire backgrounded stretch without a single gap. **The WebView keeps
executing** — state, timers and input handling behind the stale picture stay
perfectly correct. A tap lands on the live state, not the picture: Pause
registered in the tracker the second it was pressed on a screen the runner had
already written off as dead. See *When the recorder looks frozen* below.

The native fold still earns its place, because the guarantee is weaker than the
service: a session with **no** foreground service (a strapless indoor one) can be
cached and genuinely frozen, and even a held process can be throttled. So push a
seed and let native re-render — just don't reason from "JS is dead", because for
a GPS run it isn't. Recording is unaffected (the fixes queue natively and
land when the app comes back), but every JS-driven push stops, which is why the
notification used to sit unchanged for a whole run and only refresh on unlock.
So each push also carries `content.live` — `{km, paceSecPerKm, hr, hrAtMs,
tracking}` — and the patched plugin folds every subsequent fix into that
distance itself, re-posting the notification from the process that is still
running (`patches/`, section below). JS stays the authority: each push re-bases
`km`, so the number the runner sees when the screen comes back is the app's own.

**That native renderer mirrors the JS one and must stay in step.** Its gates are
`onPos`'s (accuracy ≤ 25m, ≥ 2s apart, move ≥ max(5m, accuracy/2), the 20m
warm-up floor), its distance is `haversineM`'s formula and radius, its pace is
the same 30s window as `stats.curPace`, and its text is
`buildRunNotificationContent`'s — same inputs, same string, so nothing jumps
when the app returns to the foreground. `useRunTracker.notification.test.ts`
pins the JS output for a known straight-line track; that literal is the
reference to check the Java against if either side changes. HR is the one thing
the service cannot recompute (the strap streams into JS), so a reading it can no
longer refresh is dropped after 90s rather than displayed stale.

iOS backend detail: the local `LiveActivityPlugin`
(`ios/App/App/LiveActivityPlugin.swift`, push/end, gated
`#available(iOS 16.2, *)`, always true now that the app's deployment target
is 16.4). The card UI lives in the widget extension
target `LiveActivityWidgetExtension` (`ios/App/LiveActivityWidget/`,
deployment target 16.4, like the app); `RunActivityAttributes.swift` is compiled into BOTH
the app and the extension (shared content-state contract — never fork it).
The widget's bundle id `solutions.camboulive.run.widgets` signs with its own
App Store profile — see `docs/release.md` → iOS signing.

## When the recorder looks frozen

**It is a stale picture, not a dead app — and the two are indistinguishable by
eye.** This cost four attempted fixes across three releases, every one of them
aimed at keeping alive something that was never dying (a foreground service, a
renderer priority policy, a deferred rebuild, a compositor poke).

The measured timeline, from `shell_diagnostics` on a Fairphone FP4 / API 35:

| | |
|---|---|
| 09:07:25–09:14:26 | JS accepts a GPS fix every ~2s, **unbroken**, backgrounded throughout. 142 points, ~1 km |
| — | screen shows `0.22 km · 1:45` the whole time, a frame from ~09:09 |
| 09:15:08 | shell records `foreground` |
| 09:15:12 | **`pause` — the runner's tap on the "dead" screen registers in the tracker** |
| 09:16:00 | the page's own `visibilitychange` → visible, **52s after the activity resumed** |
| 09:16:27 | `stop pts=142` — Finish works too |

So: execution fine, input fine, state fine. And **painting fine too** — the last
observation, which arrived after the fixes above had been attempted, is that the
*map keeps panning and redrawing* through the whole stale stretch. Leaflet writes
to the DOM imperatively, outside React, so a moving map is direct proof that the
compositor is drawing and touch is being delivered. Whatever stalls sits *above*
painting: React not committing, or the tracker's 1s tick not firing. (A
`frameHeartbeat` module measured exactly those two while this was open; it was
removed once the trigger below was found, and is worth restoring from git
history if a freeze is ever reported again.)

### The trigger was not in this app

Three releases spanning three weeks (v1.14.0, v1.12.0, v1.11.3) fail
**identically**, and v1.11.3 predates every mechanism that had been suspected.
Reverting **Android System WebView** to its factory version fixed the *oldest* of
them. Android System WebView is a Play-updated system app: it changes underneath
a build that has not changed at all, which is why bisecting the app found nothing
and why every shell-side fix missed. Reinstalling the WebView updates and the
latest build then stopped the reproduction entirely — two variables at once, so
that is unattributed, and the broken WebView version was never captured.

`ShellDiagLog.webViewLabel()` now records the WebView package and version on
every report, so the next occurrence identifies its own runtime.

Three rules fall out of this, and all are cheap:

- **Never read the screen as evidence.** Read `shell_diagnostics` (the shell's
  own lifecycle, written natively) against the GPS log (written by JS). If the
  JS log keeps advancing while the screen doesn't, the app is alive and the
  picture is stale — the opposite conclusion from the obvious one.
- **Measure the layer before fixing it.** Painting, React committing and the
  tracker tick all present as one frozen screen and need different fixes. Four
  rounds went to fixes for a layer that was never measured. `frameHeartbeat`
  measured the two that can actually stall and is in git history (see above) —
  restore it before attempting a fix, rather than guessing again.
- **A renderer reclaim is not memory pressure.** The one `renderer-gone` in that
  capture carried `avail=3329MB total=7503MB low=false`. Sizing fixes around the
  low-memory killer was reasoning from an assumption the data does not support.

## Started behind a locked screen

**The location foreground service must be started while the app is in front.**
Android 12+ refuses `startForeground` to a backgrounded app, and a background
app on a "while using" location grant receives no fixes at all. Measured on a
real run (FP4 / API 35): the runner locked the phone during the 3-2-1, the
countdown fired `start()` in the background, the plugin's `promote()` swallowed
the refusal, and an hour-long run recorded 0 points while the notification read
"Recording run" with a ticking clock and live HR.

- **The watch opens at Start's tap** (`useRunTracker().prepare()`, called by both
  recorders before `countdown.start`; `cancelPrepare()` on a cancelled
  countdown). `start()` reuses it; fixes before `start` are dropped as for a
  pause. Indoor's `prepare` starts its session service the same way.
- **The plugin knows whether it is foreground** (patch, change 9): the
  notification is only posted while `startForeground` really succeeded, so a
  refused service shows no "Recording" notification instead of a false one; and
  `ensureForeground()` retries the promotion on every resume and every JS push,
  so unlocking the phone mid-run rescues the rest of it.
  `updateNotification` returns `foreground`, logged once per run to the sensor
  log as "location service refused".
- **The runner is told.** The same signal drives `getGpsServiceState`
  (`src/geo/liveNotification.ts`), which the recorder renders as an amber line:
  `refused` while the service isn't held, then `recovered` for the rest of the
  run, because the stretch it missed may have no distance. Cleared when the run
  ends, and a reply still in flight from the ended run never sets the next one.
  The copy hedges ("may"): the flag says the service was refused, not that
  fixes stopped.

## Route storage (`run_routes`)

**Traces are NOT in the blob.** The polyline lives in its own Supabase
`run_routes` table via `src/routes.ts` (direct queries, not `db`); a run only
stores a `routeId` reference. `deleteRun` cascades to `deleteRoute`;
backup/restore include routes. Offline saves queue in `localStorage` and relink
on next load via `flushPendingRoutes` (run carries a temp
`routeTmp`/`routePending`).

The `run_routes.stats` JSONB is a free-form sidecar: besides the summary
`{km,durationSec,elevation,avgPace}`, a run also stores its **HR
stream** there as `stats.hrSamples: {bpm,t}[]` (NOT projected onto GPS points,
so HR fidelity is decoupled from `simplify()`'s point thinning), stored
**compacted** (`compactHrSamples`): folded to ~1Hz, then a stretch at one bpm
keeps only its first sample plus a keep-alive every `HR_KEEPALIVE_MS` (5 s), so
a longer silence is a real dropout. It is a step function, and every reader
goes through `readRunTrace` (or the coach's `runDigest.ts`), which expands it
first so analytics see an even 1Hz stream; dense legacy rows pass through unchanged.
`hr`/`hrMax` are taken from the full stream before compaction. Stored routes
are simplified at `ROUTE_SIMPLIFY_M` (3 m), close enough to the full trace that
splits land near the distance measured live.
Sources: a BLE-strap run (`LiveRunTracker.handleSave` from `rt.hrSamples`), a
HealthKit import (Apple Watch route + HR series), a Health Connect import (HR
series, no route), and file imports (GPX/TCX/FIT HR). All imports funnel
through `persistImportedRoute` (`src/imports/persistRoutes.ts`), which folds
`ImportedRun.hrSamples` into the sidecar; the two pure cleaners for raw native
payloads are `normalizeRoutePoints`/`normalizeHrSamples`
(`src/imports/series.ts`).

**A run with GPS points rides `routeId`; an HR-only sidecar (HR but no route —
the common Health Connect case) rides a SEPARATE `hrRouteId`** so History's map
button (gated on `routeId`) never offers a blank map, while `RunDetailModal`
still fetches it (`useRouteTrace` resolves `routeId ?? hrRouteId`) to draw the
HR chart + time-in-zone card (that card is NOT gated on GPS). `deleteRun`
cascades both; the `RunReview` prefill carries `hrRouteId`. Unknown JSONB key →
forward/backward safe, and backup/restore/pending-queue carry it free. To store
more per-run series later, extend this sidecar rather than widening the
4-tuple.

Because that stream can be hundreds of KB on a long run,
`getRoute(id, withStats)` / `useRouteTrace(run, {withStats})` gate the `stats`
fetch: map-only surfaces (History's route preview) pass `false`, only
`RunDetailModal` passes `true`. Keep new map-only consumers on
`withStats:false`.

## Per-run analytics (`src/modals/RunDetailModal.tsx`)

Tap a run in History or the Dashboard recent-runs list (`RunRow` has an
optional `onClick`; hub seam `shared.openRunDetail`, guarded on arg shape) →
full-screen map + a combined elevation/pace/HR `ComposedChart` (toggleable
series) + per-km split table + HR time-in-zone card + stat tiles. All
chart/table data is derived at render by **pure, tested helpers**:
`buildRunSeries` (`src/utils/runSeries.ts`, cumulative distance + smoothed pace
+ timestamp-aligned HR), `buildSplits` (`src/utils/runSplits.ts`), and
`timeInZones` (`src/utils/hr.ts`, reuses `runZoneIndex`/`HR_ZONES`). Both
series helpers read `flattenTrack`'s `cumKm`, which is the same walk as
`distanceKm` (`walkTrack` in `src/utils/geo.ts`): the chart axis and splits end
at exactly the run's distance. Don't re-roll another.

**Pace smoothing uses a rolling ~200m DISTANCE window, not a time window:**
stored points are Douglas-Peucker-thinned so they're sparse/uneven in time, and
a fixed time window left pace null (an intermittent line) on straight sparsely
sampled stretches. The trace is fetched via the shared `useRouteTrace` hook
(`src/hooks/`); the derived chart/table/zone data is `useMemo`'d on the trace
(the modal re-renders on unrelated hub state + every toggle click).

**Chart gotchas:** the distance x-axis MUST be `type="number"`
(post-`simplify` points are unevenly km-spaced; a categorical axis misplaces
them), and every series needs its own `yAxisId` matching a `<YAxis>` (recharts
errors otherwise) — both guarded by the render test in
`RunDetailModal.test.tsx`. HR series/cards render only when `stats.hrSamples`
is present (degrade gracefully otherwise).

**Chart↔map link:** the map passes `endpoints` (distinct start/finish markers,
replacing the live head dot) and a `highlight` point; hovering/tapping the
chart sets a `cursor` (a single nullable **index**, derived-during-render +
clamped to the trace), and `RunChart` (`memo`'d, with a stable `onCursor`)
reports recharts' `activeTooltipIndex`. **Gotcha:** recharts v3 hands that
index back as a STRING (`String(clampedIndex)`) for Line/Area/Composed charts,
so coerce it through `activeIndexFromChartState` (a `typeof === "number"` check
is always false → a permanently-null cursor). This works ONLY because
`buildRunSeries` and `flattenTrack` emit one row per real point in the same
order, so `series[i]` and `flat[i]` are the same point — an invariant locked by
a test in `RunDetailModal.test.tsx`. Use the index, never `activeLabel`
(float-matching the numeric axis). The exported `Readout` shows the highlighted
point's stats with a fixed min-height (no layout shift); `onPick` maps a map
tap back to the nearest `flat` point.

## Geo math

`src/utils/geo.ts` (haversine, jitter-gated `distanceKm`, hysteresis
`elevGainM`, Douglas–Peucker `simplify`, `segments`). A point is the tuple
`[lat, lng, tEpochMs, alt|null]`; a `null` entry is a GAP marker: distance
bridges it with the straight line to the next fix (the minimum actually
covered), but nothing *drawn or windowed* crosses it (map lines, pace smoothing,
best efforts cut at `segStart`). Phone GPS altitude glitches by 100-400m for a few fixes and back, and
the hysteresis band can't tell a glitch's recovery from a climb (a real ~800m
race logged 1618m). So altitudes first pass `altitudeGate`: a reading further
than 15m + 1 m/s × elapsed time from the last accepted one is dropped (nulled
in `flattenTrack`, so the chart and splits skip it too). It is ported to
`runDigest.ts` and the native fold (`foldElevation` in the
background-geolocation patch); keep all three in step.

A GPS run saves its moving clock minus the idle ENDS only: `idleBounds`
(`src/utils/idleEdges.ts`) finds where the runner set off and arrived (movement
held over 60s at ≥0.5 m/s AND ≥40% of the speed the run held for three quarters
of its time — warm-up GPS drift reads 0.7-0.9 m/s, so the absolute floor alone
let it through; stationary fixes are jitter-dropped, so idling reads as one
slow leg) and the stopped screen shows the trimmed time. `trimIdleEnds` also
cuts the saved trace to the departure/arrival fixes, so the drift recorded while
standing there is not distance either (the km is `distanceKm` of the cut trace). The split table
(`buildSplits`, ported in `runDigest.ts`) honours the same edges: km marks stay
on the run's whole distance, but each split's pace is its moving time over its
moving distance, so neither the idle time nor the drift distance lands in km 1
or the last split. Mid-run stops stay counted,
like an official race time; an end already moving at its first/last fix trims
nothing, so GPS warm-up while running is never cut. A manual pause inside an idle
end already stopped the clock and is not trimmed twice; one mid-run changes
nothing. Paused time with no known position (older recovery buffers) is credited
against the trim.

**One window.** Time and distance were trimmed while heart rate and climb were
still taken off the whole recording, so the edges now belong to the recording and
not to each figure:

- **Save**: `finishRecording` (`src/utils/recording.ts`) runs once, in
  `useRunTracker`'s `stop`. From then on the hook returns the finished run's
  `points`, `stats` and `hrSamples` and never the raw ones. A new figure goes in
  `finishRecording`. `recordingStartedAt()` is the one raw instant left, the key
  of the live row and of the cheers; the saved `startedAt` is the run's own start.
- **Heart rate**: `resolveRunHr` clips to the window it is given, because the
  native journal holds the whole recording. A post-run source is asked for the
  same window.
- **Read**: `readRunTrace` (`src/utils/runTrace.ts`, mirrored in `runDigest.ts`)
  is the only reader of a stored route's heart rate (lint). `clipToRun`
  (`_shared/coach/runWindow.ts`) drops what older rows recorded outside the run:
  an end keeps its samples only as far as the route's duration accounts for time
  the trace doesn't span.
- **Live**: `liveRecording` cuts the same start off what is shared while the run is
  still on (`docs/live-sharing.md`, "The clock starts when the runner does").
- **Pauses**: the ends are found on the trace with pauses closed up (time and ground),
  so a pause near an end costs no running. Paused at the line and stopped later,
  the run ends at the pause.
- **Known limit**: standing perfectly still after the finish leaves no fix at all
  (jitter is dropped), which the trace can't tell from lost GPS, so it isn't cut.
- **Older runs**: `src/hrWindowRepair.ts` corrects the saved average once per
  user, only where it is the whole stream's own average, never a typed one.
- **Guard**: `LiveRunTracker.trim.test.tsx` records one run with and without
  standing around it and compares the whole saved run and route, so a new field
  is covered without editing the test; `recording.property.test.ts` does the same
  over generated runs and pauses.

Map basemap: see "Map basemap (MapTiler)" below.

## `RouteMap` — the ONE shared map

`RouteMap` (`src/components/RouteMap.tsx`) is the one shared map component
(imperative Leaflet via refs, no react-leaflet, all markers inline SVG/CSS
divIcons — no PNG, CSP/native-WebView-safe). Additive props default inert so
History/LocationPicker are untouched: `endpoints`/`highlight`/`onPick` drive
the run-detail chart link (above). **Live nav-follow:** `follow` auto-centres
the head, but a user pan/zoom suspends it (`dragstart`/`zoomstart`, guarded
against our own `programmaticSetView` via a ref so a synchronous
`setView({animate:false})` isn't read as a gesture), reported via
`onFollowingChange`; bumping `recenterSignal` snaps back to the head at
`LIVE_DEFAULT_ZOOM` and re-arms follow. `LiveRunTracker` keeps the live map
`interactive`, shows a recenter FAB while `!following`, and bumps
`recenterSignal` on `visibilitychange`→visible (screen unlock / app
foreground) — the requested zoom reset on return from a locked screen. New
primitive-keyed effects (`[highlight?.lat, highlight?.lng]`,
`[recenterSignal]`) sit AFTER the track effect so they layer on top and never
fight the polyline redraw.

**The map's box can change size without a window resize, and Leaflet won't
notice.** It caches the container size and refreshes it only on a *window*
resize, so a map whose own box changes keeps framing the route into a box it no
longer has: when a run ends, the tracker's panel grows and the map shrinks under
it, and the fit computed against the taller box pushes the last stretch of the
track under the bottom edge — measured at 71px off a 612→412px map, top looking
perfectly fine. A `ResizeObserver` on the map element is the fix:
`invalidateSize` then re-apply the camera (`applyCamera` — the one rule: centre
the head while follow is armed, otherwise re-fit the stored bounds). It skips
the re-frame once `userMovedRef` says the user panned or zoomed — resizing under
someone who went looking at a corner must not yank them back.

**Full screen (`expandable`)** is the same mechanism's other customer: the map
element never moves in the DOM (so Leaflet is never torn down and the view
survives both directions) — the wrapper is two boxes, the outer keeping the
caller's size/rounding *in flow* so the page behind doesn't reflow, the inner
shell lifting to `position:fixed; inset:0` at `EXPANDED_Z` (above the bottom nav
and a host modal's content, below `ModalOverlay`'s z-2000 and the tracker's
z-1100 overlays). The ResizeObserver does the re-framing. It registers
`useDismissable`, so back/Escape leaves full screen before closing the modal
hosting it, and `onExpandedChange` lets a caller floating its own control over
the map (the tracker's recenter FAB) follow it out to the viewport. On:
`LiveRunTracker`, `RunDetailModal`, the History inline map.

## Native background tracking (the `geoSource` seam)

Browser tracking is foreground-only (screen must stay on). True background
recording runs in the **Capacitor shells** (Android + iOS) that swap the GPS
source behind `useRunTracker`'s interface. The hook never touches
`navigator.geolocation` directly — it goes through `geoSource`
(`src/geo/source.ts`), which picks `webSource` (`src/geo/web.ts`,
`navigator.geolocation`, unchanged web behaviour) or `nativeSource`
(`src/geo/native.ts`: @capacitor-community/background-geolocation — Android
foreground service / iOS background location mode — for `background:true`,
@capacitor/geolocation for the idle preview). Selection is by `isNative`
(`src/native.ts` → `Capacitor.isNativePlatform()`), which also sets
`window.__NATIVE_SHELL__` for the UI; `platform`/`isAndroid`/`isIos` (same
module) gate platform-exclusive integrations (Health Connect vs HealthKit) — a
synced preference naming the other platform's integration must degrade to
"off" locally, never render its UI.

**One bundle serves all** web + shells; `isNative` is false in any browser, so
the web build is unchanged — keep it that way. To add a GPS source, implement
the `isAvailable / watchPosition(onPos,onErr,{background}) / clearWatch`
interface and hand `onPos` a
`{coords:{latitude,longitude,altitude,accuracy}, timestamp}` object (see
`adaptBgLocation`). Native auth uses a deep link (`AUTH_DEEP_LINK` in
`src/supabase.ts`, completed in `App.tsx`; Android intent filter +
`CFBundleURLTypes` in `ios/App/App/Info.plist`). Build: `npx cap sync
android|ios` then `.github/workflows/release.yml` (one `v*` tag ships both
stores); the web S3/CloudFront deploy stays untouched.

## iOS shell (`ios/`)

The iOS shell is an **SPM** project (no CocoaPods) — `cap sync ios`
rewrites `ios/App/CapApp-SPM/Package.swift` and correctly excludes the
Android-only pianissimo Health Connect plugin (no `Package.swift`/ios dir). It
runs fine on Linux; only `xcodebuild` needs a Mac. Since Capacitor 9 the
framework is built from source: the manifest points at
`CapApp-SPM/symlinks/capacitor-ios`, a link `cap sync` creates to
`node_modules/@capacitor/ios` (ignored by git), and the same sync rewrites each
plugin's `Package.swift` in `node_modules` to use it, so always sync before
opening Xcode. Commit the Xcode workspace `Package.resolved` (the plugins' own
remote dependencies; regenerate it from Xcode after a plugin bump). SwiftPM can retain an old plugin manifest
by package identity after an npm upgrade; if it reports a Capacitor
constraint conflict, reset package caches or resolve with fresh DerivedData
rather than replacing Capacitor's generated package path.

App-local Swift plugins are NOT auto-registered: `MainViewController.swift`
(the storyboard's custom class) registers `HealthKitBridgePlugin` and
`LiveActivityPlugin` in `capacitorDidLoad()`. New Swift files must be
hand-added to `project.pbxproj` (build-file + file-ref + group + sources
phase); the project also carries a second native target,
`LiveActivityWidgetExtension` (WidgetKit appex embedded via the app target's
"Embed Foundation Extensions" phase, deployment target 16.4) — a file shared
with it (e.g. `RunActivityAttributes.swift`) needs a build-file entry in BOTH
Sources phases; `ios-pr.yml` (no-signing
Simulator build on PRs touching `ios/**`) is the compile check. Info.plist owns
the permission strings, `UIBackgroundModes` (`location`, `bluetooth-central`,
`audio` — guided-run voice prompts with the screen locked, docs/guided-workouts.md),
the deep-link scheme, and `ITSAppUsesNonExemptEncryption=false`;
`App.entitlements` carries the HealthKit capability.

The shell runs on the **UIScene lifecycle** (required from the iOS 27 SDK,
`docs/release.md`). The scene, not the process, owns the window and so the
WebView: iOS may disconnect a backgrounded scene to reclaim memory while the
process (and its native GPS/BLE journals) lives on, and reconnecting cold-boots
the JS. A "WebView restarted mid-run" on iOS is that, and the journals are the
recovery path, as on Android.

## Android permission gotchas

- **The permission prompt silently no-ops when Location Services are off:**
  `@capacitor/geolocation`'s `checkPermissions()`/`requestPermissions()` are
  gated *by the plugin itself* on the device's system Location toggle — they
  **reject immediately if it's off, before ever showing the OS permission
  dialog**. `getCurrentPosition()`/`watchPosition()` aren't gated that way:
  they request the runtime permission themselves, then (via Google Play
  Services) surface the system "turn on device location" dialog if needed.
  `ensureForegroundPermission` (`src/geo/native.ts`) uses `checkPermissions()`
  only as a fast-path "already granted" check and falls back to a real
  `getCurrentPosition()` probe — the one call that can actually show both
  dialogs — whenever that check doesn't succeed.
- **Precise vs approximate location hinges on `enableHighAccuracy`.** On
  Android 12+ the plugin picks the runtime permission from
  `enableHighAccuracy`: `false` requests the COARSE-only alias, so the OS
  dialog never shows the "Precise" toggle and the user can only grant
  *Approximate*. Run tracking needs FINE GPS, so
  `ensureForegroundPermission(highAccuracy)` defaults to `true` and the
  run-tracking call sites pass `true`; only Discover's "races near me" one-off
  passes `false` (approximate is enough — don't over-ask). The fast-path
  "already granted" check is accuracy-aware (`isFineGranted` for a precise ask,
  `isGranted` for coarse) so a user who previously granted only Approximate is
  routed back through the probe to re-offer precise. A resolved probe still
  returns `true` even if the user picks Approximate — choosing it degrades
  accuracy, it never blocks the run.
- **Background location (`ACCESS_BACKGROUND_LOCATION`) ships to all users.**
  Screen-off recording via the foreground service alone left minutes-long GPS
  holes on some devices once the WebView froze, so the permission is declared
  in the **main** manifest and requested for everyone. The Play declaration is
  **already approved** and `public/privacy.html` covers it — but read
  `docs/background-location.md` before touching this: materially changing the
  location use case would need a fresh Play re-declaration. Request flow (all
  Android): the prominent `BgLocationDisclosure` (a Play requirement, shown
  before the OS prompt, dismissable via "Not now") →
  `nativeSource.requestPermissions` runs `ensureForegroundPermission(true)`
  FIRST, then `ensureBackgroundLocationOnce()` (`src/geo/background.ts`,
  Android-only, once per install via `BG_LOC_ASKED_KEY`) → then
  `POST_NOTIFICATIONS`. On Android 11+ the background grant is a **Settings
  round-trip** ("Allow all the time") that cannot appear in the first dialog —
  so the disclosure shows an explicit bolded 3-step walkthrough
  (`login.bgLocation.step1/2/3`), gated on `isBackgroundLocationAvailable()`.
  A declined background grant **never blocks the run**.
  `RunPermissionsPlugin.kt`'s background-location methods keep the
  `isBackgroundLocationDeclared()` guard as defensive code.
- **`POST_NOTIFICATIONS` (Android 13+) is requested by the local
  `RunPermissions` plugin** (`android/.../RunPermissionsPlugin.kt`, registered
  in `MainActivity.java`), because neither geolocation plugin requests it and
  without it the foreground service's ongoing "recording run" notification is
  silently suppressed (the service still runs — recording is never blocked).
  The JS seam is `src/geo/notifications.ts`:
  `requestRunNotificationsOnce()` asks once per install (`REC_NOTIF_ASKED_KEY`)
  the first time a run starts — wired into `LiveRunTracker`'s `guardedStart` +
  `acceptDisclosure`, before the service starts. Below Android 13 it's a no-op.
- **Every native Start/Resume is gated on a live location check**
  (`guardedStart` in `LiveRunTracker`): after the disclosure, it `await`s
  `rt.requestPermissions()` (→ `ensureForegroundPermission`) and aborts if it
  returns false, so a run never enters the "tracking" state with a running
  clock and a blank map. That one call covers BOTH failure causes — permission
  not granted (OS prompt) and Location Services off (the `getCurrentPosition`
  probe surfaces the "turn on location" dialog) — and on denial sets
  `tracker.errors.permissionDeniedNative`. For a granted user with location on
  it fast-paths (a bare `checkPermissions()`, no dialog), so it's not a per-run
  nag. Don't drop this gate back to "start and hope" — the silent blank-map run
  was the bug.

## Sensor diagnostics — GPS + HR (dev-only, native)

The shell log (`ShellDiagLog.kt` → `src/diag/shellLog.ts`) exists because three
failures look the same from JS: the renderer reclaimed, the process killed, or JS
frozen in the background. Each stops the JS logs identically, so only the native
side can say which happened. The GPS log keeps fix metadata, never coordinates.

Hidden per-device ring buffers (`src/geo/trackLog.ts`, **never synced**) record
what a run's sensor streams actually did, merged into one timeline by
`getTrackLog` — they fail together and the question is always which stopped
first.

**Two buffers, not one**, because the streams arrive at rates ~15x apart: the
per-fix rows (`native-fix` / `fix` / `drop` / `gap`) go to `GEO_DIAG_LOG_KEY`
(cap `GEO_DIAG_LOG_MAX`) and everything else to `RUN_DIAG_LOG_KEY` (cap
`RUN_DIAG_LOG_MAX`). Sharing one cap meant ~33 minutes of GPS evicted the rows
that explain a run — `start`, the journal arming, every `hr-*` row — so the log
kept the stream that was working and dropped the one being diagnosed; a real
run came back with nothing but fixes. The split is **per-fix spam vs everything
else, not GPS vs HR**: `visible`/`hidden` and the run markers are context for
both streams and were crowded out just as badly. Size the event cap against a
**reconnect storm** (~1500 rows/h at `RETRY_MAX_MS`), not a healthy run
(~250/h) — the storm is the session worth reading. Rows carry a `seq`, seeded
past what is already stored so a restart can't rewind it, and `getTrackLog`
merges on it rather than on the wall clock, which can step backwards mid-run.

**GPS** — each raw `native-fix` arrival at the JS boundary, whether it was
kept (`fix`) or dropped (`drop`, with reason) or opened a `gap`, plus
permission/watch/foreground-background transitions. Instrumented in
`useRunTracker.ts` and `geo/native.ts`. Summary: max fix-gap **while hidden vs
visible**, the direct read on "do fixes stop when the screen is off".

**HR** — instrumented in `src/hr/ble.ts`, `hrJournal.ts` and `runHr.ts`,
because "it connects and then stops reading" can be any of four layers and they
are indistinguishable from the screen. Read the kinds in this order and the
failing layer names itself:

| kind | answers |
|---|---|
| `hr-beat` | are notifications still being **delivered to this JS**? (rolled up every 15s — one row per beat would fill the buffer in minutes) |
| `hr-stall` | the watchdog fired: `delivery-stall` = the **native GATT callback still sees beats**, so only delivery stopped; `link-dead` = the callback is quiet too; `late-fire` = the WebView was frozen and the verdict is worthless. `sinceMs` is the native beat's age |
| `hr-connect` | did the reconnect get back in? `disconnected by peer` vs `(watchdog teardown)` separates the strap dropping from our own teardown; a failure carries the plugin's real error, so a GATT 133 never reads as a timeout |
| `hr-scan` | re-discovery: `found` / `none`, and **`throttled`** = Android's scan allowance is why we couldn't get back |
| `hr-journal` | was the native journal armed for this stretch? |
| `hr-save` | what survived: `live=` / `journal=` / `merged=` counts and coverage vs the gate. **`journal` >> `live` means the link was healthy and JS was not being fed** |
| `power` | which regime the run recorded under (`saver=` / `unrestricted=`), at Start and on each backgrounding. Battery Saver makes Android freeze and kill background processes far more readily, and that reaches the BLE link and the fix stream alike. Stamped with the moment described, not the bridge reply — backgrounded, the reply may not run until the next foreground. The summary reports `first → last`, because Saver is exactly what flips on mid-run |

Logging is a **no-op until enabled** (`isGeoDebugEnabled`, cached in-module so
the per-fix and per-beat cost is nil when off). Viewer is
`src/views/TrackDiagLog.tsx` — revealed by the SAME Settings → Connections
title 5-tap as the watch sync log (`revealTap` flips `setGeoDebug` too). Raw +
English-only (a debug surface, not wired through i18n), mirroring
`WatchSyncLog`.

## npm dependency patches (`patches/`)

Applied by `postinstall` → `patch-package`; native plugin modules compile
straight out of `node_modules` (`android/capacitor.settings.gradle`, and
`ios/App/CapApp-SPM/Package.swift` on iOS), so a committed patch reaches every
local and CI build. A patch only applies to the exact version it was cut from.

### `@capacitor/android` (plugin calls from our own page only)

`useLegacyBridge` (which background-geolocation needs) exposes `androidBridge`
through `addJavascriptInterface`, and Android injects that into **every** frame
with no origin check, so the framed captcha page and Cloudflare's script inside
it could call any plugin. The patch makes `MessageHandler` refuse a message that
doesn't start with a random per-bridge token, which `Bridge` puts in the start
script (`window.CapacitorBridgeToken`, run for the app's own origin only) and
`native-bridge.js` prepends. Replies are untouched. iOS checks the main frame
itself. All three files must move together: a missing half means no plugin works
at all (`src/androidBridgePatch.test.ts`). A Cordova plugin would need
the token too (`@capacitor/core/cordova.js` posts without it); none is installed.

### `@capacitor-community/bluetooth-le` (HR journal + live relay + autoConnect)

Adds `setHrJournal` / `getHrJournal` / `clearHrJournal` and, in
`startNotifications`' notify callback, one line that appends a Heart Rate
Measurement to `run_hr_journal.jsonl` before it reaches the bridge. The reason
is the same one behind the fix journal above: the GATT callback keeps firing
while the WebView is frozen, but `notifyListeners` reaches nothing, so a
backgrounded run recorded no heart rate at all. Guarded on an armed flag and on
the `0x2A37` characteristic, so nothing else in the app is ever journalled, and
wrapped so a write failure can never cost the sample itself. Consumed by
`src/hr/hrJournal.ts` — `docs/health-integrations.md`.

The patch also plumbs an **`autoConnect`** option through `BluetoothLe.connect`
into `Device.connect` (upstream hardcodes `connectGatt(context, false, …)` in all
three SDK branches and exposes no option). It is Android-only — CoreBluetooth
already retries until cancelled, and iOS/web ignore the unknown option — and the
connection timeout stays armed even for an autoConnect call, deliberately: see
`docs/health-integrations.md` for why removing it would wedge the client's one
call queue. Upstream will not make this redundant either, so carry it forward on
every version bump alongside the journal hunks.

The same callback also **relays** each beat (`relayHrMeasurement`): bpm parsed
natively — `parseHrBpm` mirrors `parseHrMeasurement` in `src/utils/hr.ts`,
including 0 bpm meaning no skin contact — and broadcast on
`solutions.camboulive.run.HR_SAMPLE`, `setPackage`d to the app so it never
leaves it, behind the same armed flag. That is what keeps heart rate on the
lock-screen run notification once JS is frozen; the receiving half is change (6)
of the background-geolocation patch below, which explains why a JS push could
never do it.

### `@capacitor-community/apple-sign-in` (iPad sheet + error codes)

Upstream 7.1.0 builds its `ASAuthorizationController` off the main thread with
no `presentationContextProvider`, which iPad needs to present the sheet. The patch performs the request on the main queue
anchored to the WebView's window, rejects with the `ASAuthorizationError` code
(`1001` = cancelled; the description is localized), and replaces the
force-unwrapped token fields with a rejection. Detail: `docs/release.md`
("Sign in with Apple").

### Android build files of the two pre-Capacitor-9 plugins

`@capacitor-community/apple-sign-in` 7.1.0 and
`@pianissimoproject/capacitor-health-connect` 0.7.1 have no Capacitor 9 release,
and their `android/build.gradle` does not configure under AGP 9: it names
`proguard-android.txt` (refused), sets a library `targetSdkVersion`, and
health-connect also applies `kotlin-android` with its own Kotlin 1.8 plugin,
which AGP 9's built-in Kotlin rejects. Each patch rewrites that one file the way
the Capacitor 9 plugins do (`lint {}`, `proguard-android-optimize.txt`,
`kotlin { jvmToolchain(21) }`, no Kotlin plugin). Re-check on a bump; drop the
hunk once upstream ships its own.

### `@capacitor/geolocation` (no location button)

9.0 ships the Android 17 `<os-location-button>` element, which we do not use,
and switches it on at every launch. The patch removes both halves; the version
is pinned exactly so it matches.

- **JS:** the entry point loads `location-button.js` (about 226 kB minified) as
  an unawaited dynamic import: a cost on every web visit, and an unhandled
  rejection when the fetch fails. Removed from `dist/esm/index.js`.
- **Android:** `GeolocationPlugin.load()` installs web-message listeners and an
  overlay container beside the WebView, and `handleOnResume` pokes that
  container, which holds the WebView. `MainActivity` destroys the WebView when
  the renderer is reclaimed during a run, and that resume call then throws
  (`postVisualStateCallback` on a destroyed WebView), killing the process and
  the recording. The patch removes everything button-related from
  `GeolocationPlugin.kt` (registry, overlay controller, its plugin methods),
  leaving the 8.x plugin; with nothing reaching it, R8 drops Compose and the
  overlay library (about 1.9 MB of the release AAB). The app manifest also
  removes the `USE_LOCATION_BUTTON` permission the library merges in.

On a bump, re-check `load()` and the lifecycle hooks for anything new that
touches the WebView, and that `androidx.compose` stays out of the release
`mapping.txt`.

## The iOS 16.4 compatibility floor

`IPHONEOS_DEPLOYMENT_TARGET` is **16.4**. Capacitor 9 requires iOS 16, and 16.4
rather than 16.0 because every iPhone that runs 16.0 can update to 16.7, and
16.4 is where JavaScriptCore gained regex lookbehind, so no dependency needs a
patch for one any more. Devices stuck on iOS 15 (iPhone 6s, 7, first SE, some
iPads) keep the last build they installed and get no further update; the update
gate cannot tell them apart (`docs/release.md`, "Build numbers & the update
gate").

Two things have to agree, and only the first is enforced:

1. **Syntax: `build.target` in `vite.config.ts`.** WKWebView's JS engine *is*
   the OS version, so an iPhone on iOS 16.4 runs a Safari 16.4 engine no matter
   how current the app is. The target pins `safari16.4`/`ios16.4` (today equal
   to Vite's `baseline-widely-available`, pinned so a Vite bump cannot move it),
   and `src/iosCompat.test.ts` fails CI if it ever drifts past
   `IPHONEOS_DEPLOYMENT_TARGET`. Raise both together, never just one. One bundle
   serves the web too, so the same floor applies to Safari on the website:
   below 16.4 the site still loads, but the coach chunk (the markdown parser
   uses lookbehind) fails to parse; `ChunkLoadBoundary` treats that as a failed
   load, so the coach closes with a toast instead of crashing.
   `build.cssTarget` stays at the old values so the stylesheet is unchanged.
2. **Runtime APIs: nothing.** A target lowers syntax; it never polyfills a
   method. **An API newer than the floor is invisible to the build**, so it
   stays a review question (`ctx.letterSpacing` is iOS 18, the Screen Wake Lock
   API 18.4). If a dependency ever pulls one in that matters, polyfill at the
   `main.tsx` entry or raise the floor, and `build.target` with it.

   **Android has no such floor.** `minSdkVersion` says nothing about the WebView,
   which is a separate Play-updated app: Android 11 with WebView **Chrome 90** has
   been seen in crash reports. `src/polyfills.ts` (first import of `main.tsx`)
   installs, only when missing, the APIs the bundle calls that Chrome 90 lacks:
   `Array.prototype.at`, `Object.hasOwn`, `structuredClone` (plain data only) and
   `crypto.randomUUID`. It stops crashes, not degraded looks: Tailwind 4 puts its
   CSS in `@layer` (Chrome 99) and expects Chrome 111, so an older WebView renders
   the app largely unstyled.

### `@capacitor-community/background-geolocation`

Nine independent changes.
(1) Lifecycle NPE fix: it crashed in production ("Unable to pause activity" →
NPE at `Bridge.getPermissionStates`, Bridge.java:1217) because its
`handleOnPause`/`handleOnResume` call `getPermissionState("location")` — the
annotation-reflection path — on every activity pause/resume; the patch computes
the same both-granted COARSE+FINE check via
`ActivityCompat.checkSelfPermission` in a try/catch instead.
(2) Lock-screen live run stats: an `updateNotification({title, message,
chronometerStartMs?, km?, paceSecPerKm?, hr?, hrAtMs?, tracking?})` plugin
method (upstream has no post-start notification API) that rebuilds the
foreground-service notification (extracted `buildNotification` helper;
`VISIBILITY_PUBLIC`, `setOnlyAlertOnce`, optional OS-rendered chronometer) and
re-posts it via the service binder with the same NOTIFICATION_ID, resolving
`{updated}` so a push that raced ahead of `addWatcher` gets retried by the JS
seam (`src/geo/liveNotification.ts`). The `km`/`pace`/`hr`/`tracking` fields
seed the patch's own renderer (`seedLiveStats` / `onLiveLocation`), which folds
each incoming fix into the distance and re-posts without JS — see the
lock-screen section above for why that has to be native.
(3) Fix journal: every fix that live renderer accepts is also appended to
`run_fix_journal.jsonl` (app files dir, size-capped, best-effort), with
`getFixJournal`/`clearFixJournal` plugin methods — the crash-recovery layer
that survives process death (see *Crash recovery* above). Lines parse
individually so a torn last write costs one point, not the file.
**The append runs on its own single thread, and that is not a detail.**
`ServiceReceiver.onReceive` is delivered on the **main** thread
(`LocalBroadcastManager` posts to the main looper), so journalling inline — as
it did from v1.12.0 — put a synchronous file open/append/close on the **UI
thread for every accepted fix**: ~0.5 Hz, for the whole of a run, against a
file that grows all run. A stalled UI thread does not present as a stalled UI
thread. WebView content is composited on it, so the last painted frame stays on
screen while input dispatch stops — which reads exactly as "the recorder is
frozen, the clock is stuck and every control is dead", the symptom three
separate fixes attributed to the WebView renderer being reclaimed. Nothing may
be added to this path that blocks. The trade is deliberate and small: a process
killed with appends still queued loses the newest point or two (2s apart, and
also in the localStorage buffer), where an ANR loses the entire run.
(4) `LIVE_FIX` relay: every accepted fix is ALSO re-broadcast on the app-owned
LocalBroadcast action `solutions.camboulive.run.LIVE_FIX` with the fold's own
derived numbers (km, durationSec, curPace, gap flag), consumed by the
app-local `LivePublishPlugin.kt` for screen-off live-share uploads
(`docs/live-sharing.md`). One native fold, three consumers — never duplicate
the acceptance gates. The action string is duplicated in the Kotlin plugin;
keep them in step.
(5) **The tap target is built once and cached** (`contentIntent()`), and this
is not a tidy-up. Upstream built it inline with `FLAG_CANCEL_CURRENT`, which is
harmless when the notification is posted once per run — but change (2) re-posts
it on **every accepted fix**, so roughly every two seconds it cancelled the very
PendingIntent the displayed notification was holding. Cancelling invalidates
the record for everyone pointing at it, SystemUI included: a lock-screen tap
captures the PendingIntent *before* the keyguard is dismissed and sends it
*after*, by which time it had been cancelled — the send failed silently and the
shade just collapsed. **Tapping the run notification did nothing at all**, and
the same loop was cancelling the guided-workout notification's tap target too,
because PendingIntent identity is (package, request code, `Intent.filterEquals`)
and both resolve `getLaunchIntentForPackage` at request code 0. Hence the cache,
`FLAG_UPDATE_CURRENT` instead of `FLAG_CANCEL_CURRENT`, a request code of its
own, and `NEW_TASK | CLEAR_TOP` — the flags `IndoorSessionService.kt` has always
opened correctly with. **Never rebuild a PendingIntent on a notification that
re-posts.**
(6) **HR is relayed natively, and travels the opposite way to everything else
here**: the patched `bluetooth-le` plugin broadcasts each parsed beat on the
package-restricted, app-owned action `solutions.camboulive.run.HR_SAMPLE`, and
this plugin folds it into the live stats (`onHrSample`, re-posting at most every
`LIVE_HR_RENDER_MIN_MS`). It has to work that way. A JS push carries the
timestamp of the **sample**, and JS stops seeing beats the moment the WebView is
frozen — so the reading it re-seeded aged past `LIVE_HR_STALE_MS` (90s) and the
renderer dropped HR mid-run. Pushing more often cannot fix that (the fix that
tried, #207): the sample was old, not the push. A GATT callback keeps firing
when nothing else does, which is the same premise the HR journal is built on.
Consequently `seedLiveStats` **never lets a JS push overwrite or clear a fresher
relayed beat** — it compares timestamps — or the frozen end would hold a veto
over the live one; a sensor that really stopped ages out through
`LIVE_HR_STALE_MS` as before. The action string is duplicated in `BluetoothLe.kt`;
keep them in step.
(7) The native fold runs BEFORE the saved-call lookup in `ServiceReceiver`,
not just before the bridge hop: a WebView reload releases saved calls while
the service keeps broadcasting, and gating on the call silently froze the
notification, the journal and the relay for the rest of the run. The receiver
is also held in a field and unregistered in `handleOnDestroy` — the manager is
application-scoped, so a destroyed instance's receiver would otherwise survive
activity recreation and double-fold every fix.
Numbers cross the
bridge as JSON, so **read them with the patch's `optNumber`, never
`PluginCall.getDouble`**: `getDouble` only unwraps Double/Float/Integer, and any
epoch-ms value arrives as a `Long` — which is how `chronometerStartMs` was
silently dropped (no ticking clock) until this was found. The
dependency is **pinned exact** (no `^`) so the patch always matches; on a
version bump, check whether upstream fixed the lifecycle permission check (repo
issue tracker was silent as of 1.2.26; 2.0.1 still has it, and 1.3.1 only moved the
service's `startForeground` into a `promote()` it also calls on permission grant —
see its issues #153 and #156), then regenerate
(`npx patch-package @capacitor-community/background-geolocation`) or delete the
patch.

(8) **Large-type run stats**, for a phone read at arm's length in an armband:
the run-stats notification (every `updateNotification` / native re-render, not
the initial "recording" notice) uses `DecoratedCustomViewStyle` with the
library's own `run_notification_collapsed` / `_expanded` layouts. Each
` · ` segment of the message becomes one auto-sized cell (numbers full size,
units shrunk), so the separator in `buildRunNotificationContent` is a layout
contract. The lock screen shows the **collapsed** view (Android only
system-expands in the unlocked shade), capped at 48dp on Android 12+: a small
title + chronometer line over one row of cells. The expanded view has a large
chronometer over a 2x2 grid. Any failure building them falls back to plain text.

(9) **Foreground state is tracked, not assumed.** `promote()` records whether
`startForeground` succeeded; the service never posts the run notification while
it isn't foreground, and `ensureForeground()` (handleOnResume, `updateNotification`)
retries a refused promotion and re-requests location — see *Started behind a
locked screen*.

## Android release builds & R8

`android/app/build.gradle` keeps `minifyEnabled true`, `shrinkResources true`,
and the optimized default ProGuard file for `release`. R8 runs in its default
*full mode*, which strips runtime annotation data unless the annotation class
itself is kept. That once broke Capacitor's reflection-based permission
machinery in production (NPE at `Bridge.getPermissionStates`, hit both by
background-geolocation's lifecycle hooks — the `patches/` workaround — and by
`Geolocation.checkPermissions()`/`watchPosition()` when the live tracker
opens). Capacitor's consumer rules now keep those annotation classes, and
`android/app/proguard-rules.pro` restates the keeps plus the
runtime-annotation attributes. The build also uses AGP 9's default optimized
resource shrinking and `-repackageclasses` for size (Play
Console's "R8 configuration" panel lists all three). Classes Capacitor loads by
name (`capacitor.plugins.json`) extend `Plugin` and are kept, so repackaging
never renames them. **A resource looked up by name (`getIdentifier`) must be
listed in `res/raw/keep.xml`**: the optimized shrinker does not match string
constants in code, so an unlisted one silently disappears (the run
notification's icon string did; `src/androidKeepResources.test.ts`). If a
release build crashes in reflection, add a narrow keep rule; reverting to
`android.enableR8.fullMode=false` is the emergency switch.
Add further narrow library-specific keep rules only when a
release build or on-device test demonstrates a reflection requirement (checked:
the ION geolocation AAR that @capacitor/geolocation 7+ wraps ships no consumer
rules but does no reflection). Debug builds stay unminified; `android-pr.yml`
also runs `bundleRelease` so PR CI compiles R8 — but a green build does NOT
prove runtime correctness: R8 stripping a reflectively-used class/method still
builds successfully and only crashes on-device, so validate release behaviour
on a device before shipping. Because the release AAB is obfuscated,
`release.yml` uploads the per-build R8 `mapping.txt` (artifact
`running-coach-mapping-<code>`) — it's the only way to deobfuscate native crash
stacks (PostHog `captureError`) and is regenerated each build, so never rely on
it surviving elsewhere.

## Native rules (summarised in CLAUDE.md)

The incident-derived rules every native change must respect.

**Seams:** all GPS goes through `geoSource` (`src/geo/source.ts`) behind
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

**A live BLE link is alive when the GATT CALLBACK says so, not when this JS
last heard from it.** The callback runs in the app process and keeps firing
while delivery to the WebView stalls (a backgrounded run held up by the
location service), so it is the one truth source for data (the HR journal),
liveness (`getHrLastBeat`, read by `ble.ts`'s stall watchdog) and display (the
per-beat relay both foreground services render). Never let a JS-side silence
tear a link down on its own: the reconnect loses the beats the healthy link
was still delivering and lands in Android's scan throttle.

**An exception escaping a plugin's coroutine KILLS THE PROCESS** — the app just
closes, with no overlay and no rejected promise for a JS `catch` to see. Gate
every native call on its own availability check (`healthConnectSource`), and
patch a plugin that `launch`es without a `catch` (`patches/`); a local plugin
catches inside each coroutine (`WatchImportPlugin`).

**Anything that must keep working with the screen off rides the accepted-GPS-fix
render path, never a timer** — background JS timers are throttled to a crawl,
which is exactly when a run is being recorded. The lock-screen notification
(`useRunTracker`) and live-sharing uploads (`docs/live-sharing.md`) both do
this; a stationary runner emits no fixes, so the *consumer* owns staleness.

**Synced preferences vs per-device grants:** OS permissions and device
pairings are per-install. A synced setting (`hrMethod`, `watchImport`) is a
*preference*; check the local per-device marker before touching any native
bridge.

**A backgrounded WebView keeps EXECUTING while a foreground service holds the
process** (measured on a real run, `docs/live-tracking.md`): JS runs unbroken
with the screen off — fixes accepted every ~2s — and taps land on the live
state behind a stale picture. **Never diagnose "frozen UI" as "dead app"**;
the two are indistinguishable by eye, so check the diagnostics, never the
screen. And **never diagnose it from the screen's own layer either**: Android
System WebView is a Play-updated system app that can regress underneath a build
that hasn't changed. Establish WHICH layer stalled before attempting a fix.

**Backgrounded Android may run no JS** when nothing holds the process (a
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

**The per-fix native path runs on the MAIN thread** (`LocalBroadcastManager`
delivers on the main looper), so nothing on it may block — no disk, no network,
no lock held across either. A stalled UI thread looks exactly like a dead
WebView (content is composited on it, so the last frame stays up while input
dispatch stops), so a blocking write reads as the renderer being reclaimed.
Detail: `docs/live-tracking.md`.

**Shell diagnostics** (`ShellDiagLog.kt` → `src/diag/shellLog.ts`) record what
died — renderer, process, or nothing — because the JS logs stop identically in
all three. Always on natively; filed to `shell_diagnostics` only from the
developer log's Send button, never automatically.

**A notification that re-posts must not rebuild its `PendingIntent`.** Cache
it and use `FLAG_UPDATE_CURRENT`: `FLAG_CANCEL_CURRENT` invalidates the record
every holder points at, SystemUI included, so a re-posting notification
cancels its own tap target — and any other notification sharing the key
(package, request code, `Intent.filterEquals`).

**A background app cannot start an activity** (Android 10+; a foreground service
is not an exemption), and tearing the activity down stops the plugins' services
with it — including the one recording the run. So a background recovery path
must never relaunch or `finish()`: destroy what the platform forces you to,
leave the process alone (it is what is still recording), and defer the rebuild
to the next foreground. Detail: `docs/indoor-sessions.md`.

**`navigator.wakeLock` does not exist in either WebView** (browser-only), so it
holds the screen on the web and nowhere else. Don't "fix" that by pinning the
display on native — a run is recorded screen-off in a pocket and the battery is
the constraint. Native recording must survive backgrounding instead. The one
screen-on surface is one read *while in use* (the stretch player), through
`useKeepAwake` (keep-awake plugin on native); never a recorder.

**A foreground service holds the app process, NOT the WebView renderer.** The
renderer is a separate sandboxed process, and its default priority policy is
*waived* as soon as the WebView stops being visible — so a backgrounded
recording screen is the low-memory killer's first pick however many foreground
services are running. `MainActivity` pins it with
`setRendererPriorityPolicy(RENDERER_PRIORITY_IMPORTANT, false)`; keep both
halves when adding anything that must survive backgrounding, and keep
`onRenderProcessGone` as the net, since the policy raises the renderer's
standing rather than making it unkillable. Detail: `docs/indoor-sessions.md`.

## Map tiles (rule summarised in CLAUDE.md)

**Map tiles go through `cachedTileLayer`** (`src/components/cachedTileLayer.ts`;
cache-first IndexedDB, 30-day TTL, stale fallback offline; lint). The one exception
is the public `/watch/` pages (`cacheTiles={false}`): a stranger's device gets
nothing stored they didn't ask for, and their layer is `uncachedTileLayer`,
never a bare `L.tileLayer` (`docs/live-sharing.md`).

## Map basemap (MapTiler)

Run tracking renders the route on [MapTiler](https://www.maptiler.com/) tiles.
Without `VITE_MAPTILER_KEY` the tracker still records the run; only the basemap
is missing (the app shows a small "needs key" notice). Raw OpenStreetMap tiles
are intentionally not used: the OSMF tile policy disallows them for a
multi-user app.

- **Style:** a built-in slug (`streets-v2`), set once in `src/constants.ts`
  (`MAP_TILE_URL`) and shared by every map surface. Built-in slugs ship
  pre-rendered raster tiles on every plan and work with any valid key. A
  **custom** style is not a drop-in swap: its vector `style.json` is free, but
  its raster `.../256/{z}/{x}/{y}.png` endpoint returns 403 on the free plan
  (server-side rasterizing is a paid feature). Adopting one means upgrading the
  plan and pointing `MAP_TILE_URL` at `.../maps/<id>/256/...`, or rendering it
  as vector via MapLibre GL.
- **Key:** `VITE_MAPTILER_KEY` is a build-time variable. CI: a repository secret
  read by `deploy.yml` and `deploy-pr.yml` (it takes effect on the next deploy).
  Local: a gitignored `.env.local`.
- **A `VITE_*` value is not a secret in the deployed app**: Vite inlines it into
  the public bundle, so the real protection is restricting the key to your
  origin(s) in the MapTiler dashboard (Account → Keys → Allowed origins). PR
  previews share the production origin, so one entry covers them. Never use an
  unrestricted key.
- **Android:** the Capacitor WebView loads from `https://localhost`, so a key
  restricted only to the production domain returns "Invalid key" and tiles
  don't render (the run still records). Also allow `https://localhost` and
  `http://localhost`.
