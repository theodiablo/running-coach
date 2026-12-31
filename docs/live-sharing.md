# Live run sharing

Opt-in, free, one switch: while a run is recording, the phone broadcasts the
route so far, and anyone holding the runner's **standing share link** can watch
it happen — as can the runner's own other signed-in sessions. Off by default;
nothing is sent mid-run unless the switch is on.

**The link is the runner's, not the run's** (2026-09). It is claimed once, kept
in `live_share_tokens`, and reused by every run they share, so there is nothing
to send before a run. Replacing it is the revocation. That reverses the original
"per run, never a standing address" decision on purpose — what makes it safe is
below, and it is not the UI: it is that the token stopped being a column the
client writes.

Shipped premium-gated, then unveiled free for every signed-in account
(2026-08) — see `docs/monetization.md`. Nothing about the transport, cadence,
staleness model or cleanup below changed; only who may `insert` a row did.

Two layers, and they are authorized completely differently. The same-account
broadcast is `auth.uid() = user_id` and nothing else. The public link is a
capability token and nothing else. Neither knows about the other, which is why
the second one could be added without touching the cadence, the cleanup, or the
staleness model. Public links are **"Sharing with someone else"** below.

## Shape

| Piece | File |
|---|---|
| Table, RLS | `supabase/migrations/20260727135028_live_runs.sql`, premium gate dropped in `20260818184235_live_runs_drop_premium_gate.sql` |
| Share-token column (legacy, pre-v4; dropped) | `supabase/migrations/20260804190422_live_runs_share_token.sql`, `20261219221629_live_runs_retire_legacy.sql` |
| Token ledger, `share_public`, `rotate_share_link` | `supabase/migrations/20260913100620_live_share_tokens.sql` |
| Claiming / replacing / caching the link | `src/live/shareLinkStore.ts` |
| Recorder (writes + cleanup) | `src/live/publisher.ts` |
| Toggle, link controls, publish effect, teardown | `src/modals/LiveRunTracker.tsx` (link UI in `LiveShareSheet`) |
| Link state + panel (recorder, onboarding, Home) | `src/hooks/useShareLink.ts`, `src/components/ShareLinkPanel.tsx` |
| Race-day onboarding and Home | `src/utils/raceDay.ts`, `src/components/RaceDayCard.tsx`, `src/geo/readiness.ts` |
| Watcher (subscribe/poll) | `src/hooks/useLiveRun.ts` |
| Broadcast ping trigger, topic policy | `supabase/migrations/20261219090302_live_runs_broadcast.sql` |
| Dashboard banner | `src/views/Dashboard.tsx` |
| Watch display (shared by both surfaces) | `src/components/LiveWatchView.tsx` |
| In-app watch screen | `src/modals/LiveWatchModal.tsx` |
| Token minting, URL shape, public read | `src/live/shareLink.ts` |
| Token contract (Deno + browser) | `supabase/functions/_shared/liveShare.ts` |
| Public read endpoint | `supabase/functions/live-watch/index.ts` |
| Public `/watch/:token` page | `src/watch/PublicWatch.tsx` |
| Follow list (`/watch/`), its map, the Follow sheet | `src/watch/MultiWatch.tsx`, `src/watch/MultiRunnerMap.tsx`, `src/watch/Follow.tsx` |
| Follow list storage (per browser) | `src/live/followList.ts` |
| Batch read (pure half, Deno + Vitest) | `supabase/functions/_shared/liveWatchBatch.ts` |
| Live / paused / quiet / ended, one definition | `src/live/liveStatus.ts` |
| App promo + store links on that page | `src/watch/AppPromo.tsx`, `src/watch/storeLinks.ts` |
| Cheers: Cheer button, the write function, the runner's read | `src/live/cheers.ts`, `src/watch/CheerButton.tsx`, `supabase/functions/live-cheer/`, `src/live/runCheers.ts` (`docs/cheers.md`) |
| Publish token (write capability) | `src/live/publishToken.ts`, `supabase/functions/_shared/livePublish.ts` |
| Native upload endpoint | `supabase/functions/live-publish/index.ts` + RPCs in migration `20260805062612` |
| Where a shared run starts | `supabase/functions/_shared/liveDeparture.ts`, `liveRecording` in `src/utils/recording.ts` |
| Native uploader (Android) | `android/.../LivePublishPlugin.kt`, seam `src/geo/liveUpload.ts` |

One row per user in `live_runs` (`user_id` is the primary key), written while
the run is on and deleted when it ends.

## Why a table, not a broadcast

Every write carries the **whole simplified trace**, not a delta. That single
decision buys three things:

- a watcher who opens the app mid-run gets the full route immediately — no
  replay, no backfill path to write;
- a phone that loses signal for ten minutes heals completely on its next
  successful write, instead of leaving a permanent hole in the line;
- a failed publish needs no retry queue: the next one supersedes it.

A 1h run simplified at ε=5m is comfortably under 50KB, which is what makes
re-sending everything affordable at a 30s cadence.

The Realtime broadcast that does exist (Transport, below) is only a "changed"
ping; the row stays the record, read back through its own RLS.

Live data must never go in the `app_state` blob — that is re-upserted whole on
every state change, debounced for a completely different workload, and is
client-writable.

## Cadence: 30s, and never a timer

`LIVE_PUBLISH_INTERVAL_MS` (publisher) and `POLL_MS` (watcher) are both 30s on
purpose: **reading faster than the phone writes can only return what we already
have.** Raising one without the other just adds load.

Publishes are triggered by *accepted GPS fixes* — the same renders that already
drive the lock-screen notification — never by `setInterval`. A backgrounded
WebView throttles JS timers to a crawl, which is exactly the situation a run is
recorded in (screen off, phone in a pocket). `canPublishNow()` is checked before
`simplify()` so the ~1/s foreground clock ticks don't re-simplify a long trace
only to discard it.

**A failing link stretches the cadence**: every write re-sends the whole trace,
so after two consecutive failures the interval doubles to 60s, then 120s
(`publishIntervalMs`), and the first write that lands snaps it back to 30s.
Status and visibility changes still jump the queue, and one that fails restarts
the curve at 30s so a watcher isn't left on a stale status for two minutes. The native uploader mirrors
the same curve (`MAX_BACKOFF_SHIFT`, parity-tested in `livePublishSeed.test.ts`)
and skips its immediate retry after a timeout, which only doubles the time the
radio and the wake lock are held on a link that isn't there.

The consequence is that **a stationary runner publishes nothing**: with
`distanceFilter` in play, standing still emits no fixes. That is not a bug to
fix at the recorder; the watcher owns staleness and says so on its own. Status
transitions (pause / resume / finish) bypass the throttle, because a paused run
drops fixes and would otherwise leave the watcher on a stale status indefinitely.

## The clock starts when the runner does

Someone presses Start in the pen and stands there: the watcher sees the run, not
the wait. Every published figure and the trace begin at the fix the runner set
off from, the same start the saved run gets (`idleBounds`; `docs/live-tracking.md`,
"One window"). Only the start is cut while live: a stop on the way counts, and
the end is cut at Stop. `started_at` stays the instant Start was pressed (row
identity, sweep marker, cheers ledger key).

- **Until then the row says `stats.waiting`**, with every figure at zero, and the
  page reads "Waiting for the start". That silence is expected (standing still
  emits no fixes), so it is never called a lost signal. Movement has to hold
  before it counts, so a runner who sets off at once also reads as waiting for up
  to about a minute, then the clock shows their real time. 200 m from the first
  fix is setting off however slowly.
- **Foregrounded, the recorder decides** (`liveRecording`, `src/utils/recording.ts`)
  from its full trace, again at every publish: as the run's own pace emerges a
  slow walk to the line can drop out, so the clock may step back once. While
  waiting it sends its last 2 minutes of fixes unsimplified, because `simplify()`
  would drop the fix the departure is read from.
- **Screen off, the server decides**, since no JS runs on the phone:
  `live_publish_append` answers `waiting: true`, and `live-publish` looks for the
  departure in the stored points (`departedRow`, `_shared/liveDeparture.ts`). It
  writes only over the `updated_at` it read, so the phone's own write wins. A full
  batch is never decided on: it may be a backlog, whose totals run ahead of its fixes.
- **Known limit**: the server decides once. Someone who walks to the pen after
  Start and then stands is counted from that walk, until the run is long enough
  for its own pace to rule the walk out and the phone's screen comes on.
- **`stats.lead`** is what the phone's totals had counted at the departure. Native
  batches carry raw totals, so the RPC takes it off each one. `live-watch` strips
  it (`started_at` still tells roughly when recording began).
- An app without this sends neither key and is shown as before.

## Native screen-off uploads (Android)

Fix-triggered JS publishing has one hole, and on Android it is total: a
backgrounded WebView runs **no JS at all** (docs/live-tracking.md), so with the
screen off nothing publishes and a watcher sees the runner frozen at the last
screen-on position until unlock. The fix follows the lock-screen notification's
pattern — *native computes while backgrounded, JS seeds it and stays the
authority* — with an upload leg:

- **The publish token is a second per-run capability, the write half.** Minted
  in `startTracking` (never inherited within a mount — a retained native batch
  must not ride into the next run's broadcast), carried on every JS write like
  `share_public`, stored per-device (`rc_live_publish_token`, adopted on mount
  only alongside a recoverable run), spent by `endLiveRun`/the sweeps. Unlike
  the share link it is never displayed and never leaves the device except
  inside the writes it authorizes. A user JWT can't do this job: it expires
  mid-run in a process that can't refresh it.
- **`live-publish` (verify_jwt = false) can only continue a broadcast.** All
  row work is in the `live_publish_append`/`live_publish_end` RPCs — a single
  authoritative UPDATE (never SELECT-then-UPDATE, which would race the JS
  full-trace writer; never an INSERT, so an unauthenticated endpoint can never
  originate a broadcast, only extend one the JS side already opened). The
  append dedupes on the stored tail's timestamp (a
  timed-out-but-committed POST retries idempotently), clamps skewed clocks
  rather than rejecting, refuses `ended` rows, keys freshness on `updated_at`
  (6h, so a >6h ultra keeps working) with a 24h `started_at` backstop, and at
  the 20k-point cap still writes stats — freezing `updated_at` would make a
  moving runner read as "signal lost".
- **One writer at a time.** The native uploader runs ONLY while the page is
  hidden: `LiveRunTracker` arms it on `visibilitychange`→hidden (before the
  freeze) and disarms on →visible, pause, stop, toggle-off, teardown and
  unmount — directly on the bridge, never behind `liveNotification`'s queue, so
  a disable can't be stranded by an in-flight push. Foregrounded, the JS
  publisher's full-trace writes re-base everything, which is why a raw native
  tail never survives long and the head marker can never snap backwards.
- **Elevation gain is PUBLISHED, never re-derived by the watcher.** The trace
  on the wire is `simplify(points, 5)` — Douglas-Peucker on *horizontal*
  geometry, which keeps the route's shape and drops the intermediate points a
  climb's ascent is measured across. A hill run in a straight line therefore
  arrives as its two endpoints with the ascent nowhere in the array, and
  recomputing out here read **181m for a run the recorder measured at 231m**.
  `stats.elevation` carries the recorder's own number (the same one saved on the
  run), and `LiveWatchView` falls back to `elevGainM(points)` only for a row
  published before the field existed. The elevation *profile* in the chart is
  still the trace's to draw — it is a shape, not a total.
- **The uploader's inputs are the patch's own numbers.** The patched
  geolocation plugin re-broadcasts every fix its fold accepts (`LIVE_FIX`,
  with km / durationSec / elevM / curPace from the same fold that renders the
  notification), so the watcher and the lock screen can't disagree and the
  acceptance gates exist in exactly one native place. Elevation folds there
  exactly like distance — a JS-pushed base (`elevM` on the notification seed)
  plus what the service accumulates from later fixes, on the same 5m hysteresis
  band and altitude gate as `elevGainM`, so the total keeps advancing with the screen off instead
  of freezing at the last foreground push. The band MUST match at both ends: a
  screen-off leg measured on a different one would step the watcher's total the
  moment the phone goes in a pocket. `live_publish_append` whitelists `stats`
  key by key, so a new stat needs its key added there (a migration) or the next
  native publish erases it. `LivePublishPlugin.kt`
  buffers (bounded, thinning past 600 points), POSTs every 30s under a timed
  partial wake lock, and follows the response contract: `{live:true}` drop the
  batch; `{live:false}` soft-latch 5 min, hard-disable after 3 consecutive (a
  POST can land inside the publisher's legitimate delete-then-reinsert at run
  start); 4xx drop the poison batch; 5xx/network keep and retry. A 24h
  seed self-expiry bounds how long uploads can outlive the app's intent. **It
  is a lifetime, not an inactivity window**: a screen-off run never re-seeds (JS
  is frozen), so anything shorter than the longest run freezes the watcher
  mid-course. It therefore equals the RPC's own `started_at` backstop, pinned by
  `src/livePublishSeed.test.ts`; the recording itself (no fixes, no uploads) and
  the server's `{live:false}` are what actually end it. Accepted: a recording
  left running in a pocket after the finish keeps broadcasting until the
  runner unlocks, exactly as it would with the screen on.
- **Degrades, never breaks:** no token (pre-token recovery) → v2 behaviour;
  `publish_token` column not yet migrated → PGRST204 latches JS back to v2
  writes and `live-publish` 500s (a healthy uploader keeps its batch — a
  deploy-ordering gap must not read as "run ended"); signed out at save →
  `endLiveRun` tears down via `{token, end:true}`.

## No premium gate

Live sharing shipped premium-gated, then had the gate removed (2026-08) —
`docs/monetization.md`. Insert, update and delete are all own-row-only:
`auth.uid() = user_id`, nothing else. Any signed-in account may broadcast a run.

That was not always true. Insert alone used to additionally require
`public.is_premium()` in its `WITH CHECK`, while update and delete stayed
premium-free on purpose (an entitlement lapsing mid-run must not strand a row
the runner can no longer update or clean up — starting a broadcast was the
privileged act, ending one never was). The asymmetry is gone along with the
gate: `20260818184235_live_runs_drop_premium_gate.sql` dropped the check from
the insert policy, leaving all three policies the same shape. `is_premium()`
itself is untouched — it still backs the route finder's premium gate.

**The publisher still opens a broadcast with an `insert` and continues it with
an `update`, never an upsert** — that predates the premium gate and doesn't
depend on it. An `insert` that hits the primary key (`23505`) means a leftover
row from a killed run is in the way; the publisher deletes it and re-inserts,
so a new broadcast always stamps its own `started_at` rather than inheriting
one. An `update` that matches no rows means the row was swept from under it
(or claimed by another device), and clears the flag so the next fix re-opens
the broadcast instead of publishing into a void. See `src/live/publisher.ts`.

A policy rejection (`42501`) still latches the publisher off for the rest of
the run — now reachable only by a tampered client, since every signed-in
account passes the policy honestly, but still worth latching rather than
retrying every 30s against a refusal that will never clear.

`live_runs_touch` pins `search_path` (migration `20260727183713`) — not just
lint hygiene: with a mutable one, `now()` is resolvable to something other than
`pg_catalog.now()`, handing back control of the very column the trigger exists
to make server truth.

Client-side, the toggle (`src/modals/LiveRunTracker.tsx`: the switch on the
"Share live" row before a run, the "Sharing live" button and its sheet during
one) is always shown and always actionable — `toggleShareLive` just flips `LIVE_SHARE_KEY`, no
entitlement check, no teaser sheet. `useLiveRun` (the watcher half, mounted
once in `RunningCoach`) subscribes for any signed-in user, not conditionally.

## Staleness, and why the copy is careful

Silence is ambiguous *by construction*. A runner waiting at a crossing, a phone
in a tunnel, and an app the OS killed are indistinguishable from the watcher's
side. So:

- the watch screen never asserts something is wrong, it reports how long it has
  been quiet (`QUIET_MS`, 3 min, well above the 30s cadence). A **paused** run is
  excluded from that: it drops fixes by design and the pause itself was pushed
  through as a status change, so the row already says what is happening — calling
  it a lost signal would replace a definite answer with a worried guess;
- `isActive()` keeps a row live for up to 6h, mirroring the tracker's own resume
  window, so a long quiet stretch never reads as "not running";
- `updated_at` is **server-stamped** by a trigger. A client-supplied value would
  make a phone with a skewed clock look permanently stale, or permanently fresh.

The toggle hint and the privacy page both say plainly that this is not a safety
device. Keep that: an update stream that can stop without warning must never be
something a user relies on for help.

## Lifecycle and cleanup

| Event | What happens |
|---|---|
| Start (switch on) | `insert` stamps `started_at`, carries `share_public`, and marks this device the publisher |
| Pause / resume | status `update`, bypassing the throttle |
| Switch off mid-run | full teardown (`endLiveRun`) — **not** the leftover sweep, which runs once per mount and would leave an off → on → off run published until save |
| Switch back on mid-run | a new broadcast: fresh publish token, `resetLivePublisher`, re-opened on the next fix |
| Finish | status `ended` — the watcher shows the run as over rather than going quiet |
| Save or discard | row deleted (`endLiveRun`), fire-and-forget so it can never block a save |
| App killed mid-run | row survives; swept when that device next opens the app |
| Recovery discarded | swept there and then — the boot sweep already spared it |
| Start with sharing off | swept once recording begins — nothing will publish over it |

The account's **share link is never spent by any of these** — it belongs to the
account, not the run. What dies with a broadcast is the publish token and (as of
the standing link) nothing else on the sharing side.

### The sweep is scoped to the publishing device, twice over

`live_runs` is keyed by `user_id`, and **a watching session is by definition
another session of the same account**. So a delete-my-own-row sweep on boot is
indistinguishable from sabotage: opening the app to watch a run is exactly what
would take it off the air, and — because the recorder only publishes on an
accepted GPS fix — it would not come back until the runner moved again, never
while paused or standing still. The sweep is therefore gated on both:

- **`LIVE_PUBLISHED_KEY`** (per-device `localStorage`, the `started_at` of a
  broadcast this device opened and has not confirmed the deletion of). Set on the
  first successful write, cleared **only** by a confirmed delete — an optimistic
  clear would strand the row when the teardown didn't land. No marker, no sweep,
  which is every watching device.
- **the row still carrying that `started_at`.** If it doesn't, another device has
  since started its own broadcast over ours; leave it and drop the marker.

`clearStaleLiveRun()` (boot) additionally **skips** while a recoverable run buffer
exists in `localStorage`: that run can still be resumed, and a watcher may be
following it right now. Resolving that deferral is what the last three rows of
the table above are for — otherwise a row spared on boot would sit on the air for
the full 6h window. The buffer check applies the same freshness cutoff
(`RESUME_MAX_AGE_MS`) the tracker uses before offering the resume, or a buffer too
old to ever be offered would block the sweep forever.

`shareEndedRef` in the tracker stops a re-render after teardown from resurrecting
the row with one last `ended` write, and `endLiveRun()` **awaits any write already
on the wire** before deleting — the `ended` write fired on Stop carries the whole
trace, and a delete that overtakes it is undone the moment it lands.

## Load discipline on the watcher

In order of preference: one snapshot read → Realtime pushes → polling only as a
fallback, and only while Realtime is down and the page is visible.

### Transport: a Broadcast ping, not `postgres_changes`

`postgres_changes` made Realtime poll the WAL (`realtime.list_changes`) every few
seconds for as long as any client was subscribed: about 79% of all database time
(Dec 2026). Broadcast from the database streams `realtime.messages` over one
replication connection instead. So:

- **Trigger** `live_runs_broadcast` (after insert/update/delete) calls
  `realtime.send('{}', 'changed', 'live_runs:<user_id>', private => true)`.
  Security definer (the runner has no insert on `realtime.messages`), empty
  `search_path`, EXECUTE revoked from client roles, and every error swallowed:
  a Realtime outage must never fail the run's write.
- **Policy** on `realtime.messages`: an authenticated user may join (select) only
  the topic `'live_runs:' || auth.uid()`, broadcast extension only. There is no
  insert policy, so no client can send on any topic.
- **The payload is empty** (plus `realtime.send`'s random `id`). The client
  answers a ping with `fetchRow`, through `live_runs read own`, so even a wrong
  topic policy would leak only the timing of a write, never a position. It costs
  one read per publish, the same bytes `postgres_changes` used to push.
- **Client**: `channel('live_runs:<uid>', { config: { private: true } })` after
  `realtime.setAuth()`. The topic is fixed (the database names it), so a new
  subscription waits for the previous channel's leave rather than adding a
  unique suffix. A refused join (the migration not landed yet, a policy fault)
  reads as Realtime down: one read, then the fallback poll below. Each rejoin
  attempt does not re-read.

`live_runs` left the `supabase_realtime` publication once the minimum supported
version reached the first release with the Broadcast client (2.0.20,
`20261219221629_live_runs_retire_legacy.sql`): that is what stopped the poller.
Never add the table back or subscribe to it with `postgres_changes`.

The poll is **not** gated on a run being live, tempting as that is: with Realtime
down, "a run is live" can only ever become true through that same poll, so gating
on it means a run starting after page load is invisible until something else
happens to trigger a read. The gate is a cadence instead — the publisher's 30s
while a run is live, `IDLE_POLL_MS` (2 min) while nothing is — and it stops
entirely when the tab is hidden, since `visibilitychange` catches up on return.

The snapshot read is made from the `subscribe` callback rather than before it,
so an update landing between the read and the subscription can't slip through
the gap. It runs on a failed status too, so a blocked websocket still gets its
initial read before falling through to polling.

The hook is mounted **once**, in `RunningCoach`, and threaded through the
`shared` bag — two consumers (banner + modal) must not open two channels.

**A channel is a Realtime connection, and the plan caps them** (200 concurrent
on Free, 500 on Pro), so the hook holds one only while the page is visible
**and** the account has gone on air before (`settings.liveShareUsed`, set by
the recorder whenever a broadcast starts), or this session has seen its run
live (latched for the session, so the channel outlives that run's DELETE).
Everyone else gets the same snapshot read on activation and on every return to
the page, and no socket. Each subscription takes its own topic: `channel(topic)`
hands back a same-topic channel still waiting on its leave reply, which would
silently drop the new bindings after a quick hide-and-show. That torn-down
channel's late `CLOSED` is ignored rather than read as Realtime failing (which
would start the poll).

**The gap**: a session loaded before the account's flag synced, and that has
not seen a run live, learns of a broadcast on its next return to the page (or
reload), not instantly. That covers an account's first broadcast, and every
account that shared before the flag existed until its next broadcast syncs.

## Cheers

People on a public watch page can tap **Cheer** (only for a broadcast that sent
`accepts_cheers`, so old app versions never offer what they can't show). The
total is one integer on the `live_broadcasts` ledger row, written by the
`live_cheer` RPC behind the `live-cheer` function, capped at 500, open until 24 h
after the start. The runner reads it only after the run, from the recorder's
stopped screen (Stop, +20 s, +45 s, Save), on the finish screen, the run and its
share card. Nothing reaches the phone during a run, so no timer or JS has to run
with the screen off. Design, threat model and copy: `docs/cheers.md`.

## Usage metrics

`live_runs` forgets a run the moment it ends, so the weekly digest
(`docs/product-metrics.md`) reads a separate ledger,
`supabase/migrations/20261109194500_live_broadcasts.sql`:

- **`live_broadcasts`**: one row per (runner, `started_at`), written by a
  trigger on `live_runs` insert, so no client change and no bundle can skip it.
  The publisher's delete-then-reinsert and a switch toggled off and on mid-run
  keep the run's own `started_at`, so they land on the same row. A second
  trigger catches `share_public` flipping on mid-run. The trigger swallows its
  own errors: a metrics write must never fail a broadcast.
- **`live_broadcast_viewers`**: which public page loads received the run while
  it was live. The page mints a random UUID per load, **in memory only**
  (`watchViewerId`, `src/live/shareLink.ts`), and sends it as `v` (query on the
  single read, body field on the batch). `live-watch` records it through
  `live_broadcast_note_view` only after every gate has passed, memoized per
  isolate so a 30s poll costs one write per load, not one per poll. It counts
  page loads, not people: a reload is a new viewer and nothing links two loads.
  A missing or malformed `v` is ignored, never refused, so an older cached
  page still reads.
- Same-account watching (`useLiveRun`) never touches `live-watch` and isn't
  counted: a runner watching themselves isn't adoption.

## Edge cache

Supabase's own Cloudflare never caches a function response (`cf-cache-status:
DYNAMIC` whatever the headers; its CDN caching is Storage-only), so the public
page's polls are cached by **our** CloudFront instead (`infra/site.tf`,
behavior `/live-watch/*` → the `supabase-functions` origin):

- **The token rides the path** (`/live-watch/<token>`), because the managed
  `CachingOptimized` policy keys on the path alone; a custom cache policy would
  be a resource the Terraform apply role can't create. Nothing else (query,
  headers, cookies) reaches supabase.co on that path.
- **Only a uniform 200 is meant to be shared.** `live-watch` sends
  `s-maxage=10` on a path read's `{ live }` answer and `no-store` on everything
  else. CachingOptimized's 1s minimum TTL still lets a 5xx sit at a PoP for a
  second or so; what keeps that harmless is the client, which re-reads direct
  on anything but a live answer from the edge. A ?t= or batch read is never
  cacheable.
- **The view count still happens direct.** The cached read carries no viewer
  id, so `fetchLiveWatch` polls direct with `v` until it has seen the broadcast
  live once (`countedBroadcast`, per `started_at`), then switches to the cache;
  a new `started_at` seen through the cache sends one more direct read.
- **The cost is about 10s of staleness** (possibly up to ~20s when a regional
  edge cache and a PoP each hold it), on top of the 30s cadence: a run that
  ends, is hidden (`share_public` off) or has its link retired can still be
  served for those seconds. That bound is the trade for N spectators of one
  runner costing one function call and one database read per 10s per edge
  location, not N.
- **Web origin only.** The path exists on `WEB_APP_ORIGIN`; anywhere else
  (PR previews on their own origin, dev) the page reads direct. **The edge is never the
  last word**: a cached `{ live: false }`, a non-JSON answer (the SPA fallback,
  while the behavior isn't deployed), any non-200 including a 429, or a network
  failure is re-read direct in the same call. That also makes the merge order-free: the bundle, the
  function and the CloudFront behavior can land in any order.
- The batch read (following several runners) is a POST and stays uncached.

## Known limits

- **Two devices recording the same account** share one row, last writer wins
  (the second one's `insert` hits `23505`, clears the first, and takes over).
  Not defended against — recording the same run twice is already incoherent.
- **A row survives a device that never opens the app again.** The sweep runs on
  the publishing device, so nothing collects for an uninstalled or dead phone;
  watchers stop showing it after 6h (`isActive`), but the row itself remains. A
  scheduled server-side delete of rows past that window is the fix if this ever
  matters — it needs `pg_cron`, which this project doesn't currently use. The
  **public** side is not exposed by this: `live-watch` applies the same 6h cutoff
  server-side, so a link goes dark on its own even when nothing sweeps the row.
- Freshness is computed against the watcher's local clock, so a badly skewed
  watching device mislabels "x ago". Server-stamping `updated_at` bounds this to
  the watcher's own skew.
- The recording device suppresses its own banner (`showTracker`), but a *second*
  session on the same account that also opens the tracker is not coordinated.

## Sharing with someone else

A public link, opt-in per run, on top of the pipeline above rather than beside
it: the recorder, the cadence, the cleanup and the staleness copy are all
unchanged. The only new idea is **who may read the row**.

### The token is the capability, not an identifier

The token is 128 bits from `crypto.getRandomValues`, base64url, minted on the
phone (`mintShareToken`) and claimed in `live_share_tokens`. Whoever holds
`/watch/<token>` may watch; being signed in grants nothing extra and is not
required. That single
decision answers both of the questions this feature raises:

- **Crawling** is defeated by entropy, not by obscurity or rate limiting. At a
  million guesses a second, finding any one live run takes longer than the
  universe has existed. Everything else here — `noindex`, `Disallow: /watch/`,
  the per-IP limit — is defence in depth, and none of it is load-bearing.
- **Signed-in versus signed-out stops being a question.** There is one page, not
  two experiences: the session authorizes nothing, so there is nothing to
  branch on. `PublicWatch` never imports `src/supabase.ts` at all.

The shape is a security parameter, so it is pinned in three places that must
agree: the minting client, the `live_share_tokens.token` CHECK constraint and
the edge function's validation. All of them read `supabase/functions/_shared/liveShare.ts` or a
constraint that mirrors it — don't let them drift.

### One uniform response, and what it buys

The `live-watch` edge function answers `{ live: false }` — byte for byte the
same — for **all** of: a malformed token, a well-formed token that doesn't
exist, a token whose run hasn't started, a swept row, and a row past the 6h
freshness window. A crawler therefore cannot even learn whether a token exists,
so there is no oracle to grind against.

The same property is the pre-run experience, for free: a runner can send the
link the night before a race, and the page says nothing is live yet **because
that is true**. It starts showing the run the moment they set off, with no
special "pending link" state to build or expire.

The one deliberately non-uniform response is a `429`: someone whose household
NAT hit the limit needs to know to wait, not to believe the run ended.

### Why an edge function and not a token-scoped RLS policy

Both were on the table. The function wins on four counts:

- **`user_id` is the table's primary key.** A direct anon read hands every
  viewer the runner's account UUID, permanently, for a link about one run. The
  function's select list omits it, and nothing else identifies the account —
  no name, no avatar, no hint. The page shows a run, not a person.
- **RLS can't see a query parameter**, so a policy version means smuggling the
  token through a request header: more moving parts for a weaker result.
- **The uniform response and the rate limit are code**, not policy.
- **Realtime is unavailable to an anonymous viewer anyway** (the table has no
  anon-readable policy at all, by design), so the public page polls — and per
  the cadence rule above, reading at the publisher's own 30s loses nothing.

### One standing address, and what keeps it safe

A stable "my live link" was rejected when public links shipped, in these words:
*"shared once with the wrong person, it becomes a standing window onto wherever
that person runs, forever."* That is still true of the naive version of this
feature. Two words in it are load-bearing, and each has an answer:

- **"Forever"** is bought back by **Replace link**, one tap in the pre-run panel
  (and in Settings → Account, because the moment you want to cut someone off is
  rarely the moment you are about to run). It is immediate and server-side: the
  ledger stops resolving the old token for everyone holding it, with no wait for
  the runner's next publish. The old token is **retired, never freed** — a
  tombstone kept forever, because a released token could be re-claimed by
  someone still holding the old link, which is the same spoof through a
  different door. `live-watch` therefore looks the token up *unfiltered*: a row
  that exists but is revoked is a terminal "nothing live".
  Settings → Account also carries **Copy link** (clipboard only; the URL is
  toasted where the clipboard is refused), so the link can be handed out
  between runs without opening the recorder.
- **"Standing window"** is bounded by what the link can ever show: a run, while
  it is recording, with the switch on. No history, no position at rest, no
  identity — the function's select list still omits `user_id`, and nothing else
  on the row names the account. Between runs the link answers the same
  `{ live: false }` as a token that never existed.

The mechanics that hold it together:

- **The token is claimed, not carried.** `live_share_tokens` keys tokens by the
  token itself (so uniqueness *is* the primary key) with one active row per user
  (a partial unique index) and `user_id` nullable + `on delete set null`, so
  deleting an account cannot free that account's tokens for re-claim.
- **The client may insert, and retire — nothing else.** `revoke all … from
  anon, authenticated`, then `grant select, insert (user_id, token)` plus
  `update (revoked_at)` behind the one-way policy above. No delete, ever, and no
  write to `token`, `user_id` or `created_at`, so a tombstone stays a tombstone
  and cannot be un-revoked. The explicit revoke is not hygiene:
  `auto_expose_new_tables` is unset (`supabase/config.toml`), so a new table
  gets no grants on the hosted project and `GRANT ALL` on the local stack, and
  without stating the posture we would test one privilege set and ship another.
- **Rotation is the one function.** PostgREST gives every request its own
  transaction, so a client-side revoke-then-insert can strand an account with no
  link at all; `rotate_share_link` does both or neither. `security invoker`,
  `set search_path = ''`, fully-qualified references: it exists for atomicity,
  not privilege, and the new token still comes from the phone's CSPRNG. It also
  caps the ledger at 100 rows per account, because tombstones-forever without a
  ceiling is an unbounded authenticated write primitive; the cap surfaces as its
  own copy rather than as a connection error, which is what it is not.
  **Because it is `invoker`, it can only retire a row the CALLER may retire** —
  which is why the ledger grants `update (revoked_at)` and carries a one-way
  UPDATE policy (`using revoked_at is null` / `with check revoked_at is not
  null`). The first migration granted neither, so the function's own UPDATE
  raised `42501` and Replace link could not work at all; nothing in CI could see
  it, because the client test mocks the RPC and there are no database tests.
  Tombstone immutability is unchanged — one column, one direction.
- **First creation needs no function** — a single statement is atomic on its
  own. Its two distinct 23505s get different answers: the active-row index means
  another device claimed one first (re-read theirs), the primary key means a
  128-bit collision (re-mint). Never `Prefer: resolution=ignore-duplicates`,
  which would swallow either and leave the panel displaying a token it does not
  own.
- **The per-device copy is a cache, never the truth.** `LIVE_SHARE_LINK_KEY`
  holds `{uid, token}` so the panel renders offline; it is keyed by uid (a shared
  device must not show the previous runner's address) and cleared on sign-out
  (`App.tsx`), alongside the offline state mirror. A **new** key on purpose:
  every installed device still holds a spent per-run token under the v2 name.
  The panel revalidates against the ledger on mount and on every return to the
  foreground, and will not offer **Send link** for a token it has not confirmed
  this session — a link replaced on another device would otherwise be handed out
  as a permanently dead address.

Accepted costs, so they are not rediscovered as bugs:

- **Minting needs the network.** A link is never displayed before the ledger
  confirms it, so a runner who has never created one cannot create it at a
  trailhead with no signal. The previous design minted locally and healed on the
  next write; this one trades that for an address that cannot be squatted.
- **An insert-existence oracle.** A client picks its own token, so a `23505`
  tells an authenticated prober that one is claimed, where `live-watch`'s
  response is uniform. Hopeless at 128 bits, and blind through that channel to
  whether a token is active or retired, since tombstones answer identically
  (the latency above is the one place that leaks).
- **A timing difference.** An active token costs two lookups (ledger + row);
  an unknown or **retired** one returns after a single lookup, so those two are
  indistinguishable and the measurable bit is "this token is active", which
  only a correct guess at 128 bits could exploit. Narrow, unexploitable, and worth stating rather than
  leaving the neighbouring oracle bullet to imply the retired case is
  indistinguishable by every measure: through the *response* it is.

### The switch and the link know about each other

Measured before this rule: 20 shared runs, 2 ever watched, because the switch
could be on with no link made and nobody told. Turning sharing on therefore
opens the link block in `LiveShareSheet` and leads into create (the permanence
confirm stays) then send, but only when the link is not handed off yet: none
exists, or `settings.liveLinkSent === false`. The flag is the synced
"handed off?" memory: `false` when the link is created or replaced, `true` on
any successful send or copy (recorder, race week, race day, onboarding,
Settings → Account), written by `RunningCoach` from `LINK_SENT_EVENT`
(`src/live/linkSent.ts`). **Absent means unknown**: it never opens the flow and
never shows the amber "Not sent yet" tag, so a runner who made a link before
this shipped is not told it is unsent. Cancelling leaves the switch on, with
the tag showing. Switch and link stay two controls; privacy and publisher
gating are untouched.

### The flag rides the normal writes

`share_public` is on every insert and every update, and **a change to it
bypasses the 30s throttle** exactly like a status transition does. Hiding a run
has to take it off the link *now* rather than up to 30s from now, and it is not
driven by GPS — a runner standing at a crossing emits no fixes to carry it out
later.

The token itself no longer rides anything: it lives in the ledger, and nothing
in the run row names it. That is what killed an entire class of failure the
per-run design lived with — **the squat**. `live_runs.share_token` was
client-writable under a table-wide unique index, so anyone handed a link could
claim that token on their own row at any moment the runner's row didn't exist,
which is most of the day. For a token that died in an hour that cost a
re-share (the publisher dropped it and kept broadcasting). For a durable address
it would be a permanent denial *and* a spoof: everyone holding the link would
watch the squatter's run under an address they trust. With the claim held
permanently in the ledger, first-come and unique, there is nothing to take —
and `writeRow` loses the whole 23505-on-`share_token` branch with it.

`live_runs.share_token` itself is gone (`20261219221629_live_runs_retire_legacy.sql`,
once the minimum supported version passed the last build that wrote it), with
its unique index, shape check and squat trigger.

### The public page

`/watch/:token` is the app's one route, and the branch lives in `main.tsx`
**before `<App/>` mounts** — App's first effects resolve the auth session and
load the per-user store, and none of that has any business running for a
stranger following a link. It's a lazy chunk behind `ChunkLoadBoundary`, and
`VITE_NATIVE_BUILD` folds it to `null` so Rollup drops it from the APK entirely
(the `MarketingGate` pattern). CloudFront's `/watch/*` behaviour
(`infra/site.tf`, `infra/functions/watch-page.js`) serves every such path a
static `watch.html` carrying link-preview tags, `noindex` and `no-referrer`.

**Being the one nested path, it is also the only route where `base` matters, and
a relative one breaks it completely.** `vite.config.ts` shipped `base: './'`, so
index.html referenced `./assets/index-<hash>.js`. The browser resolves that
against the *current path*: correct at `/`, but at `/watch/<token>` it requests
`/watch/assets/index-<hash>.js`, which the SPA fallback answers with index.html,
and a `type="module"` script served as `text/html` is refused outright. **Nothing
ran** — not React, not `ErrorBoundary`, not `ChunkLoadBoundary`'s fallback to
`<App/>`, not the PostHog SDK — so every shared link was a blank white page that
also reported no error, because the code that would have reported it was inside
the script that never loaded. (The `text/html` MIME errors PostHog *does* carry
are the unrelated stale-chunk kind, all logged from `/`.)

The base is therefore a property of the **deploy**, not a constant, and each
target declares its own (`vite.config.ts`, pinned by `src/assetBase.test.ts`):
production web `/` (bucket root), PR previews `/pr/<n>/` (`VITE_BASE`, set in
`deploy-pr.yml` — the default `/` would aim a preview's index.html at
production's bundle, whose hashed filenames it does not share, reproducing the
same white page under the prefix), and the shells `./`, which is safe only
because they load off a local origin root and serve no nested route at all.

One consequence worth knowing before reaching for a preview to test this page:
deep-link routing is a production-only property; previews are entered at their
`index.html`. On the legacy preview origin CloudFront's fallback returns the
**bucket root** index.html, so `/pr/<n>/watch/<token>` serves *production's*
build; on the previews origin (`infra/previews.tf`) there is no fallback and it
is a 403. Any future nested route inherits this.

The display is `LiveWatchView`, shared with the in-app modal. That sharing is
about the **staleness model**, not the layout: silence is ambiguous by
construction, and a second copy of this screen would eventually start guessing.

`PublicWatch` owns only what the modal can't: the polling loop (a
self-scheduling chain, so the delay can change with what came back and a slow
response can't stack), a `{ kind: "error" }` that is kept strictly distinct from
`{ kind: "none" }` — a dropped connection rendered as a finished run is the one
lie this page could tell — and `noindex, nofollow` + `referrer: no-referrer`
while it is mounted, so a link pasted into a public thread isn't indexed and the
token never leaves in a `Referer` header.

**The finished run stays on screen.** Stop publishes `ended` with the whole
trace; Save then deletes the row. The page latches that ended snapshot: once it
has *seen* `status: "ended"`, a later `{ live: false }` keeps the finished route
and final stats up instead of dropping to "nothing live". It keeps **reading at
the idle cadence**, though, and does not stop for good: the address is the
runner's, so the same link lights up again the next time they go out, and a page
left open must not sit on a finished run forever. The latch arms **only on an
explicitly seen `ended`**, never on a mere live→gone transition: replacing the
link mid-run (which never writes `ended`) still takes an already-open page dark,
and a visitor arriving after cleanup still gets the uniform nothing. The in-app `LiveWatchModal` holds the same Stop
snapshot while open, so the Realtime DELETE that follows Save doesn't blank it.

Known cost: the watch chunk is small, but a visitor still downloads the main app
bundle to get to it, exactly as a signed-out visitor does for the marketing
landing. Splitting the entry would make `App` lazy for everyone, which is a
worse trade today.

### French register

The public page says **`tu`** in French, like the app and marketing, so a
visitor who signs up meets one voice on both sides of the button. Spanish stays
informal throughout.

### Not done, deliberately

- **No start-point trimming.** The trace usually begins at home, and Strava-style
  "hide the first 200m" is the obvious follow-up. It was left out because this
  link is explicit, per run, and dies at the end — unlike a public activity feed,
  which is what that feature exists for.
- **No native deep link.** If the shells ever claim the domain with universal
  links, tapping `/watch/...` would open an app that has no route for it. Nothing
  to do until then; note it in `docs/live-tracking.md` when that day comes.

## Race-day onboarding

The third onboarding answer, **"Let people follow my race"**, is for someone
who installs the app to be followed on one race, not to train. Its branch is
welcome → intent → race (optional) → readiness (native only) → link → health
gate, and it builds no plan.

- **The race is a participation, never the plan target.** It is saved
  wishlisted with `source: "raceDay"`; `targetEditionId` stays null, so
  `buildPlan` never runs. Picking one needs a catalogue edition (participations
  are keyed by it), so the branch has no free-text race.
- **Readiness** (`src/geo/readiness.ts`, `ReadinessChecklist`) checks location,
  "Allow all the time", notifications and battery optimisation with the
  recorder's own helpers, so they are fixed before race day instead of at the
  start line. Never blocks Continue. Both location rows (location and "Allow
  all the time") show `BgLocationDisclosure` first (Play), sharing the
  per-install marker in `src/geo/disclosure.ts` with the recorder; the location
  row counts only a precise grant, which is what the recorder needs.
- **The link step** claims the link without the recorder's create-confirm: the
  screen is that explanation. The share switch (`LIVE_SHARE_KEY`, per device)
  is armed by default and shown as a toggle.
- **Race-day mode** (`settings.liveFirst` and no plan, `inRaceDayMode`): Home's
  race card becomes `RaceDayCard` (countdown, link, a test run until any GPS run
  exists, Start) and the "no plan" prompt becomes a quiet `RaceDayPlanRow`.
  Race auto-detect matches against the wishlist, since there is no RACE session
  to stamp; detecting the race opens the one-time `WhatsNextSheet` in its
  race-first variant (no recap, no question, races before Keep improving;
  `docs/races.md`). `raceBridgeSeen` (seeded `false` on this branch only) is
  spent by any answer.
- The link UI is one hook and one panel (`useShareLink`, `ShareLinkPanel`)
  shared by the recorder, onboarding and Home; its confirm dialogs are
  portalled, since the panel sits inside animated sheets.

## Race-week prompt

The link is almost never sent (19 runs shared, 2 watched). In the 7 days before a race, Home's attention slot asks once:
"Who's following you on Sunday?" (`RaceWeekLinkCard`), **Send my link** or **Not now**.

- **When** (`raceWeekTarget`, `src/utils/raceWeekLink.ts`): the plan's race in
  `planPhase`'s `raceWeek` (unsettled, race day included), or the soonest wishlisted
  participation, 0 to 7 days away by local date; never in race-day mode (its card
  already holds the link). It shows whether or not this device's share switch is on
  (`liveShareArmed`): with it off the body says the link will show where they are
  once live sharing is on for the race, and the button reads **Turn on and send my
  link**; one tap arms the switch through `setLiveShareArmed` (the recorder
  toggle's writer), then follows the send path below.
- **Slot order:** right after a race date change, ahead of the stretch suggestion,
  open sessions, update and review: it is time-boxed to the week and spends itself,
  while those recur. A date change goes first because it can move the race out of the week.
- **Sending** reuses the standing link (`useShareLink`) and `shareText`
  (native sheet in the shells, which have no `navigator.share`; the web shares or
  copies). Copied and "tap again" (a browser that wants a live tap) say so on the
  card; a refused clipboard toasts the URL. With no link yet the same tap opens the
  recorder's create-confirm first, then creates and sends.
- **Spent** once per race, keyed by edition id (else the date): `settings.raceLinkAsk
  = { key, outcome: "seen" | "sent" | "declined" }`, written when the card has been on
  screen (`useSeenOnScreen`), sent, or declined; "sent" never downgrades to "seen".
  Absent means never asked, so it reaches existing runners (like `raceFieldIntroSeen`).
  Only the latest race is stored, written through the hub's `patchSettings` so an async send can't overwrite a newer settings change. Whether it was sent from the prompt is the
  outcome; nothing about viewers is stored.

## The public page promotes the app

The watch page is the first thing a stranger ever sees of the app, so every
state carries the pitch: the idle screen pairs the "nothing live" card with the
feature list and store buttons, a live run keeps a pinned row on phones (a
side-panel card on desktop) for the whole run, and a finished run gets a full
card. The visitor's own store comes first (`visitorPlatform`, which also
catches iPadOS behind its Mac user agent); desktop gets both.

- **The iOS button says "iPhone", never "App Store".** It leads to the
  listing (`APP_STORE_URL`), but Apple allows its store name on a button only as
  its official badge artwork, which this custom button isn't.
- **UTMs, never the token.** Play links carry `utm_source=live_share`,
  `utm_medium=watch_page`, `utm_campaign=race_link` and the placement as
  `utm_content` (`idle` | `live` | `ended` | `sheet` | `footer`); Play Console
  reads these. iPhone taps are counted by `/get`; installs need
  `APP_STORE_PROVIDER_TOKEN` (`docs/store-redirect.md`). The share token must never ride out in any outbound link.
- **Next: a finish recap and race context.** The ended state gains a recap and
  a platform-dependent plan CTA (phones: the app; desktop: the web),
  counted through `/get`, and a race-day runner's page names the race. Design
  (finish recap built; race context not built): `docs/watch-cta.md`.
- **No app Escape dispatcher here.** `RunningCoach` owns it and never mounts, so
  the page installs its own `dismissTop` listener for the About sheet.

## Following several runners

At a race, a spectator may hold three or four links. `/watch/` puts everyone
this browser follows on one map; `/watch/<token>` stays the single-runner page
and gains a **Follow** button (in the header while a run is live, in the
waiting card before it starts). Nothing about the sharing side changes: each
token still decides alone, per entry, with the same uniform answer.

### The list lives in the visitor's browser

`src/live/followList.ts`, key `rc_watch_follows`, versioned. Per browser, not
per account: not keyed by uid, not cleared on sign-out (the opposite of
`LIVE_SHARE_LINK_KEY`, which is account data). The server sees which tokens a
page asks about, as it always did, and stores nothing about who follows whom.

- **Written only on an explicit Follow**, and read without writing otherwise.
  The public page writes nothing else to the device, which is what keeps it
  inside ePrivacy art. 5(3)'s strictly-necessary exemption with no banner:
  storage the visitor asked for, used only to remember their own list. That
  argument needed the map's IndexedDB tile cache gone from these pages
  (`cacheTiles={false}` on `RouteMap`, `uncachedTileLayer` in `MultiRunnerMap`);
  the page is useless offline anyway. **An uncached layer must load tiles in
  CORS mode** (`crossOrigin`, which `uncachedTileLayer` sets): under the page's
  `no-referrer` a plain `<img>` sends neither `Origin` nor `Referer`, so
  MapTiler can't match the domain-restricted key and serves "Invalid key"
  tiles. The cached layer never hit this because `fetch()` always sends
  `Origin`. Telemetry never reads the list.
- **It keeps the minimum**: token, the viewer's own label, a colour, when it
  was added. Never a head, a trace, a finish time or a "last seen live": those
  would build a local record of when a third party runs, which the link itself
  never shows. The ended latch is in memory only, exactly as on the single page.
- Capped at `FOLLOW_MAX` (10, one batch) and pruned 60 days after being
  **added** (not after last seen live, which isn't kept), so a link sent weeks
  before a race survives to race day. Expired entries are deleted from storage
  on the next read, not just hidden: they are still live links. With storage
  blocked (private mode) the list lives in memory for the visit. Every write re-reads and merges, so two
  tabs don't drop each other's runners; other tabs follow through the
  `storage` event.
- **Names are the viewer's.** The page still never learns who a runner is. A
  runner-set display name was considered and parked: it contradicts "the page
  shows a run, not a person", and the ledger is the wrong home for it (rows
  outlive account deletion, the only client update is the retire, and
  `rotate_share_link` would drop it). If it comes back it belongs on the live
  row, which dies with the run, and it is a `docs/social.md` decision.
- Labels are viewer-typed text, so map markers are built as DOM nodes with
  `textContent`, never interpolated into a `divIcon` HTML string.
- A replaced link answers "not live" forever, like one whose run hasn't
  started, so the page can't detect it. Following a new link under a name
  already on the list offers to **replace that runner's old link** in place.
- In-app browsers (Instagram, Facebook, LinkedIn) keep their own storage, and
  Safari drops site storage after ~7 days without a visit; the page says the
  list is "saved in this browser", and re-adding is one paste.

### The batch read: positions for everyone, one trace

`POST live-watch` with `{ tokens: [{ t, full?, since? }] }` answers
`{ runs: [...] }`, one entry per request entry, in order. A runner who isn't
in focus costs a summary (status, timestamps, stats, and `head`, the last real
point); only the focused runner, and any run whose status is `ended`, gets the
full trace. That one choice makes a race-day page cheap (a full trace is
75-150 KB at 1h30, more when Android has uploaded raw screen-off points; a
summary is a few hundred bytes) and removes overlapping lines on a shared
course, since unfocused runners are drawn as labelled heads.

- **Every entry is answered on its own**, never grouped by account; duplicates
  are looked up once and answered at every position. Anything that is not a
  visible run is the same `{ live: false }` as the single read, whatever
  `full`/`since` asked for. `{ unchanged: true }` exists only after every gate
  has passed (ledger not revoked, `share_public`, the 6h window). The pure
  rules live in `_shared/liveWatchBatch.ts` and are tested there.
- **An ended run's trace is sent unasked**: Save deletes the row seconds after
  Stop, so a finished route not taken then is gone, and the latch would have
  nothing to hold.
- `since` is the exact `updated_at` string the server sent (microseconds
  included; `Date.parse` would drop them), compared as a string.
- **Heads come from the database, not from the trace**: `points->-1..-3`
  (PostgREST takes negative indexes; supabase-js's type parser does not, hence
  the widened select string). A trace may end on a gap marker, which is why
  three. The trace is a second statement, only for entries that need it, and
  re-gated, since the run may have been hidden in between.
- Three to five statements per batch however many tokens (`in(...)` on the
  ledger, the rows, then the traces). Any failure fails the
  whole batch: one runner's error must never read as "not live".
- Bounds: at most `BATCH_MAX` (10) entries and a 4 KB body, refused as a 400
  (a shape error, never a token answer), the body counted as it streams (a
  chunked request has no Content-Length). The per-IP budget is spent one unit
  per five valid tokens: the token's entropy is the control, and a race-day page
  on a shared NAT must not trip a courtesy limit. Tokens ride in the body, out
  of URLs and function logs.
- **Old function, new page**: a function deployed before the batch answers a
  POST with one `{ live: false }`. `fetchLiveWatchBatch` accepts only a list of
  exactly n well-formed answers and otherwise falls back to one GET per token,
  so a deploy gap can never blank every runner.
- `Access-Control-Max-Age` is set: every read is preflighted (it carries the
  apikey headers), and without it each poll cost two round trips.

### The page

`/watch/` (canonical, with the slash: it is what CloudFront's `/watch/*`
behaviour and `robots.txt`'s `Disallow: /watch/` cover; a bare `/watch` is
accepted too) is the same lazy chunk as the single page, branched in
`main.tsx` before `<App/>` and under the cookieless page telemetry. It polls
at the single page's cadences, restarts the chain with an immediate read when
the focus or the list changes, and pauses while hidden. The roster reads every
runner's state through `liveRowState` (`src/live/liveStatus.ts`), the same
helper `LiveWatchView` uses, so the two can't drift on staleness. No ranking:
runners start in different waves or press Start late, so the list keeps the
order the viewer added them in. Colours avoid every colour the map already
means something by, and each marker carries an initial so colour is never the
only cue. Remove and "Remove everyone" confirm on the page.

Deliberately not built: following inside the app (a follow graph on the
server, deferred with the rest of `docs/social.md`), push when someone starts,
and group links (one paste that hands every runner's link to whoever gets it).

