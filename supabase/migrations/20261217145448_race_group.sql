-- Running it together: a private group per race, joined by invite link (docs/race-group.md).
-- Members see each other's public name and opted-in goal; no id crosses users.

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
  primary key (user_id, edition_id),
  constraint race_group_members_group_user_key unique (group_id, user_id),
  foreign key (group_id, edition_id) references public.race_groups (id, edition_id) on delete cascade,
  foreign key (group_id, invited_by) references public.race_group_members (group_id, user_id)
    on delete set null (invited_by)
);
create index if not exists race_group_members_invited_by_idx on public.race_group_members (group_id, invited_by);

alter table public.race_group_members enable row level security;
revoke all on public.race_group_members from anon, authenticated;
-- Own row only: never group_id (a stable handle) nor invited_by (another account's id).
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

-- Non-personal counter: invite page opens, weekly totals (docs/telemetry.md).
create table if not exists public.race_group_opens (
  week   date not null check (extract(isodow from week) = 1),
  state  text not null check (state in ('ok', 'full', 'gone')),
  n      integer not null default 1,
  primary key (week, state)
);
alter table public.race_group_opens enable row level security;
revoke all on public.race_group_opens from anon, authenticated;

-- Clearing a public name leaves every group, in the same transaction (invoker: RLS lets
-- the runner delete their own rows). Keeps the field behaviour it already had.
create or replace function public.profiles_name_withdrawn()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.race_field_members set visibility = 'count', goal_sec = null
    where user_id = new.id and visibility = 'named';
  delete from public.race_group_members where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.profiles_name_withdrawn() from public, anon, authenticated;

comment on function public.profiles_name_withdrawn() is
  'When a public name is cleared: by-name race field memberships become count-only and the runner leaves every race group (docs/race-field.md, docs/race-group.md). SECURITY INVOKER: a runner only ever touches their own rows.';

-- race_group: the members read. SECURITY DEFINER by necessity, client-callable by design.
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

comment on function public.race_group(text) is
  'A race group as its member sees it: public names and shown goals, no ids or dates; one closed shape for anyone else. The members door next to race_field() (docs/race-group.md). SECURITY DEFINER by necessity, client-callable by design.';

-- Creates the caller's group for an edition if they have none, then returns their link
-- (minted on first use, or anew with p_reset). p_goal_sec applies only to a new row.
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

comment on function public.race_group_link(text, integer, boolean) is
  'Creates the caller''s race group if they have none and returns their invite link, minting or resetting it. SECURITY DEFINER by necessity (no client insert), client-callable by design (docs/race-group.md).';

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
  select * into v_inv from public.race_group_members m where m.invite_token = p_token
    and exists (select 1 from public.profiles ip where ip.id = m.user_id and ip.public_name is not null) for share;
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

comment on function public.race_group_join(text, integer, boolean) is
  'Joins the group a current invite link belongs to; every refusal is a status, a dead link is uniformly gone. SECURITY DEFINER by necessity (no client insert), client-callable by design (docs/race-group.md).';

-- Opportunistic cleanup, called by the two writing definers: at most 50 groups per pass.
create or replace function public.race_group_purge()
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  -- Groups whose race is more than 7 days past (members cascade).
  delete from public.race_groups g where g.id in (
    select g2.id from public.race_groups g2 join public.race_editions e on e.id = g2.edition_id
    where e.date < current_date - 7 limit 50 for update of g2 skip locked);
  -- Empty groups: locked first, then re-checked, so a group being joined is skipped.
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

-- The invite page's read, behind the group-invite edge function: service role only.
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
    -- Any well-formed token counts, junk included; the per-IP limit is a courtesy, not a guarantee.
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
