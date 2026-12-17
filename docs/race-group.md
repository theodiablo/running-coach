# Running it together: technical design

Status: **design, approved in principle 2026-12; not built.**
Product decisions: the maintainer's brief (five screens: 4a invite sheet, 4b
invite page, 4c join sheet, 4d race page card, 4e Home card). Closest
precedent: `docs/race-field.md`, whose rules this file inherits unless it says
otherwise. Rejected for good: rankings, results, positions (`docs/social.md`).

A runner invites the people they run an upcoming race with; everyone who
joins through a link sees who else did. No anonymity threshold: every pair saw
each other through an explicit act (a link sent, a link accepted). The
anonymous race field is unchanged and separate; outsiders never see a group.

## What crosses the user boundary, and what never does

| Who sees it | What | Only if | Never |
|---|---|---|---|
| Members of the same group | each member's public name | always (a public name is required to be in a group) | user id, email, `settings.name`, runs, routes, plan, weekly activity, results, positions |
| Members of the same group | a member's goal time for the race | that member turned on "Show my goal time" | a hidden goal (not stored) |
| Members of the same group | that a member joined since you last looked, and whether through your link | you are in the group | when anyone joined (no dates), who invited whom (beyond "your link") |
| Anyone holding a member's link, signed in or not | the race, that member's public name, how many are in (at most 12) | the link is current, the race is upcoming and verified | any other member's name or goal, any id |

The group is a second door next to `race_field()`. CLAUDE.md's line is
rewritten (package 1) to:

> **Runner data crosses users through two doors only.** The race field
> (`race_field()`: nothing until 3 others joined, no ids) and the race group
> (`race_group()` for members, `race_group_preview()` behind the `group-invite`
> function for a link holder: public names and opted-in goals of people who
> joined by link, no ids). Memberships and `profiles.public_name` are
> server-side consent, never in the blob. Widening either is a design change
> with its own security review: `docs/race-field.md`, `docs/race-group.md`.

## Decisions made in this design (the brief's OPEN points)

1. **Every member has their own link** (`invite_token` on their row). The page
   names whoever sent it; there is no creator role (`created_by` dropped). Each
   member resets or, by leaving, kills only their own link; joiners stay.
2. **Tokens are minted by the server** (`gen_random_uuid()`, 122 bits, 32
   hex): unlike a client-chosen live-share token, none can be re-claimed, so a
   reset overwrites without tombstones. Plain text, so any device can show it.
3. **No one can remove another member in v1**: reset, report, leave.
4. **Clearing your public name takes you out of every group**, in the same
   transaction: a group has no count-only state, and a placeholder row hints
   at an account. The page warns first; moderation removes the same way.
5. **Removing the race from your list leaves its group** (the field's
   owed-delete list, one for both), on bundles from this release on only: an
   older native `sendLeaves` knows just the field. So leaving never depends on
   the list: the card and Leave render for any membership, listed or not, and
   the Public name page lists "Your groups" with Leave. **Joining lists the
   race** (`addWishlist`).
6. **The public preview is an edge function** over a service-role-only
   definer: no definer on `anon`, `live-watch`'s per-IP limit and uniform
   answer, and the token in a POST body, never a URL log.
7. **"Last seen" is `seen_at` on the runner's own row**, synced, never in the
   blob. The client can only *touch* it (a trigger stamps `now()`), so no member
   can binary-search others' `joined_at` through the `new` flag.
8. **Caps**: 12 per group (serialized, exact); 20 upcoming groups per runner.
9. **Purge is opportunistic**, inside the two writing definers; no job, no
   secret. A scheduled purge (with the field's) is a follow-up.
10. **No native release, no Terraform** in v1 (see "URL and routing").
11. **One pull request**, no feature flag: the packages are commits on one
    branch, merged once (PR previews build against the production database, so
    a preview-enabled flag would expose a half-built feature).
12. **Dates are UTC** (`current_date`), so joining closes mid-afternoon local on
    race day in far-west time zones, as for the field.

## Schema (package 1, one migration via `supabase migration new race_group`)

```sql
-- One row per group. No owner: each member carries their own link.
create table if not exists public.race_groups (
  id          uuid primary key default gen_random_uuid(),
  edition_id  text not null references public.race_editions(id) on delete cascade,
  created_at  timestamptz not null default now(),
  constraint race_groups_id_edition_key unique (id, edition_id)
);
create index if not exists race_groups_edition_idx on public.race_groups (edition_id);
alter table public.race_groups enable row level security;
revoke all on public.race_groups from anon, authenticated;

create table if not exists public.race_group_members (
  user_id      uuid not null references auth.users(id) on delete cascade,
  edition_id   text not null,
  group_id     uuid not null,
  goal_sec     integer check (goal_sec is null or goal_sec between 600 and 86400),
  invite_token text unique check (invite_token ~ '^[0-9a-f]{32}$'),
  invited_by   uuid,
  joined_at    timestamptz not null default now(),
  seen_at      timestamptz not null default now(),
  primary key (user_id, edition_id),                       -- one group per runner per race
  constraint race_group_members_group_user_key unique (group_id, user_id),
  foreign key (group_id, edition_id) references public.race_groups (id, edition_id) on delete cascade,
  foreign key (group_id, invited_by) references public.race_group_members (group_id, user_id)
    on delete set null (invited_by)
);
create index if not exists race_group_members_invited_by_idx on public.race_group_members (group_id, invited_by);

alter table public.race_group_members enable row level security;
-- Explicit both ways (hosted grants nothing, the local stack GRANT ALL).
revoke all on public.race_group_members from anon, authenticated;
-- Own row only. Not group_id (a stable handle) and not invited_by (another account's id).
grant select (user_id, edition_id, goal_sec, invite_token, joined_at, seen_at) on public.race_group_members to authenticated;
grant update (goal_sec, seen_at) on public.race_group_members to authenticated;
grant delete on public.race_group_members to authenticated;

drop policy if exists "race_group_members own" on public.race_group_members;
create policy "race_group_members own"
  on public.race_group_members for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- seen_at is touch-only: whatever the client sends, the stored value is now().
create or replace function public.race_group_members_seen_now()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.seen_at is distinct from old.seen_at then new.seen_at := pg_catalog.now(); end if;
  return new;
end; $$;
revoke all on function public.race_group_members_seen_now() from public, anon, authenticated;
drop trigger if exists race_group_members_seen_now on public.race_group_members;
create trigger race_group_members_seen_now
  before update of seen_at on public.race_group_members
  for each row execute function public.race_group_members_seen_now();

-- Invite page opens, weekly totals (docs/telemetry.md, "Non-personal server counters").
create table if not exists public.race_group_opens (
  week   date not null check (extract(isodow from week) = 1),  -- the ISO week's Monday, UTC
  state  text not null check (state in ('ok', 'full', 'gone')),
  n      integer not null default 1,
  primary key (week, state)
);
alter table public.race_group_opens enable row level security;
revoke all on public.race_group_opens from anon, authenticated;
```

- **No client insert, ever.** A membership is created only by
  `race_group_link` or `race_group_join` below, which check the edition, the
  name, the caps and the token. The client may read its own row, change its
  own `goal_sec`, touch `seen_at` (stamped `now()` by the trigger), and delete
  it (leave). `group_id`, `edition_id`, `invite_token`, `invited_by` and
  `joined_at` are never client-writable: a row can't be moved, a token chosen
  or a join backdated. Column grants mean every client select names its
  columns (`select=*`, or a bare `.select()` after an update/delete, is `42501`).
- `goal_sec` is stored only while shown (the field's rule).
- **`invited_by` cleans itself.** The self-referencing FK with `on delete set
  null (invited_by)` (Postgres 15 column list) clears it when the inviter
  leaves or deletes their account, so no link between two accounts outlives
  either membership. Referential actions run as the table owner, so a
  member's leave can null another member's column without any grant.
- **No service-role table grants**: the edge function only calls the preview
  definer (`serviceRoleGrants.test.ts` stays green).
- An empty group is harmless (no token reaches it) and is purged
  opportunistically (below); there is no delete-when-empty trigger.

**Clearing a name leaves every group**: `profiles_name_withdrawn()` (invoker,
same trigger) is replaced with one added statement, `delete from
public.race_group_members where user_id = new.id;`. Invoker works: the caller clears their own profile and RLS lets them delete
their own rows; the maintainer runs as `postgres`. A join and a name clear
serialize on the profile row (`for share` in the definers), as
`race_field_members_named_check` does.

## The functions

Three client-callable definers (added to `CLIENT_CALLABLE_DEFINERS`, the
accepted lint-0029 list in `scripts/log-scan.sh` and CLAUDE.md's list) and one
service-role-only definer. All `set search_path = ''`, fully qualified, `(select
auth.uid())`, no dynamic SQL. Every refusal is a `status` value, so no error
text differs between cases; the one exception is two first `race_group_link`
calls racing (below), where the loser's primary-key violation (`23505`) rolls
its call back and the client retries.

The lint-0029 keys in `scripts/log-scan.sh` must match the advisor's argument
text exactly; keep them in step with these definitions:

```
authenticated_security_definer_function_executable:public.race_group(p_edition_id text)
authenticated_security_definer_function_executable:public.race_group_link(p_edition_id text, p_goal_sec integer, p_reset boolean)
authenticated_security_definer_function_executable:public.race_group_join(p_token text, p_goal_sec integer, p_switch boolean)
```

Check the spelling against the advisor on the Preview branch before merge.

```sql
create or replace function public.race_group(p_edition_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_date date;
  v_mine public.race_group_members%rowtype;
begin
  if v_uid is null then raise exception 'race_group: no authenticated user' using errcode = '28000'; end if;
  select e.date into v_date from public.race_editions e
    where e.id = p_edition_id and e.verified and length(p_edition_id) <= 200;
  select * into v_mine from public.race_group_members m
    where m.user_id = v_uid and m.edition_id = p_edition_id;
  -- One shape for not a member, unknown, unverified and past (closed the day after the race).
  if v_mine.user_id is null or v_date is null or v_date < current_date - 1 then
    return jsonb_build_object('in', false);
  end if;
  return jsonb_build_object(
    'in', true,
    'canInvite', v_date >= current_date,
    'link', case when v_date >= current_date then v_mine.invite_token end,
    'goalShown', v_mine.goal_sec is not null,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', p.public_name, 'goalSec', m.goal_sec, 'me', m.user_id = v_uid,
               'viaMe', coalesce(m.invited_by = v_uid, false),
               'new', m.user_id <> v_uid and m.joined_at > v_mine.seen_at)
             order by m.goal_sec nulls last, p.public_name)
      from public.race_group_members m
      join public.profiles p on p.id = m.user_id
      where m.group_id = v_mine.group_id and p.public_name is not null), '[]'::jsonb));
end; $$;
revoke all on function public.race_group(text) from public, anon;
grant execute on function public.race_group(text) to authenticated;
```

```sql
-- Creates the caller's group for an edition if they have none, then returns their link
-- (minting it on first use, or anew with p_reset). p_goal_sec applies only to a new row
-- (a shown goal); once the row exists, the goal switch writes through setGroupGoal.
create or replace function public.race_group_link(p_edition_id text, p_goal_sec integer default null, p_reset boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_row   public.race_group_members%rowtype;
  v_group uuid;
  v_goal  integer := case when p_goal_sec between 600 and 86400 then p_goal_sec end;
begin
  if v_uid is null then raise exception 'race_group: no authenticated user' using errcode = '28000'; end if;
  perform public.race_group_purge();
  if not exists (select 1 from public.race_editions e where e.id = p_edition_id
                 and e.verified and e.date >= current_date and length(p_edition_id) <= 200) then
    return jsonb_build_object('status', 'closed');
  end if;
  perform 1 from public.profiles p where p.id = v_uid and p.public_name is not null for share;
  if not found then return jsonb_build_object('status', 'name_required'); end if;
  select * into v_row from public.race_group_members m
    where m.user_id = v_uid and m.edition_id = p_edition_id for update;
  if not found then
    if (select count(*) from public.race_group_members m join public.race_editions e on e.id = m.edition_id
        where m.user_id = v_uid and e.date >= current_date) >= 20 then
      return jsonb_build_object('status', 'limit');
    end if;
    insert into public.race_groups (edition_id) values (p_edition_id) returning id into v_group;
    insert into public.race_group_members (user_id, edition_id, group_id, goal_sec, invite_token)
      values (v_uid, p_edition_id, v_group, v_goal, replace(pg_catalog.gen_random_uuid()::text, '-', ''))
      returning * into v_row;
  elsif v_row.invite_token is null or p_reset then
    update public.race_group_members set invite_token = replace(pg_catalog.gen_random_uuid()::text, '-', '')
      where user_id = v_uid and edition_id = p_edition_id returning * into v_row;
  end if;
  return jsonb_build_object('status', 'ok', 'token', v_row.invite_token);
end; $$;
revoke all on function public.race_group_link(text, integer, boolean) from public, anon;
grant execute on function public.race_group_link(text, integer, boolean) to authenticated;
```

Two racing first calls: the loser hits the primary key and rolls back (its
group too); the client retries once and gets the winner's link.

```sql
create or replace function public.race_group_join(p_token text, p_goal_sec integer default null, p_switch boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_inv   public.race_group_members%rowtype;
  v_mine  public.race_group_members%rowtype;
  v_goal  integer := case when p_goal_sec between 600 and 86400 then p_goal_sec end;
begin
  if v_uid is null then raise exception 'race_group: no authenticated user' using errcode = '28000'; end if;
  perform public.race_group_purge();
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then return jsonb_build_object('status', 'gone'); end if;
  -- FOR SHARE: the inviter can't leave mid-join (invited_by must still resolve).
  select * into v_inv from public.race_group_members m where m.invite_token = p_token for share;
  if not found or not exists (select 1 from public.race_editions e
      where e.id = v_inv.edition_id and e.verified and e.date >= current_date) then
    return jsonb_build_object('status', 'gone');
  end if;
  if v_inv.user_id = v_uid then return jsonb_build_object('status', 'already', 'editionId', v_inv.edition_id); end if;
  perform 1 from public.profiles p where p.id = v_uid and p.public_name is not null for share;
  if not found then return jsonb_build_object('status', 'name_required'); end if;
  -- Serializes joins per group, so the cap is exact.
  perform 1 from public.race_groups g where g.id = v_inv.group_id for update;
  select * into v_mine from public.race_group_members m
    where m.user_id = v_uid and m.edition_id = v_inv.edition_id;
  if v_mine.group_id = v_inv.group_id then
    return jsonb_build_object('status', 'already', 'editionId', v_inv.edition_id);
  end if;
  if (select count(*) from public.race_group_members m where m.group_id = v_inv.group_id) >= 12 then
    return jsonb_build_object('status', 'full');
  end if;
  if v_mine.user_id is not null then
    if not p_switch then return jsonb_build_object('status', 'other_group'); end if;
    delete from public.race_group_members where user_id = v_uid and edition_id = v_inv.edition_id;
  elsif (select count(*) from public.race_group_members m join public.race_editions e on e.id = m.edition_id
         where m.user_id = v_uid and e.date >= current_date) >= 20 then
    return jsonb_build_object('status', 'limit');
  end if;
  insert into public.race_group_members (user_id, edition_id, group_id, goal_sec, invited_by)
    values (v_uid, v_inv.edition_id, v_inv.group_id, v_goal, v_inv.user_id);
  return jsonb_build_object('status', 'ok', 'editionId', v_inv.edition_id);
end; $$;
revoke all on function public.race_group_join(text, integer, boolean) from public, anon;
grant execute on function public.race_group_join(text, integer, boolean) to authenticated;
```

`full`, `already` and `other_group` tell a token holder the token is current,
which the preview already tells them; nothing distinguishes a reset token from
one that never existed.

### The purge: `race_group_purge()`

The two writing definers call it first; at most 50 groups per pass keeps a
call cheap. In a quiet period past groups wait, already closed to every read.

```sql
create or replace function public.race_group_purge()
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  -- Groups whose race is more than 7 days past (members cascade).
  delete from public.race_groups g where g.id in (
    select g2.id from public.race_groups g2 join public.race_editions e on e.id = g2.edition_id
    where e.date < current_date - 7 limit 50 for update of g2 skip locked);
  -- Empty groups. Locked first, then re-checked in a new statement: a join holds the
  -- group FOR UPDATE, so a group being joined is skipped, never deleted under it.
  for v_id in select g.id from public.race_groups g
      where g.created_at < pg_catalog.now() - interval '1 day'
        and not exists (select 1 from public.race_group_members m where m.group_id = g.id)
      limit 50 loop
    perform 1 from public.race_groups g where g.id = v_id for update skip locked;
    if found and not exists (select 1 from public.race_group_members m where m.group_id = v_id) then
      delete from public.race_groups where id = v_id;
    end if;
  end loop;
end; $$;
revoke all on function public.race_group_purge() from public, anon, authenticated;
```

Follow-up: a scheduled purge (bounding quiet periods), shared with the race
field's still-missing one and the 30-day sweep of unhandled name reports.

### The preview: `race_group_preview(p_token text, p_count boolean)`

Service-role only, so it stays out of `CLIENT_CALLABLE_DEFINERS`.

```sql
create or replace function public.race_group_preview(p_token text, p_count boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_ok     boolean := p_token is not null and p_token ~ '^[0-9a-f]{32}$';
  v_group  uuid;
  v_ed     text;
  v_name   text;
  v_race   record;
  v_count  integer;
  v_state  text := 'gone';
begin
  if v_ok then  -- a malformed token gets no lookup at all
    select m.group_id, m.edition_id, p.public_name into v_group, v_ed, v_name
      from public.race_group_members m join public.profiles p on p.id = m.user_id
      where m.invite_token = p_token;
    select e.id, e.date, e.distance_km, r.name, r.city into v_race
      from public.race_editions e join public.races r on r.slug = e.race_slug
      where e.id = v_ed and e.verified and e.date >= current_date;
    if v_group is not null and v_name is not null and v_race.id is not null then
      select count(*) into v_count from public.race_group_members m where m.group_id = v_group;
      v_state := case when v_count >= 12 then 'full' else 'ok' end;
    end if;
    -- Only well-formed tokens count, so junk can't inflate 'gone'.
    if p_count then
      insert into public.race_group_opens (week, state)
        values (date_trunc('week', current_date)::date, v_state)
        on conflict (week, state) do update set n = public.race_group_opens.n + 1;
    end if;
  end if;
  if v_state = 'gone' then return jsonb_build_object('state', 'gone'); end if;
  return jsonb_build_object('state', v_state, 'editionId', v_race.id,
    'race', jsonb_build_object('name', v_race.name, 'date', v_race.date,
                               'distanceKm', v_race.distance_km, 'city', v_race.city),
    'inviter', v_name, 'count', v_count);
end; $$;
revoke all on function public.race_group_preview(text, boolean) from public, anon, authenticated;
grant execute on function public.race_group_preview(text, boolean) to service_role;
```

Every state, exactly:

- **gone** (malformed, unknown or reset token; unverified, unknown or past
  edition, `date < current_date`; link owner with no public name):
  `{"state":"gone"}`, no other key.
- **ok** and **full** (12 members) share one shape:

```json
{ "state": "ok", "editionId": "bilbao-half-2027-04-11",
  "race": { "name": "Bilbao Half", "date": "2027-04-11", "distanceKm": 21.1, "city": "Bilbao" },
  "inviter": "Marta G.", "count": 2 }
```

`count` includes the inviter. `editionId` is there because the page stores
it with the token on a tap ("Carrying the invite"). The rest is exactly 4b:
public catalogue data, the one name the sender put on the link, a number up to
12. No other member's name or goal, no id, no date.

## The invite page's data: edge function `group-invite`

`supabase/functions/group-invite/` (`verify_jwt = false` in
`supabase/config.toml`, commented like `live-watch`); pure half in
`_shared/raceGroup.mjs` (`GROUP_TOKEN_RE = /^[0-9a-f]{32}$/`, shared with the
client and pinned to the SQL check; `previewBody(raw)`).

- **POST** `{ "t": "<token>", "open": true }`, so no URL log holds the token.
  Only the public page's first read sends `open`; the join sheet's read, bots
  (`isBot`) and HEAD are not counted; a junk `open` is ignored.
- **Per-IP limit**, 30 a minute, `live-watch`'s code (courtesy; entropy is the
  control): over it, `429 {code:"RATE_LIMIT"}`. `Cache-Control: no-store`,
  CORS `*` for `live-watch`'s reason.
- **Answers**: `200` with the preview (`previewResponse` whitelists the RPC
  result, so a column added later cannot leak; anything malformed becomes the
  one `gone`), `400` for a body that is not `{ t: string, open? }` (512 bytes
  at most), `405` for anything but POST/OPTIONS, `429`, `503`. A malformed
  token answers `gone` without calling the database (the SQL check stays as
  the second wall). `countsOpen(open, isBot(user-agent))` is the pure rule for
  `p_count`.
- The RPC failing (including the function deploying before its migration,
  `PGRST202`) answers `503`, never `gone`: a dead link and a broken server are
  different messages to the visitor. This deliberately differs from
  `live-watch`, which answers a missing table with its uniform `{ live: false }`
  (there "nothing live" is also true; here "this link no longer works" would be
  a lie that sends the invitee away).

## Threat model, and what it cannot stop

- **The link is a capability.** Its holder sees the sender's public name, the
  race and the count; signed in with a public name, they can join and see every
  member's name and shown goal. A forwarded link admits whoever it reaches, up
  to 12. Bounded by the cap, the sender's reset (immediate, server-side),
  leaving, and the group closing the day after the race. The invite sheet says
  "Anyone with your link can join" before the first send.
- **Not stoppable:** a member screenshotting names and goals; a link in chat
  backups or browser history staying usable until reset or the race passes; a
  sender's public name read by anyone the link was forwarded to, before a
  reset; and, on a **shared browser**, the 24-hour stash (below) holding a
  token after a tap, so another account signing in there within the day is
  offered the join sheet. The sheet always says "Joining as <public name>" and
  needs an explicit tap, and sign-out clears the stash.
- **Enumeration**: 122 random bits, not the limit; every dead token answers
  alike (a malformed one skips the lookup, telling nothing about real tokens).
- **Join/leave churn** re-announces a member on Home; bounded by the caps and
  reporting. **One public name** links field and group appearances (said on
  the Public name page).
- **No ids leave the server**: no user id, group id or date; `viaMe` and `new`
  are booleans about the caller's own relation.
- **Reported names**: the Manage sheet writes `race_reports` (`reason =
  'group_name'`, `edition_id`, name text in `note`; `reason` is free text).
  `notify-contribution` gains the case (built); moderation is the field's SQL over
  `race_group_members`, and clearing the name removes the runner from groups.

## URL and routing

- **Link**: `https://run.camboulive.solutions/join/<token>` (`inviteUrl` on
  `shareOrigin()`, so a native shell builds the web address).
- **Production, no infra change**: `/join/<token>` is no bucket object, so
  CloudFront's existing 403/404 error responses serve `index.html` with a 200;
  `base: '/'` keeps asset URLs absolute. `main.tsx` branches on
  `parseJoinToken(location.pathname)` **before `<App/>`**, like `/watch/`: lazy
  `src/join/PublicInvite.tsx` behind `ChunkLoadBoundary` (fallback `<App/>`),
  folded out by `VITE_NATIVE_BUILD`, with `initPublicPageTelemetry()`.
- **Privacy on the page**: `noindex, nofollow` and `no-referrer` while mounted;
  `scrubUrl` redacts `/join/<token>`; `robots.txt` gains `Disallow: /join/`; no
  `src/supabase.ts` import (`fetchInvitePreview` is a plain `fetch` with the
  anon key, like `fetchLiveWatch`).
- **PR previews** have no SPA fallback (`/pr/<n>/join/<t>` is a 403, as for
  `/watch/`): test with `npm run dev` and component tests, then production.
- **Native shells** have only a custom scheme, so the link opens in the
  browser. An invitee with the app signs in on the web ("I already use Running
  Coach") and joins there; an up-to-date app shows the group on its next
  open, and the page says so. An https app link stays deferred (`docs/watch-cta.md`, "Later").
- **Later: link previews** (the link unfurls as the homepage today). Generic
  tags cost a `/join/*` behaviour and `join.html` in Terraform; tags naming the
  inviter would land in every unfurler's cache, so generic only, if ever.

## Carrying the invite through sign-up

`src/utils/landingIntent.ts` is the module `docs/watch-cta.md` designed and
never built, built here with one intent, `join` (`start`/`race` can follow).
No token ever goes into an auth request or a confirmation email, and no
`?join=` query is read: the stash is the only carrier.

- **Written only on a tap.** 4b's two buttons call `captureJoinIntent({ token,
  editionId, auth })` (`editionId` from the preview the page already fetched),
  then `location.assign(BASE_URL)`. **`localStorage`** key `rc_landing_intent`
  (`{ v: 1, join, editionId, auth, at }`), removed after 24 hours, consumed
  once, cleared on sign-out (`App.tsx`). Nothing is stored on load; this is
  storage the visitor asked for by pressing a button, the footing of the watch
  page's followed-runners list (`rc_watch_follows`, written only on Follow).
  Not sessionStorage, because an email confirmation opens in a new tab.
- **Signed out**: `MarketingGate` opens `LoginScreen` on first render with
  `intent` from the stash (peeked, never spent); the static fallback in `App.tsx`
  (marketing chunk failed to load) does the same, so the form opens either way.
  Google and Apple return to the same browser; an
  email confirmation opened in the same browser finds the stash in its new
  tab. One opened on another device or browser (a chat app's in-app browser
  counts) loses it; the invitee reopens their link, signed in, and lands on the
  join sheet.
- **Onboarding**: with a `join` stashed, `OnboardingWizard` starts on the race
  branch when no intent is saved and pre-picks the edition once
  (`listKnownRaces({ editionIds })`, verified and after today only, through
  `pick()`), unless the runner chose another branch or already picked a race.
  Every step stays; the wizard only **peeks**, and an id that no longer
  resolves falls back to the normal picker silently.
- **Onboarded**: `RunningCoach`, once the store is loaded and reconciled and
  onboarding is not running (`!loading && !onboarding`, which also covers old
  accounts with a name but no `onboarded` flag), consumes the stash into
  `pendingGroupJoin` (cleared by `goHome`) and `setTab("races")`; this is the
  one reader, run from an effect and `subscribeStoreReconciled`. `RacesView`
  resolves the edition (verified only; otherwise a "no longer works" toast and
  the intent ends), opens its `RaceSheet` with `groupJoin={token}`, and the card
  opens the join sheet ("Joining as <public name>"). Closing either sheet ends
  `pendingGroupJoin`. Nothing is written before Join, and the race is not
  listed until then. Sign-out (`signOutFlushed`) clears the stash.

## Client data flow

### Modules

- `src/raceGroup.ts`, the only module touching the tables and functions:
  `fetchRaceGroup(editionId)` (`null` = read failed: the card hides, never
  offers a second group), `getGroupLink(editionId, goalSec, reset)` (one retry
  on a racing first call), `joinGroup(token, goalSec, switchGroup)`,
  `leaveGroup(uid, editionId)` (a plain own-row delete), `setGroupGoal`,
  `syncGroupGoal` (updates only a goal already shown, queued like
  `syncFieldGoal`), `markGroupSeen(uid, editionIds)`, `fetchMyGroups(uid)` (own
  rows: `edition_id, seen_at`), `groupNewsFor(group)` (pure: the first `new`
  member, since the server sends no dates, whether through my link, how many
  new), `leaveGroups(uid, editionIds)` (the owed-leave delete `raceField.ts` calls). Every read destructures
  `error` (lint) and **names its columns** (column grants: `*` or a bare
  `.select()` after an update/delete is `42501`).
- `src/raceGroupInvite.ts` (no supabase import, so the public chunk stays
  small): `parseJoinToken`, `inviteUrl`, `fetchInvitePreview(token, { open })`,
  `inviteMessage(t, race, url)` (reads `races.group.invite.message`, added with
  the public page's copy since the module lives here), and `isGroupToken`
  re-exported. A full group stores no intent: its one button just opens the app.
- `src/utils/landingIntent.ts` (above): `captureJoinIntent({ token, editionId,
  auth: "signup" | "signin" })` (false when storage is blocked), `peekJoinIntent()`,
  `consumeJoinIntent()`, `clearLandingIntent()`; each read validates and drops a
  stale or junk stash. It imports `isGroupToken` from `raceGroupInvite.ts`, never
  `raceGroup.ts`, which pulls in the supabase client.
- `src/raceField.ts`: `sendLeaves` deletes field and group rows for owed
  editions and clears an entry only when both succeed; leaves owed before the
  migration lands keep retrying on the existing backoff until it does.
- `src/share/shareLinkText.ts`: `shareText({ text, url })`: Capacitor `Share`
  on native (Android System WebView has no `navigator.share`), `navigator.share`
  on the web, then clipboard. Returns `shared | copied | dismissed | blocked |
  failed`: a dismissed sheet is a "no", and `blocked` (`NotAllowedError`, the
  tap's activation expired during the await) copies nothing, so the sheet can ask
  for a second tap. `text` already carries the link; `url` is what the caller
  toasts when even the clipboard fails.

### Surfaces

All sheets use `Sheet` (which registers `useDismissable`), `Button`,
`RadioRow`, `ToggleSwitch`, semantic tokens only.

- **`PublicNameInline`** (`src/components/`), extracted from `FieldJoinSheet`
  and shared with the invite and join sheets: one name field everywhere (the
  "improve the flow" ask). `PublicNameRow` is the group sheets' name line (name
  and Change, or the field itself when there is none); a failed name read shows
  `PublicNameRetry`, never an empty field.
- **Race page**: `RaceGroupCard` (`src/components/races/`) above
  `RaceFieldCard` in `RaceSheet`. In a group (4d), whether or not the race is
  still listed: title, rows of name + goal or "no goal shown" (yours marked),
  "Invite someone else" (upcoming only), "Manage", footnote; opening it marks
  the group seen. Not in one, on a listed, upcoming, verified catalogue
  edition: one row, "Running it with someone?", opening the invite sheet.
  `RaceSheet` shows it for any verified catalogue edition (past ones too: the
  server closes the group the day after) and takes `groupJoin` (a token) and
  `onGroupJoinClosed`; the card's `joinToken` opens the join sheet over it, and
  a join lists the race (`addWishlist`).
- **Invite sheet** (4a, `src/modals/GroupInviteSheet.tsx`): your name (Change
  opens the inline field; required), goal switch (off; its second line is the
  goal that would be shown, and without a goal there is no switch, only "add one
  on the race page", as on the join and manage sheets), "Never your runs, routes, plan or email", message preview, "Send the
  link", footnote. Send runs `getGroupLink` then `shareText`; a share refused
  after the await (`NotAllowedError`, result `blocked`) leaves the link on screen
  for a second tap ("Share the link"); the sheet closes only on a share or a copy.
  The goal switch is written by the first link on a new group, and through
  `setGroupGoal` once a row exists.
- **Join sheet** (4c, `src/modals/GroupJoinSheet.tsx`): reads the preview
  (`open: false`); "Joining as <public name>" over the prefilled name field (so
  another account on a shared browser sees whose name it is), goal switch
  (off), "Count me among app runners" (off, only when not in the field; a
  `count` membership via `setFieldChoice`), "Join the group", "Not now, just
  the plan". `other_group` offers "Switch to Marta G.'s group"; other refusals
  toast and close (a failed call toasts and stays). An invite whose edition is not
  the race page's own reads as a dead link.
- **Manage sheet** (`src/modals/GroupManageSheet.tsx`): goal switch (through
  `setGroupGoal`, also for the invite sheet's switch once a row exists), "Reset
  my link" and "Leave the group" (each confirmed with `ModalOverlay` +
  `ConfirmButtons`), "Report a name" (one of the others).
- **Public name page**: a "Your groups" list (`fetchMyGroups`, race label and
  Leave per row, confirmed), the way out that never depends on the race list or
  the race page; Remove, with groups, asks first and names the group count.
- **Home** (4e, `src/components/races/GroupNewsCard.tsx`): slot `groupNews`
  after `weekReview`, before `overdue`. `RunningCoach` builds it once per
  session after reconciliation and on foreground: `fetchMyGroups`, then
  `fetchRaceGroup` for the 3 soonest upcoming memberships, kept if any member
  is `new`. It names the newest joiner, "Joined from your link" only when
  `viaMe`, the goal only when shown; "See the group", "Invite another". Spent
  by `useSeenOnScreen` or a button (`markGroupSeen`); server state, no flag.
- **Goal sync**: `setGoal` and `updateTargetGoal` (and its undo) call
  `syncGroupGoal` next to `syncFieldGoal`.

Fetching: the card reads `race_group` on every open and after the viewer's own
change; no polling, no cross-open cache, no `localStorage` (other people's
data). The public page reads once per load, with a retry on error.

## Copy (en / fr / es)

Keys under `races.group.*` and `groupInvite.*` (main locale files, like
`liveShare.public.*`); sentence case, `tu`/`tú`, `course`/`carrera`, no em
dashes, `_one`/`_other` plurals. A sample; the locale files are the source.

| Key | en | fr | es |
|---|---|---|---|
| `races.group.entry.title` | Running it with someone? | Tu cours avec quelqu'un ? | ¿Corres con alguien? |
| `races.group.invite.foot` | Up to 12 people. Anyone with your link can join. Anyone can leave, and you can reset your link so it stops working for people who have not joined yet. | Jusqu'à 12 personnes. Toute personne qui a ton lien peut rejoindre le groupe. Chacun peut partir, et tu peux réinitialiser ton lien pour qu'il ne marche plus pour ceux qui ne l'ont pas encore rejoint. | Hasta 12 personas. Cualquiera con tu enlace puede unirse. Cualquiera puede salir, y puedes restablecer tu enlace para que deje de funcionar para quien aún no se haya unido. |
| `races.group.invite.message` | I'm running {{race}} on {{date}}. Join me on Running Coach: {{url}} | Je cours {{race}} le {{date}}. Rejoins-moi sur Running Coach : {{url}} | Voy a correr {{race}} el {{date}}. Únete en Running Coach: {{url}} |
| `races.group.join.as` | Joining as {{name}} | Tu rejoins en tant que {{name}} | Te unes como {{name}} |
| `groupInvite.title` | {{name}} invited you to run it together | {{name}} t'invite à courir cette course ensemble | {{name}} te invita a correr esta carrera juntos |
| `groupInvite.count_other` | {{name}} and {{count}} others are in | {{name}} et {{count}} autres personnes participent | {{name}} y {{count}} personas más participan |
| `groupInvite.foot` | Your group sees the name you choose, and your goal time only if you turn it on. Works in your browser, nothing to install. Have the app? Join here with the same account; the group shows in the app once it is up to date. | Ton groupe voit le nom que tu choisis, et ton objectif de temps seulement si tu l'affiches. Ça marche dans ton navigateur, rien à installer. Tu as l'app ? Rejoins ici avec le même compte, le groupe s'affichera dans l'app une fois à jour. | Tu grupo ve el nombre que elijas, y tu tiempo objetivo solo si lo activas. Funciona en tu navegador, sin instalar nada. ¿Tienes la app? Únete aquí con la misma cuenta; el grupo aparecerá en la app cuando esté actualizada. |
| `groupInvite.benefits.plan` | A free training plan that ends on race day | Un plan d'entraînement gratuit qui se termine le jour de la course | Un plan de entrenamiento gratis que termina el día de la carrera |
| `groupInvite.benefits.group` | See who in your group is running it, and the time each is aiming for | Vois qui de ton groupe la court, et le temps que chacun vise | Mira quién de tu grupo la corre y el tiempo que busca cada uno |
| `groupInvite.benefits.live` | On the day, a live link so the others can follow you | Le jour J, un lien en direct pour que les autres te suivent | El día de la carrera, un enlace en directo para que los demás te sigan |
| `groupInvite.gone` | This link no longer works. Ask whoever sent it for a new one. | Ce lien ne marche plus. Demande-en un nouveau à la personne qui te l'a envoyé. | Este enlace ya no funciona. Pide uno nuevo a quien te lo envió. |
| `races.group.join.title_one` | Run it with {{name}} and 1 other? | Courir avec {{name}} et 1 autre personne ? | ¿Correr con {{name}} y 1 persona más? |
| `races.group.join.switch` | You're already in a group for this race. Switch to {{name}}'s? | Tu es déjà dans un groupe pour cette course. Passer dans celui de {{name}} ? | Ya estás en un grupo para esta carrera. ¿Cambiar al de {{name}}? |
| `races.group.card.title` | Running it together · {{count}} of you | En groupe sur cette course · {{count}} coureurs | En grupo en esta carrera · {{count}} personas |
| `races.group.card.foot` | No times, no positions, no ranking after the race. The group closes the day after it. | Pas de temps, pas de classement après la course. Le groupe ferme le lendemain. | Sin tiempos ni clasificación después de la carrera. El grupo se cierra al día siguiente. |
| `races.group.home.joined` | {{name}} is running it with you. | {{name}} court cette course avec toi. | {{name}} corre esta carrera contigo. |
| `races.group.home.viaMe` | Joined from your link. | Via ton lien. | Se unió con tu enlace. |
| `settings.publicName.removeGroups_other` | Removing your name also takes you out of your groups ({{count}}). | Retirer ton nom te fait aussi quitter tes groupes ({{count}}). | Quitar tu nombre también te saca de tus grupos ({{count}}). |

No `vous` (even plural), no `-ez` forms (`i18n.test.ts`), no gendered
participles ("Via ton lien").

## Metrics

- **`race_group_opens`**, a non-personal counter: weekly totals by state (the
  ISO week's Monday, UTC), written only by the preview, well-formed tokens only. Weekly because of the join
  analysis `docs/telemetry.md` requires: a quiet day's `n = 1` open could be
  lined up with the `joined_at` or `auth.users.created_at` that follows it,
  from the database alone. What remains: two backups dating an increment, and
  a week with a single open. Its `docs/telemetry.md` entry says exactly this.
- **Membership tables are personal-data ledgers** (ids, instants), read only
  as aggregates by `admin_metrics()` and disclosed in `public/privacy.html`.
- `admin_metrics()` (package 5, a new migration that replaces the whole
  function from its latest definition, `20261216192840_signup_source_counts.sql`)
  gains the section below, counted from **member rows**, never `race_groups`
  (a link, leave, link loop leaves empty groups). A starter is the row from the
  group's own transaction (`joined_at = created_at`); a join is any later row.

```sql
'groups', jsonb_build_object(
  'created_7d', (select count(*) from public.race_group_members m join public.race_groups g on g.id = m.group_id
               where m.joined_at = g.created_at and g.created_at >= b.t_7),
  'joins_7d', (select count(*) from public.race_group_members m join public.race_groups g on g.id = m.group_id
               where m.joined_at >= b.t_7 and m.joined_at > g.created_at),
  'new_runner_joins_7d', (select count(*) from public.race_group_members m
               join public.race_groups g on g.id = m.group_id join auth.users u on u.id = m.user_id
               where m.joined_at >= b.t_7 and m.joined_at > g.created_at and m.joined_at < u.created_at + interval '2 days'),
  'active', (select count(*) from (select m.group_id from public.race_group_members m
               join public.race_editions e on e.id = m.edition_id where e.date >= current_date
               group by 1 having count(*) >= 2) x),
  -- The last completed ISO week, never the week in progress.
  'opens_last_week', coalesce((select jsonb_object_agg(o.state, o.n) from public.race_group_opens o
               where o.week = date_trunc('week', current_date)::date - 7), '{}'::jsonb))
```

- Digest (`_shared/adminMetrics.mjs`, `groupsSection`): "Running it together"
  with "This week: 3 groups started, 5 joined by link (2 new runners)",
  "Invite page, last full week: 9 opened (1 full, 2 dead links)", "Upcoming
  groups of 2+: 4".
- No product-analytics events in v1.

## Account deletion, backup, purge

- **`delete_my_account`**: `user_id` cascades, `invited_by` clears itself, an
  empty group waits for the purge; a test pins the FKs.
- **Blob backup/restore**: groups are not exported; a restore that drops a race
  leaves its group (decision 5).
- **Whole-database restore** (`docs/backups.md`): clear `race_group_members`
  and `race_groups` before serving traffic, as for fields.
- **Purge**: `race_group_purge()` inside the writing definers; no job.
- **Privacy page** (package 5; it has no public-name or field text yet): a
  section "Running a race with others" covering the public name, the field and
  groups (who sees what, anyone with your link can join, reset, leave, removed
  with your name, "no longer shown from the day after the race, and deleted
  afterwards", no number of days), and the invite page (nothing stored on load;
  a tap keeps the invite in your browser up to 24 hours, until used or you sign
  out). "How long we keep" repeats the group line.

## Test plan

- **Conventions**: `CLIENT_CALLABLE_DEFINERS` and `scripts/log-scan.sh` gain the
  three client definers (exact signatures above; `logScan.test.ts` pins the
  names); `log-scan.sql` lists the three tables and `group-invite`; the purge,
  preview and trigger functions are revoked from client roles.
- **`src/raceGroupMigration.test.ts`** (text-level): `revoke all` then exactly
  the grants above; no select grant on `invited_by`/`group_id`; one policy on
  members, none elsewhere; cascades and `set null (invited_by)`; preview granted
  to `service_role` only; token check equals `GROUP_TOKEN_RE`; the `seen_at`
  trigger; `profiles_name_withdrawn` deletes group rows; both writers call
  `race_group_purge()`.
- **SQL behaviour**, in a scratch PGlite harness with stubbed `auth` as for the
  field PR (no database tests in CI; results recorded in the PR), then for real
  on the PR's Preview branch: create, link, reset (old token `gone` in preview
  and join, members kept); own link `already`; 12th join ok, 13th `full`, two
  concurrent joins at 11 leave 12; `other_group`, then switch; `name_required`;
  a name clear removes rows; an inviter's leave nulls `invited_by`; past,
  unverified, unknown editions share shapes; B can't read A's row, update
  `invite_token`/`group_id`/`joined_at`, or insert; **a member writes `seen_at
  = '2000-01-01'` and the stored value is `now()`**; the 21st upcoming group
  `limit`; the purge drops a group 8 days past and an empty day-old one, skips
  a locked group, stops at 50; `delete_my_account` leaves no member rows; each
  preview shape; a malformed token counts nothing, an unknown well-formed one
  counts `gone` in this ISO week's row.
- **Unit**: `raceGroup.ts` status mapping, and every chain names its columns
  (no `*`, no bare `.select()`); owed leaves cover both tables; `groupNewsFor`;
  `landingIntent` (tap-only write, 24 h expiry, consumed once, sign-out clear,
  storage blocked); `scrubUrl('/join/x')`; `previewBody`; digest lines.
- **Components**: `PublicInvite` (every state, meta tags, nothing stored on
  load, buttons store token + `editionId`, no `src/supabase.ts` import);
  `RaceGroupCard` (also for an unlisted race) and the three sheets ("Joining
  as", name required, goal switch, share fallback, statuses); `FieldJoinSheet`
  through the extraction; `PublicNamePage` "Your groups"; `GroupNewsCard` and
  the slot order; wizard pre-pick; `RunningCoach` reader and `goHome`;
  `MarketingGate` from the stash.
- `npm run typecheck:all`; an **Opus security review** of the final migration
  and edge function before merge.

## Deploy ordering

One PR, but migration, function and bundle still land in any order:
`group-invite` first answers 503 (retry); the app first gets failed reads (card
hidden), a failed link (toast), and owed leaves retrying until the migration
lands. An old bundle calls none of it and sends no group leave.

## Work packages (sequential commits on one branch, one PR)

Merged once, so migration, UI, privacy text and purge reach production
together; no feature flag. Each commit leaves lint, `typecheck:all` and tests
green.

1. **Server and data layer.** Creates the migration (`supabase migration new
   race_group`: tables, grants, policy, `seen_at` trigger, the five functions,
   `profiles_name_withdrawn` replaced), `supabase/functions/_shared/raceGroup.mjs`,
   `src/raceGroup.ts`, `src/raceGroupMigration.test.ts`, `src/raceGroup.test.ts`.
   Edits `src/raceField.ts` (+ test), `src/migrationConventions.test.ts`,
   `scripts/log-scan.sh`, `scripts/log-scan.sql` (tables), `CLAUDE.md` (two
   doors, accepted lints), `docs/telemetry.md` (`race_group_opens`). Accept:
   the SQL behaviour cases pass; no UI change.
2. **Preview and invite page.** Creates `supabase/functions/group-invite/`
   (`index.ts`, `deno.json`), `src/raceGroupInvite.ts`,
   `src/utils/landingIntent.ts`, `src/join/PublicInvite.tsx`, tests. Edits
   `supabase/config.toml`, `scripts/log-scan.sql` (functions), `src/main.tsx`,
   `src/telemetry/scrub.ts` (+ test), `public/robots.txt`, locales
   (`groupInvite.*`). Accept: every state tested; the buttons store token +
   `editionId` and land on `/`, which ignores the stash until package 4.
3. **In-app group.** Creates `src/components/PublicNameInline.tsx`,
   `src/components/races/RaceGroupCard.tsx`, `src/modals/GroupInviteSheet.tsx`,
   `src/modals/GroupJoinSheet.tsx`, `src/modals/GroupManageSheet.tsx`,
   `src/share/shareLinkText.ts`, tests. Edits `src/modals/FieldJoinSheet.tsx`,
   `src/modals/RaceSheet.tsx`, `src/views/RacesView.tsx`, `src/RunningCoach.tsx`
   (goal sync), `src/modals/settings/PublicNamePage.tsx` ("Your groups",
   warning), `supabase/functions/notify-contribution/index.ts`, locales. Accept:
   invite, join from a second account, manage, leave (also unlisted), reset,
   report on dev; field card unchanged.
4. **Sign-up carry.** Edits `src/App.tsx` (sign-out clear),
   `src/marketing/MarketingGate.tsx`, `src/modals/OnboardingWizard.tsx`,
   `src/RunningCoach.tsx` (`pendingGroupJoin`, `goHome`),
   `src/views/RacesView.tsx`, tests; no `LoginScreen` change. Accept: page,
   Google sign-up, onboarding with the race picked, join sheet; the same via an
   email confirmation opened in a new tab of the same browser.
5. **Return signal, metrics, privacy.** Creates
   `src/components/races/GroupNewsCard.tsx`, the `admin_metrics` migration
   (`supabase migration new admin_metrics_groups`), tests. Edits
   `src/views/Dashboard.tsx`, `src/RunningCoach.tsx` (`groupNews`),
   `supabase/functions/_shared/adminMetrics.mjs` (+ test), `public/privacy.html`,
   `docs/backups.md`, `docs/races.md`, `docs/social.md`,
   `docs/product-metrics.md`, this file (reduced to what is built). Accept: one
   Home card after a join, gone once seen; the digest renders with and without
   the section.
