# Cheers, delivered at the finish: technical design

Status: **design, approved in principle 2026-12. Built so far: the database, `live-cheer`, `live-watch`'s flag,
the publisher and disclosures, and the watch page (work packages 1 to 4). Not built: the runner side, the share
card, the digest and the docs pass (5 to 8).**
Product decision: `docs/social.md` ("Growth review", item 3). Closest
precedents: `docs/live-sharing.md` (the pipeline this rides on, read it first)
and `docs/race-group.md` (the last public-page edge function and its threat
model). Built next to the watch page's finish recap (`docs/watch-cta.md`),
which another change is building at the same time.

People watching a run through the runner's share link (`/watch/<token>`, or
`/watch/` for several runners) can tap **Cheer**. The runner sees the total
**only after the run**, on the finish screen, then on the run and, if they
want, on its share card. Nothing reaches the phone during the run: no
interruption, and no code has to run with the screen off, which is what
deferred the live version.

## What crosses the boundary, and what never does

| Direction | What | Only if | Never |
|---|---|---|---|
| Watcher → server | one POST: the token and how many taps (1 to 5) | the page shows the button (below) | a name, a message, any free text, a viewer id, a time chosen by the client |
| Server → watcher | `202 {"ok":true}`, the same for every token | always | the total, whether the tap counted, whether the run exists |
| Server → runner | the total for one of their own broadcasts | they ask for their own row (RLS) | who cheered, when, from where, how many people |
| Kept server-side | one integer per broadcast, on the existing `live_broadcasts` ledger row | the broadcast accepted cheers | per-tap rows, a timestamp per cheer, an IP, a viewer id |

**This is not a third door.** CLAUDE.md's "Runner data crosses users through
two doors only" is about one runner's data reaching another person. Here
nothing of the runner's reaches the watcher beyond what the share link already
shows; what moves is an anonymous count from strangers to the runner, about
the runner's own run. So that line stays as it is; `docs/live-sharing.md`
gains a "Cheers" section that links here.

**Taps, not people.** A visitor can tap up to ten times, and nothing tells
two visitors apart, so the number is cheers, never people. The brief's "7
people cheered you on" would be a claim the data can't support (the honesty
rule in `docs/run-celebration.md`): the copy says "7 cheers along the way".

## Decisions made in this design

1. **The count lives on the `live_broadcasts` ledger row** (a `cheers`
   column), not in a new table. That row already exists for every broadcast
   (written by trigger, so no bundle can skip it), outlives the `live_runs` row
   that Save deletes, and is already disclosed as the run's usage record with
   its retention (kept, unlinked from the account on deletion). A new table
   would need its own retention, purge and account-deletion story for one
   integer.
2. **The runner reads it directly, under RLS**: a column-level `select
   (started_at, cheers)` grant plus an own-rows policy. No `security definer`
   for the client, so no new lint-0029 exception.
3. **One service-role RPC does all the deciding**: `live_cheer(p_token, p_n)`
   resolves the token through `live_share_tokens` and picks the broadcast in a
   single statement. Every well-formed token costs exactly one call, and a
   failure looks the same whatever the token was. Which broadcast a cheer lands
   on comes from the database, never from the request.
4. **Cheers stay open after the finish**, which is when most will come: a
   watcher sees "Run finished" 30 to 55 s after Stop (the 30 s poll plus 10 to
   20 s of edge cache), and Save may have deleted the live row by then. When
   there is no live row, the cheer lands on the runner's latest public,
   cheer-accepting broadcast if it started under 24 h ago (the native
   uploader's backstop). The count is final 24 h after the start.
5. **Only broadcasts that say so accept cheers**: a new `live_runs.accepts_cheers`
   column, sent `true` on insert by publishers from this release on, copied
   to the ledger by its trigger, returned by `live-watch`; the page shows the
   button only when it is `true`. Old app versions (native, weeks behind)
   never show a button whose cheers they can never display.
6. **Watchers never see the total.** It keeps the answer uniform, keeps
   pumping pointless, and keeps the number the runner's moment.
7. **No runner switch in v1.** Cheers come with live sharing and only ever
   show after the run; the share panel says so. A switch can ride the same
   column later.
8. **Its own edge function, `live-cheer`**, not a POST route on `live-watch`:
   `live-watch` stays a read endpoint, and the cheer limit doesn't spend the
   reading budget of a race-day page on a shared NAT.
9. **The tracker owns the key and the reads**, not the publisher and not the
   finish screen: the publisher is reset before Save builds its prefill, and
   the finish screen unmounts long before the finish cheers arrive.
10. **Caps**: 5 taps per request, 10 per runner per page load (client), 20
    requests a minute per IP (function, per request, not per tap), **500 per
    broadcast** (database, the real bound). Shown as "500+" at the cap.

## Schema (one migration, `supabase migration new cheers`)

```sql
-- Cheers: anonymous taps from the public watch page, shown to the runner after the run. docs/cheers.md.

-- Publishers that can show cheers say so on insert; an older bundle's broadcast never collects any.
alter table public.live_runs
  add column if not exists accepts_cheers boolean not null default false;

-- One count per broadcast, on the ledger row that already outlives the live row. 500 = CHEERS_MAX (_shared/liveCheer.mjs).
alter table public.live_broadcasts
  add column if not exists accepts_cheers boolean not null default false,
  add column if not exists cheers integer not null default 0 check (cheers between 0 and 500);

-- live_broadcasts_record as of 20261109194500_live_broadcasts, plus accepts_cheers ("ever", like shared_public).
create or replace function public.live_broadcasts_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.live_broadcasts (user_id, started_at, shared_public, accepts_cheers)
  values (new.user_id, new.started_at,
          coalesce(new.share_public, false) or new.share_token is not null,
          coalesce(new.accepts_cheers, false))
  on conflict (user_id, started_at) do update
    set shared_public = public.live_broadcasts.shared_public or excluded.shared_public,
        accepts_cheers = public.live_broadcasts.accepts_cheers or excluded.accepts_cheers;
  return new;
exception when others then
  raise warning 'live_broadcasts_record: %', sqlerrm;
  return new;
end;
$$;
revoke execute on function public.live_broadcasts_record() from public, anon, authenticated;

-- The runner reads their own counts and nothing else on the ledger: two columns, own rows. The client never
-- names user_id (no grant on it); the policy scopes the read, and the (user_id, started_at) index serves it.
grant select (started_at, cheers) on public.live_broadcasts to authenticated;
drop policy if exists "live_broadcasts read own cheers" on public.live_broadcasts;
create policy "live_broadcasts read own cheers"
  on public.live_broadcasts for select to authenticated
  using ((select auth.uid()) = user_id);

-- Called by live-cheer (service role) with a well-formed token. One statement: the token's owner (retired or
-- orphaned is terminal), then the live row if there is one, else the latest public cheer-accepting broadcast.
create or replace function public.live_cheer(p_token text, p_n integer)
returns void
language sql
security invoker
set search_path = ''
as $$
  with owner as (
    select t.user_id
      from public.live_share_tokens t
     where t.token = p_token and t.revoked_at is null and t.user_id is not null
  ),
  target as (
    select r.user_id, r.started_at
      from public.live_runs r
      join owner o on o.user_id = r.user_id
     where r.share_public and r.accepts_cheers
       and r.updated_at > now() - interval '6 hours'
    union all
    select b.user_id, b.started_at
      from owner o
      cross join lateral (
        select lb.user_id, lb.started_at
          from public.live_broadcasts lb
         where lb.user_id = o.user_id and lb.shared_public and lb.accepts_cheers
         order by lb.started_at desc
         limit 1
      ) b
     where not exists (select 1 from public.live_runs r where r.user_id = o.user_id)
  )
  update public.live_broadcasts lb
     set cheers = least(lb.cheers + p_n, 500)
    from target
   where p_n between 1 and 5
     and lb.user_id = target.user_id
     and lb.started_at = target.started_at
     and lb.started_at > now() - interval '24 hours';
$$;

revoke execute on function public.live_cheer(text, integer) from public, anon, authenticated;
grant execute on function public.live_cheer(text, integer) to service_role;
```

Plus `admin_metrics()` re-created from its latest definition
(`20261217153729_admin_metrics_groups.sql` today; whichever is newest when this
lands) with five keys in `'live'` (see "Metrics").

- `target` has at most one row: a live row that exists either passes the gates
  (first branch) or blocks the fallback (`not exists`), so a hidden, stale or
  non-accepting live run takes nothing.
- `service_role` already holds `grant all` on `live_runs`, `live_broadcasts`
  and `live_share_tokens`, so `serviceRoleGrants.test.ts` needs nothing new; it
  bypasses RLS inside the invoker function.
- The single `update` with `least()` is the cap and the concurrency control:
  two isolates adding at once serialize on the row lock and never overshoot.
- The policy is the first one on `live_broadcasts`. `live_broadcast_viewers`
  stays fully revoked: the runner learns cheers, not page loads.
- No `updated_at` on purpose: the ledger keeps when the run started, never
  when a cheer arrived (but see "Threat model" for what Postgres keeps anyway).
- Legacy (pre-v4) tokens have no ledger row, so `owner` is empty: only bundles
  that never send `accepts_cheers` mint them.

## The write path: edge function `live-cheer`

`supabase/functions/live-cheer/index.ts`, its own `deno.json`
(`docs/release.md`), `verify_jwt = false` in `supabase/config.toml` with
`live-watch`'s comment shape. Pure half in
`supabase/functions/_shared/liveCheer.mjs` (shared with the page and Vitest):
`CHEERS_MAX = 500`, `CHEERS_PER_REQUEST = 5`, `CHEERS_PER_LOAD = 10`,
`CHEER_MAX_BODY = 256`, `parseCheerBody(text)`, `rateMax(env)` (as
`group-invite`'s: anything but a positive whole number is the default).

- **POST only**, body `{ "t": "<token>", "n": 1..5 }`, read under the 256-byte
  cap as it streams (`live-watch`'s `readCapped`; a chunked request carries no
  Content-Length). The token rides in the body, out of URLs and function logs.
- **Per-IP limit** first: 20 requests a minute (`LIVE_CHEER_RATE_MAX`),
  counted per request, not per tap, with `live-watch`'s in-memory map and its
  bound. A finish line is a few carrier NATs shared by a crowd of phones, so
  the limit is a courtesy; the 500 cap is what bounds a run. Over it:
  `429 {code:"RATE_LIMIT"}` with `Retry-After`.
- Then a malformed token answers `202` with no database call; a well-formed
  one makes exactly one call, `rpc("live_cheer", { p_token, p_n })`.
- **Answers**:

  | Case | Answer |
  |---|---|
  | malformed, unknown, retired, orphaned or legacy token; run not public, not accepting, stale or past 24 h; cap reached; counted | `202 {"ok":true}` |
  | body not `{t: string, n: integer 1..5}`, or over 256 bytes | `400` |
  | not POST/OPTIONS | `405` |
  | over the IP budget | `429` |
  | `live_cheer` missing (`PGRST202`, function ahead of its migration) | `503` |
  | any other failure | `500` |

- **What an anonymous caller learns**: nothing that depends on the token. The
  503 and 500 are about the server and look the same for every token, the 429
  is about their own IP. Timing differs only between a malformed token (no
  call) and a well-formed one (one call); inside the call, a live token runs an
  update a dead one doesn't, the same narrow class `live-watch` documents.
- `Cache-Control: no-store`, CORS `*` and `Access-Control-Max-Age: 7200`, for
  `live-watch`'s reasons. Called on the Supabase functions origin directly:
  CloudFront's `/live-watch/*` behaviour is for cached reads, and a POST that
  counts must never be cached, so no Terraform.

## `live-watch` returns the flag

- `accepts_cheers` is named **only on the ledger path**: `serveRun`'s
  `by userId` select, and `byUser` / `fullByUser` in `serveBatch`. Never on a
  legacy `share_token` select, which must keep working through a deploy gap
  exactly as it does today.
- **Column missing** (the function ahead of the migration, `42703`): retry the
  same select without it and answer with no flag, never `notLive()` and, on the
  batch path, never a 500. Remember it per isolate with a 60 s re-probe, like
  `viewsUnavailable`, so the gap costs one failed statement a minute, not one
  per poll. The select-with-fallback is a pure helper (`optionalColumn`, in
  `_shared/liveWatchBatch.mjs`), tested, and the retry runs only when the plain select then works, so a missing
  `share_public` still answers `notLive()` as before.
- `answerEntry` (`_shared/liveWatchBatch.mjs`) whitelists `accepts_cheers`
  for summaries and full entries. `{ live: true, unchanged: true }` carries no
  flag, so the page keeps the last one it saw; absent means no button.

## The publisher sends it

`accepts_cheers: true` rides the **insert only** (the delete-then-reinsert
included); updates and the native `live_publish_append` never touch it. In
`publisher.ts`, `missingColumn` gains an explicit `accepts_cheers` branch and
`dropColumn` widens to it; the PGRST204 retry bound goes from 2 to 3 (three
optional columns). An unnamed PGRST204 drops the newest column first:
`accepts_cheers`, then `share_public`, then `publish_token`, skipping any
already dropped. `onSharePublicUnavailable` fires only when `share_public`
itself is dropped, so a missing cheers column can never switch public sharing
off.

## The read path for the runner

The key is the broadcast's `started_at`, which the phone itself wrote.

1. **The tracker owns the key.** `LiveRunTracker` keeps `cheerKeyRef`, set by
   the publish effect whenever it publishes with `sharePublic` true, to
   `new Date(rt.runWindow().startedAt).toISOString()`, the publisher's own
   formula. It is reset only in `startTracking`. Not the publisher: `handleSave`
   calls `endShare()` → `endLiveRun()` → `resetLivePublisher()` before
   `onFinish` builds the prefill, and `takeOffAir` resets it too. The
   publisher's delete-then-reinsert and a switch toggled off and on mid-run keep
   the run's `startedAt`, so one run has one key; a recovered run publishes
   under the same `startedAt`, so its first write after resume sets the ref
   again. `finishRun` captures it for the screen; `handleSave` reads it before
   `endShare()`.
2. **The tracker reads, while `state === "stopped"`.**
   `fetchRunCheers(key)` (`src/live/cheers.ts`) reads
   `live_broadcasts.select("cheers").eq("started_at", key).maybeSingle()`
   (RLS adds the account; destructures `error`, per lint) with a 3 s timeout:
   at Stop, at +20 s, at +45 s, and once at the start of `handleSave`. Most
   finish cheers land 30 to 55 s after Stop, so the later reads matter more
   than the first. The `handleSave` read runs alongside `resolveRunHr` and is
   awaited with that same 3 s cap, so it never holds a save on a dead link. The
   timers die with the stopped state.
3. **The finish screen gets the count as a prop.** `RunCelebration` takes
   `cheers?: number | null` from the tracker and renders whatever the latest
   read said. It makes no read of its own: it unmounts on Continue, long before
   the +45 s read. Since #418 it waits for a tap when there is a card to share;
   with nothing to share (no share data, or a shell that can't share an image)
   it still closes itself after 4 s, and a count that arrives later is not
   shown there, but still reaches the run through the prefill.
4. **Offline or slow**: no answer means no line. Never "0 cheers", never a
   spinner, never a held screen. A failed read is not a zero; the last good
   answer stands.
5. **Save.** The prefill carries `liveStartedAt` (the key) and `cheers` (the
   tracker's last answer, if any). Both are ordinary run data, so
   `carryPrefill` keeps them and `RunReview` saves them through `addRuns`.
6. **Afterwards.** `RunDetailModal` re-reads on open only when
   `isStoreLoaded() && isStoreReconciled()`, online, and the run has
   `liveStartedAt` that is under ~25 h old **or** no stored count. A changed
   count goes back through a new `onCheers(runId, n)` in `RunningCoach` (state
   and `db` in the same handler). A failed read or a missing row leaves the
   stored count alone. That picks up the cheers that came after the save; past
   24 h the count no longer moves, so older runs cost no read.

**Stored on the run** (CLAUDE.md "Data shapes" gains one line):
`liveStartedAt?: string` (ISO, set only when the recording published publicly)
and `cheers?: number` (the last count read, for offline display and the share
card). The blob is client-writable, so a runner can edit their own number; it
is shown only to them and on an image they choose to post, and nothing
server-side reads it (metrics read the ledger). The ledger stays the truth and
is kept as it is today: deleting the run leaves the usage record, deleting the
account unlinks it (`user_id` set null), after which nobody can read that
count back.

Not on the run: who, when, or the share token.

## The watch page

The button renders only when the run payload says `accepts_cheers: true`. The
in-app `LiveWatchModal` never passes the slot, so the runner never sees a
button on their own run.

| Page state | Cheer button |
|---|---|
| Loading, nothing live, error | none |
| Live, paused, quiet (`/watch/<token>`) | full-width secondary button directly under the stats tiles, top of the panel (a new `action` slot on `LiveWatchView`) |
| Ended, row still there or latched after Save | compact pill on the recap's pace line ("Cheer the finish"), so `docs/watch-cta.md`'s CTA card stays on screen at 390x844 |
| Ended, page reloaded after Save | none: the page shows "nothing live", as the latch rules already say |
| `/watch/`, a runner focused | the same compact pill in the focused runner's panel, under their stats |
| `/watch/`, roster rows, unfocused runners, "Everyone" | none: one button for the runner in view, never a row of small targets |

**After a tap**: the taps gather in memory and leave in one POST 1.2 s after
the last tap or at 5, one request in flight per runner. Each tap pops the icon
(`animate-pop`, transform only) and the line under the button (`aria-live=
"polite"`) says "Cheer sent. They'll see it when they finish." / "You sent 3
cheers…". At 10 for that runner in this page load the button disables and
says so. A `429` or a failure returns the unsent taps to the button and shows
"Couldn't send your cheer. Try again in a moment."; it never claims a cheer
went out. Reduced motion: the global block removes the pop; nothing else moves.
The button has a visible label, so no extra `aria-label`.

**No device storage**: the per-load count lives in React state; nothing is
written to `localStorage`, `sessionStorage`, IndexedDB or a cookie, and the
follow list is not touched. That keeps the page inside the ePrivacy argument in
`docs/live-sharing.md` ("The list lives in the visitor's browser") and
`docs/telemetry.md` ("Cookieless public pages"): a reload resets the
per-load cap, which is why the server holds the real ones. No analytics event
either; the cookieless page still emits only `$pageview` / `$pageleave`.

## The finish screen, the run, the share card

- **`RunCelebration`**: one line under the run summary, a `HandHeart` icon and
  "{{count}} cheers along the way" (`celebration.cheers`, plurals), fading in
  when the tracker's first answer lands. Not shown for null or 0. A count that
  arrives before the screen closes makes it wait for Continue, as an effort row
  does (`lingers` gains `cheers > 0`; its effect already clears the
  auto-close timer). No confetti of its own: it does not outrank a best effort
  or a badge. Indoor runs never have a key.
- **Run detail**: the same line under the stats tiles when `cheers > 0`.
- **Share card** (`src/share/cardModel.ts`): `cheersLine(run)` gives
  `shareCard.cheers` ("12 cheers") when `run.cheers > 0`, drawn as a small
  pill under the headline on all three styles. A **Show cheers** switch, on by
  default, appears in the builder only when there are cheers (unlike heart
  rate, a count of cheers is not health data). On the finish screen the
  preview re-renders when the count changes. The `share_card_counts` enums do
  not change.

## Metrics

`admin_metrics()` `'live'` gains, windowed on `started_at` like the rest of
the section: `cheered_7d` / `cheered_prev7d` (broadcasts with `cheers > 0`),
`cheers_7d` / `cheers_prev7d` (sum), `cheers_total`. `_shared/adminMetrics.mjs`
`formatDigest` adds one line under Live sharing ("Cheered: 4 runs, 37 cheers
(prev 2, 11)"), omitted when the fields are absent. Aggregates only.

The weekly/monthly bucket analysis of `docs/telemetry.md` does not apply:
this is not a non-personal counter but a column on a personal ledger already
outside that section ("Not under it: `live_broadcasts`"), read only through
`admin_metrics()` and disclosed. There is no signed-in writer whose account a
total could be lined up with. `docs/telemetry.md`'s "Not under it" paragraph
names the new columns.

## Privacy page (`public/privacy.html`)

"Sharing a run live", the usage-record sentence becomes:

> …plus a usage record we use to count how the feature is used and to show
> you the cheers your run received: the time the run started, whether it was
> shared through your link, how many times the shared page was opened while it
> was live (never who opened it), and how many cheers it received.

and a new bullet after the Follow one:

> People watching through your link can tap **Cheer**. A cheer carries no
> name, message or account, and we keep only the total for the run, not who
> sent it or when. You see it after the run, never during it. Anyone holding
> the link can send cheers until 24 hours after the run started. Cheering
> stores nothing on the watcher's device.

"How long we keep": the live broadcast line is unchanged (the ledger already
covers the count).

## Threat model and limits

- **Inflation.** Anyone holding the link can script cheers: 20 requests (100
  cheers) a minute per IP per function isolate, many IPs together up to 500
  per run. Accepted: the link went to people the runner chose; the number is
  shown only to the runner and on an image they choose to post; nothing
  (coach, predictions, badges, rankings) reads it. The cap keeps a flood a
  visible "500+", not a four-billion joke.
- **After the finish**, cheers land on the runner's latest public,
  cheer-accepting broadcast for 24 h after its start, even once the page would
  show nothing. **Wrong-run edge**: a page latched on finished run A, tapped
  after the same runner started public run B, cheers B (the token names a
  runner, not a run). Rare and harmless: only a count moves.
- **What can attribute an increment.** The stored data holds no visitor. But
  the function's invocation log keeps the caller's IP and the time for its
  retention, and the row's `xmin` and the WAL date its latest change, so for
  the log's retention someone holding both can tie an IP to an increment of a
  broadcast. The same class as `docs/telemetry.md`'s counters; once the log
  expires nothing joins back. The token is in the body, never the log.
- **No oracle**: one answer for every token. A cheer can't tell a crawler
  whether a token exists; entropy (128 bits) stays the control.
- **Old bundles**: their rows have `accepts_cheers = false`, so the page offers
  nothing and the RPC takes nothing, crafted or not.
- **A failed ledger insert** (the trigger swallows its errors) leaves a
  broadcast whose cheers go nowhere while the button shows. Rare; accepted.
- **Two devices on one account**: one live row, last writer wins
  (`docs/live-sharing.md`); the key is per run start, so the second device's
  run gets its own count.
- **Not a channel**: no text, no reply, no notification. A harassment vector
  would need text; there is none to moderate.

## Copy (en / fr / es)

French `tu`, Spanish `tú`, gender-neutral, no em dashes; `sortie` for a
logged run, never `course` (this may be a training run). Plural keys follow the
locale files' `_one` / `_other` pattern.

| Key | en | fr | es |
|---|---|---|---|
| `liveShare.public.cheer.button` | Cheer | Encourager | Animar |
| `liveShare.public.cheer.finish` | Cheer the finish | Encourager l'arrivée | Animar la llegada |
| `liveShare.public.cheer.sent_one` | Cheer sent. They'll see it when they finish. | Encouragement envoyé. Il s'affichera à son arrivée. | Ánimo enviado. Lo verá al terminar. |
| `liveShare.public.cheer.sent_other` | You sent {{count}} cheers. They'll see them when they finish. | Tu as envoyé {{count}} encouragements. Ils s'afficheront à son arrivée. | Enviaste {{count}} ánimos. Los verá al terminar. |
| `liveShare.public.cheer.limit` | That's {{count}} cheers from you. They'll see them all at the finish. | {{count}} encouragements de ta part. Tout s'affichera à son arrivée. | {{count}} ánimos de tu parte. Los verá todos al terminar. |
| `liveShare.public.cheer.error` | Couldn't send your cheer. Try again in a moment. | Ton encouragement n'est pas parti. Réessaie dans un instant. | No se pudo enviar tu ánimo. Inténtalo de nuevo en un momento. |
| `liveShare.link.cheersNote` | People watching can send cheers. You'll see how many when you finish. | Les personnes qui te suivent peuvent t'envoyer des encouragements. Tu verras combien à l'arrivée. | Quien te siga puede enviarte ánimos. Verás cuántos al terminar. |
| `celebration.cheers_one` | 1 cheer along the way | 1 encouragement en chemin | 1 ánimo por el camino |
| `celebration.cheers_other` | {{count}} cheers along the way | {{count}} encouragements en chemin | {{count}} ánimos por el camino |
| `celebration.cheersMax` | 500+ cheers along the way | Plus de 500 encouragements en chemin | Más de 500 ánimos por el camino |
| `shareCard.cheers_one` / `_other` | 1 cheer / {{count}} cheers | 1 encouragement / {{count}} encouragements | 1 ánimo / {{count}} ánimos |
| `shareCard.showCheers` | Show cheers | Afficher les encouragements | Mostrar los ánimos |

`cheersNote` sits in the share panel's hint under the link (`ShareLinkPanel`),
so a runner learns cheers exist before the first one arrives.

## Test plan

- `liveCheer.test.ts`: `parseCheerBody` (shapes, `n` bounds, size),
  `rateMax`; `CHEERS_MAX` equals the migration's `check` (read from the file).
- `cheersMigration.test.ts`: `accepts_cheers` default false on both tables;
  the trigger ORs it; the column-level grant names exactly `started_at,
  cheers`; the policy uses `(select auth.uid())`; `live_cheer` is invoker with
  `search_path = ''`, revoked from `public, anon, authenticated`, granted to
  `service_role`; `admin_metrics` keys. `migrationConventions` and
  `serviceRoleGrants` stay green unchanged.
- `live-watch`: the select-with-fallback helper retries without the column on
  `42703`, latches for 60 s, re-probes; legacy selects never name it; the batch
  answers rather than 500s. `liveWatchBatch.test.ts`: `accepts_cheers` passes
  the whitelist, nothing else new does; `unchanged` carries no flag.
- `publisher.test.ts`: insert carries `accepts_cheers: true`, updates don't; a
  `PGRST204` naming it drops only that column and **never fires
  `onSharePublicUnavailable`**; an unnamed one drops `accepts_cheers`, then
  `share_public`, then `publish_token`, skipping dropped ones, within 3 retries.
- `src/live/cheers.test.ts` (fake timers): batching at 1.2 s and at 5, one in flight,
  the 10 cap, 429 and network failure return taps, no storage API touched.
  `runCheers.test.ts` (package 5): `fetchRunCheers` timeout and error leave the last answer.
- `LiveRunTracker` tests: `cheerKeyRef` set only by a public publish, survives
  `endShare()` and `takeOffAir`, reset by `startTracking`; reads at Stop, +20 s,
  +45 s and in `handleSave` (fake timers), a stuck read doesn't hold the save
  past 3 s; the prefill carries `liveStartedAt` and the last count.
- `PublicWatch.test.tsx` / `MultiWatch.test.tsx`: button only with
  `accepts_cheers`; none in nothing live / error; kept by the ended latch and
  across `unchanged`; focused runner only.
- `RunCelebration.test.tsx`: line for 1, many, 500 from the prop; none for
  null and 0; a count arriving before close makes it linger.
  `RunDetailModal.test.tsx`: no read before the store is reconciled, offline,
  or for a counted run over 25 h old; a changed count is written; a failed read
  keeps the stored one.
- `cardModel.test.ts` / `drawCard.test.ts`: pill, switch, four stats still fit.
- `adminMetrics.test.ts`: digest with and without the fields.
- i18n parity and register tests cover the copy.
- The SQL (cap under concurrent adds, the 6 h and 24 h edges, the after-Save
  branch, hidden, stale and non-accepting rows, retired and orphaned tokens,
  RLS read of another account's row) checked on a scratch Postgres with stubbed
  `auth`, as for race groups; there are no database tests in CI. An Opus
  security review of the migration and `live-cheer` precedes merge.

## Deploy ordering

**One PR.** Migration and functions deploy on merge with no ordering between
them; the web bundle reaches production on promotion; the native app reaches
phones through store releases, weeks apart.

- **`live-watch` before the migration** is the dangerous gap: today a `42703`
  answers `notLive()`, which would blank **every** watch page until the
  migration lands. The guard in "`live-watch` returns the flag" is required
  even though everything ships in one PR.
- **Migration before `live-watch`**: the column exists, the old function
  doesn't return it, no button. Harmless.
- **`live-cheer` before the migration**: `503`; unreachable in practice, since
  no page shows a button before both land.
- **PR previews use the production database** but cannot show the button
  before merge (the function and column aren't there), so don't try cheers end
  to end on a preview. A preview bundle that publishes meanwhile hits
  `PGRST204` on `accepts_cheers`, which the publisher drops alone, keeping
  public sharing on.
- **Old app versions**: never send `accepts_cheers`, so their watchers see no
  button and the RPC takes nothing; they never read cheers. Nothing they call
  changes.
- **An old cached watch page** ignores the new field.

## Work packages (one PR, each commit green)

1. **Database and write function.** The migration (as above, with
   `admin_metrics`), `_shared/liveCheer.mjs`,
   `supabase/functions/live-cheer/{index.ts,deno.json}`,
   `supabase/config.toml`, `src/cheersMigration.test.ts`,
   `src/liveCheer.test.ts`. Inert: nothing sends `accepts_cheers`.
2. **`live-watch` returns the flag.** `live-watch/index.ts` (ledger-path
   select only, the `42703` fallback with its 60 s latch, single and batch),
   `_shared/liveWatchBatch.mjs` (whitelist), `src/live/shareLink.ts`
   (`PublicLiveRun` / summary types), tests.
3. **Publisher and disclosures.** `src/live/publisher.ts` (`accepts_cheers`
   on insert only, `missingColumn` / `dropColumn`, retry bound 3),
   `ShareLinkPanel` hint + `liveShare.json` ×3, `public/privacy.html`. The
   notices ship with the first write that lets a page offer cheers.
4. **Watch page.** `src/live/cheers.ts` (`sendCheer` + `createCheers` / `useCheers`, a per-load batcher keyed by
   token; **not** `fetchRunCheers`, which needs `src/supabase.ts` and the watch page never imports it: that read
   lives in `src/live/runCheers.ts`, package 5), `src/watch/CheerButton.tsx`, `LiveWatchView.tsx`
   (`action` slot), `PublicWatch.tsx`, `MultiWatch.tsx`, `liveShare.json` ×3,
   tests. Rebase on `docs/watch-cta.md` PR 1 if it has landed (the ended pill
   sits in its recap).
5. **Runner side.** `src/types.ts` (`liveStartedAt`, `cheers`),
   `LiveRunTracker.tsx` (`cheerKeyRef`, the stopped-state reads, the
   `handleSave` read, prefill), `RunCelebration.tsx` (`cheers` prop),
   `RunDetailModal.tsx` (gated re-read), `RunningCoach.tsx` (`onCheers`),
   `celebration.json` ×3, tests.
6. **Share card.** `src/share/cardModel.ts`, the draw code, `ShareCardSheet`
   switch, `shareCard.json` ×3, tests.
7. **Digest.** `_shared/adminMetrics.mjs`, `adminMetrics.test.ts`.
8. **Docs.** `docs/live-sharing.md` (Shape table, a short "Cheers" section),
   `docs/social.md` (status), `docs/telemetry.md` ("Not under it"),
   `docs/product-metrics.md`, `docs/share-card.md`, `docs/run-celebration.md`,
   CLAUDE.md ("Data shapes": the two run fields; the deep-dive index), and
   this file reduced to what was built.
