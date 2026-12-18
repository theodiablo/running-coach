-- A public page per shared run card (docs/share-link.md, "Level B"): the card's validated
-- parameters, its 30-day preview image, a weekly opens counter and the purge that ends the image.

create table public.share_cards (
  token            text primary key check (token ~ '^[A-Za-z0-9_-]{22}$'),
  user_id          uuid references auth.users(id) on delete set null,
  run_id           text check (run_id is null or length(run_id) <= 200),
  style            text not null check (style in ('route', 'number', 'week')),
  card             jsonb check (card is null or octet_length(card::text) <= 65536),
  card_hash        text check (card_hash is null or card_hash ~ '^[0-9a-f]{64}$'),
  created_at       timestamptz not null default now(),
  image_expires_at timestamptz,
  revoked_at       timestamptz,
  constraint share_cards_card_iff_live check ((revoked_at is null) = (card is not null)),
  constraint share_cards_owner_or_tombstone check (revoked_at is not null or user_id is not null)
);
create index share_cards_user_idx on public.share_cards (user_id, created_at);
create index share_cards_live_hash_idx on public.share_cards (user_id, card_hash) where revoked_at is null;
create index share_cards_expiry_idx on public.share_cards (image_expires_at) where image_expires_at is not null;

comment on table public.share_cards is
  'One row per card shared as a link. A live row holds the validated card; a tombstone (revoked_at set) holds nothing but the token, style and dates. Rows are never deleted; the before-update trigger tombstones.';

alter table public.share_cards enable row level security;
revoke all on public.share_cards from anon, authenticated;
-- The owner reads their own rows, never the card, its hash or user_id; there is no client write.
grant select (token, run_id, style, created_at, image_expires_at, revoked_at) on public.share_cards to authenticated;
grant select, insert, update on public.share_cards to service_role;

create policy "share_cards own"
  on public.share_cards for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.share_card_images (
  token       text primary key references public.share_cards(token),
  png         bytea not null check (octet_length(png) <= 524288),
  sha256      text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_at timestamptz not null default now()
);
comment on table public.share_card_images is
  'The preview PNG of a live card, served as og:image for 30 days. In Postgres, not Storage; excluded from the daily backup. Service role only.';

alter table public.share_card_images enable row level security;
revoke all on public.share_card_images from anon, authenticated;
grant select, insert, delete on public.share_card_images to service_role;

-- Non-personal counter: page opens, weekly totals (docs/telemetry.md).
create table public.share_card_opens (
  week    date not null check (extract(isodow from week) = 1),
  outcome text not null check (outcome in ('ok', 'gone')),
  n       integer not null default 1,
  primary key (week, outcome)
);
alter table public.share_card_opens enable row level security;
revoke all on public.share_card_opens from anon, authenticated;
grant select, insert, update on public.share_card_opens to service_role;

-- Atomic bump for the `c` function (a supabase-js upsert cannot increment).
create or replace function public.share_card_open_count(p_outcome text)
returns void language sql volatile security invoker set search_path = '' as $$
  insert into public.share_card_opens as o (week, outcome)
    values (pg_catalog.date_trunc('week', current_date)::date, p_outcome)
    on conflict (week, outcome) do update set n = o.n + 1;
$$;
revoke all on function public.share_card_open_count(text) from public, anon, authenticated;
grant execute on function public.share_card_open_count(text) to service_role;

-- Tombstone by update, never delete: revoking, or the account going (the FK's set null),
-- erases the card and its image; a tombstone can change no further.
create or replace function public.share_cards_tombstone()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.revoked_at is not null then
    -- Only the FK's set null on a tombstone whose account is deleted may touch the row.
    if new.user_id is not null
       or (new.token, new.run_id, new.style, new.card, new.card_hash, new.created_at, new.image_expires_at, new.revoked_at)
          is distinct from
          (old.token, old.run_id, old.style, old.card, old.card_hash, old.created_at, old.image_expires_at, old.revoked_at) then
      raise exception 'share_cards: a removed card cannot change' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.token is distinct from old.token or new.style is distinct from old.style
     or (new.user_id is not null and new.user_id is distinct from old.user_id) then
    raise exception 'share_cards: token, style and owner are fixed' using errcode = '23514';
  end if;
  if new.revoked_at is not null or new.user_id is null then
    new.revoked_at := pg_catalog.now();
    new.card := null;
    new.card_hash := null;
    new.run_id := null;
    new.image_expires_at := null;
    delete from public.share_card_images where token = old.token;
  end if;
  return new;
end; $$;
revoke all on function public.share_cards_tombstone() from public, anon, authenticated;
create trigger share_cards_tombstone
  before update on public.share_cards
  for each row execute function public.share_cards_tombstone();

create or replace function public.share_cards_no_delete()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'share_cards: rows are tombstoned, never deleted' using errcode = '23514';
end; $$;
revoke all on function public.share_cards_no_delete() from public, anon, authenticated;
create trigger share_cards_no_delete
  before delete on public.share_cards
  for each row execute function public.share_cards_no_delete();

-- The caps, enforced where the race cannot be: one lock per user (daily created, live total), one global lock
-- for images. The functions pre-check as a fast path and map these errcodes: RC001 day, RC002 total, RC003 global.
create or replace function public.share_cards_caps()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
begin
  if new.user_id is null then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(new.user_id::text));
  if (select pg_catalog.count(*) from public.share_cards c
      where c.user_id = new.user_id and c.created_at >= pg_catalog.now() - interval '1 day') >= 20 then
    raise exception 'share_cards: daily cap' using errcode = 'RC001';
  end if;
  if (select pg_catalog.count(*) from public.share_cards c
      where c.user_id = new.user_id and c.revoked_at is null) >= 1000 then
    raise exception 'share_cards: live cap' using errcode = 'RC002';
  end if;
  return new;
end; $$;
revoke all on function public.share_cards_caps() from public, anon, authenticated;
create trigger share_cards_caps
  before insert on public.share_cards
  for each row execute function public.share_cards_caps();

-- An image belongs to a live card (RC004) and counts against the global daily budget (RC003).
create or replace function public.share_card_images_caps()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.share_cards c where c.token = new.token and c.revoked_at is null for share) then
    raise exception 'share_card_images: the card is not live' using errcode = 'RC004';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('share_card_images'));
  if (select pg_catalog.count(*) from public.share_card_images i
      where i.uploaded_at >= pg_catalog.now() - interval '1 day') >= 2000 then
    raise exception 'share_card_images: global daily cap' using errcode = 'RC003';
  end if;
  return new;
end; $$;
revoke all on function public.share_card_images_caps() from public, anon, authenticated;
create trigger share_card_images_caps
  before insert on public.share_card_images
  for each row execute function public.share_card_images_caps();

-- The client-visible flag: off until the maintainer flips it after the first real unfurl.
alter table public.app_config add column share_links boolean not null default false;
grant select (share_links) on public.app_config to anon, authenticated;
grant select on public.app_config to service_role;

-- The tables the share-card functions write as service_role besides their own.
grant select, insert on public.race_reports to service_role;

-- Staged rollout (docs/share-link.md): the functions also admit an account whose profiles.features has 'share_links'.
-- A client may not file the server's own report reason: the dedupe trusts it.
alter policy "race_reports insert own" on public.race_reports
  with check ((select auth.uid()) = reporter_id and reason <> 'share_page');

-- A live image is one past its expiry no longer: this ends it, as does a revoked card or an upload never
-- completed (no expiry an hour on). Bounded per call; the cron job repeats.
create or replace function public.purge_share_card_images()
returns integer language plpgsql volatile security invoker set search_path = '' as $$
declare v_n integer;
begin
  with gone as (
    select i.token from public.share_card_images i
    join public.share_cards c on c.token = i.token
    where c.revoked_at is not null
       or c.image_expires_at <= pg_catalog.now()
       or (c.image_expires_at is null and i.uploaded_at < pg_catalog.now() - interval '1 hour')
    limit 1000
  )
  delete from public.share_card_images i using gone where i.token = gone.token;
  get diagnostics v_n = row_count;
  return v_n;
end; $$;
revoke all on function public.purge_share_card_images() from public, anon, authenticated;
grant execute on function public.purge_share_card_images() to service_role;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('purge-share-card-images', '17 * * * *', $cron$select public.purge_share_card_images()$cron$);

-- admin_metrics() as of 20261218123147_signup_link_counts, plus the 'share_page' section.
create or replace function public.admin_metrics()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with
  bounds as (
    select
      now() as t_now,
      now() - interval '7 days' as t_7,
      now() - interval '14 days' as t_14,
      now() - interval '30 days' as t_30,
      to_char(current_date, 'YYYY-MM-DD') as d_now,
      to_char(current_date - 7, 'YYYY-MM-DD') as d_7,
      to_char(current_date - 14, 'YYYY-MM-DD') as d_14
  ),
  runs as (
    select s.user_id, r
    from public.app_state s
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(s.data->'rc_runs') = 'array' then s.data->'rc_runs' else '[]'::jsonb end
    ) r
  ),
  runs_7d as (
    select runs.* from runs, bounds b
    where r->>'date' > b.d_7 and r->>'date' <= b.d_now
  ),
  new_users as (
    select u.raw_app_meta_data->>'provider' as provider,
      coalesce(s.data->'rc_settings'->>'onboarded' = 'true', false) as onboarded,
      coalesce(jsonb_typeof(s.data->'rc_plan') = 'object', false) as planned,
      -- Runs carry local dates: ±1 day around the UTC days absorbs the offset; older imports and future-dated logs don't count.
      case when jsonb_typeof(s.data->'rc_runs') = 'array' then exists (
        select 1 from jsonb_array_elements(s.data->'rc_runs') r
        where r->>'date' >= to_char((u.created_at at time zone 'UTC')::date - 1, 'YYYY-MM-DD')
          and r->>'date' <= to_char((b.t_now at time zone 'UTC')::date + 1, 'YYYY-MM-DD')
      ) else false end as ran
    from auth.users u
    cross join bounds b
    left join public.app_state s on s.user_id = u.id
    where u.created_at >= b.t_7
  ),
  plans as (
    select s.data->'rc_plan' p
    from public.app_state s
    where jsonb_typeof(s.data->'rc_plan') = 'object'
  ),
  rounds as (
    select ar.model, ar.input_tokens, ar.output_tokens, ar.created_at
    from public.agent_rounds ar
  ),
  tokens as (
    select
      w.name,
      coalesce(jsonb_object_agg(t.model, jsonb_build_object(
        'rounds', t.rounds, 'input', t.input, 'output', t.output
      )) filter (where t.model is not null), '{}'::jsonb) as by_model
    from (values ('7d'), ('30d'), ('all')) w(name)
    left join lateral (
      select rd.model, count(*) rounds, sum(rd.input_tokens) input, sum(rd.output_tokens) output
      from rounds rd, bounds b
      where w.name = 'all'
         or (w.name = '7d' and rd.created_at >= b.t_7)
         or (w.name = '30d' and rd.created_at >= b.t_30)
      group by rd.model
    ) t on true
    group by w.name
  ),
  broadcasts as (
    select lb.user_id, lb.started_at, lb.shared_public, lb.cheers,
      (select count(*) from public.live_broadcast_viewers v where v.broadcast_id = lb.id) as viewers
    from public.live_broadcasts lb
  ),
  -- `kept`: the hand-off (or the close) was on the style the builder pre-selected.
  share_counts as (
    select c.day, c.event, c.entry, c.platform, c.preselected, c.chosen, c.first_share, c.n,
      c.chosen = c.preselected as kept
    from public.share_card_counts c
  ),
  -- A visit that shared = its first hand-off; one that didn't = its `closed` count.
  -- Counts are per day, so '7d' is the 7 completed UTC days: weekly digests tile, none is lost.
  share_windows as (
    select w.name, jsonb_build_object(
      'opened', jsonb_build_object(
        'finish', coalesce(sum(e.n) filter (where e.event = 'opened' and e.entry = 'finish'), 0),
        'detail', coalesce(sum(e.n) filter (where e.event = 'opened' and e.entry = 'detail'), 0)
      ),
      'opened_by_platform', (
        select coalesce(jsonb_object_agg(platform, n), '{}'::jsonb)
        from (
          select o.platform, sum(o.n) n from share_counts o
          where o.event = 'opened' and (w.name = 'all' or (o.day >= k.d0 - 7 and o.day < k.d0))
          group by 1
        ) x
      ),
      'shared', coalesce(sum(e.n) filter (where e.event = 'shared'), 0),
      'saved', coalesce(sum(e.n) filter (where e.event = 'saved'), 0),
      'kept', jsonb_build_object(
        'shared', coalesce(sum(e.n) filter (where e.event in ('shared', 'saved') and e.first_share and e.kept), 0),
        'closed', coalesce(sum(e.n) filter (where e.event = 'closed' and e.kept), 0)
      ),
      'changed', jsonb_build_object(
        'shared', coalesce(sum(e.n) filter (where e.event in ('shared', 'saved') and e.first_share and not e.kept), 0),
        'closed', coalesce(sum(e.n) filter (where e.event = 'closed' and not e.kept), 0)
      ),
      -- Every hand-off, "preselected>chosen".
      'handoffs', (
        select coalesce(jsonb_object_agg(k, n), '{}'::jsonb)
        from (
          select h.preselected || '>' || h.chosen k, sum(h.n) n from share_counts h
          where h.event in ('shared', 'saved') and (w.name = 'all' or (h.day >= k.d0 - 7 and h.day < k.d0))
          group by 1
        ) x
      )
    ) as v
    from (values ('7d'), ('all')) w(name)
    cross join (select (pg_catalog.now() at time zone 'UTC')::date as d0) k
    left join share_counts e on (w.name = 'all' or (e.day >= k.d0 - 7 and e.day < k.d0))
    group by w.name, k.d0
  ),
  -- Calendar UTC months: `back` months before the current one, null for all of them.
  source_windows as (
    select w.name, (
      select coalesce(jsonb_object_agg(source, n), '{}'::jsonb)
      from (
        select s.source, sum(s.n) n from public.signup_source_counts s
        where w.back is null or s.month = (k.m0 - pg_catalog.make_interval(months => w.back))::date
        group by 1
      ) x
    ) as by_source
    from (values ('month', 0), ('prev_month', 1), ('all', null)) w(name, back)
    cross join (select pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC')::date as m0) k
  ),
  -- The same calendar windows over the link-type totals.
  link_windows as (
    select w.name, (
      select coalesce(jsonb_object_agg(link, n), '{}'::jsonb)
      from (
        select s.link, sum(s.n) n from public.signup_link_counts s
        where w.back is null or s.month = (k.m0 - pg_catalog.make_interval(months => w.back))::date
        group by 1
      ) x
    ) as by_link
    from (values ('month', 0), ('prev_month', 1), ('all', null)) w(name, back)
    cross join (select pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC')::date as m0) k
  )
  select jsonb_build_object(
    'generated_at', b.t_now,
    'users', jsonb_build_object(
      'total', (select count(*) from auth.users),
      'new_7d', (select count(*) from auth.users u where u.created_at >= b.t_7),
      'new_prev7d', (select count(*) from auth.users u where u.created_at >= b.t_14 and u.created_at < b.t_7),
      'new_30d', (select count(*) from auth.users u where u.created_at >= b.t_30),
      'onboarded', (select count(*) from public.app_state s where s.data->'rc_settings'->>'onboarded' = 'true'),
      'premium', (select count(*) from public.profiles pr where pr.premium_until > b.t_now),
      -- This week's signups: how they signed in, and how far they have got since.
      'signups_7d', (
        select jsonb_build_object(
          'by_provider', coalesce((
            select jsonb_object_agg(provider, n)
            from (select coalesce(nu.provider, 'unknown') provider, count(*) n from new_users nu group by 1) x
          ), '{}'::jsonb),
          'onboarded', count(*) filter (where nu.onboarded),
          'planned', count(*) filter (where nu.planned),
          'ran', count(*) filter (where nu.ran)
        )
        from new_users nu
      )
    ),
    -- A data save is the only server-side trace of use: sessions refresh
    -- silently, so auth's last_sign_in_at undercounts by an order of magnitude.
    'active', jsonb_build_object(
      '7d', (select count(*) from public.app_state s where s.updated_at >= b.t_7),
      'prev7d', (select count(*) from public.app_state s where s.updated_at >= b.t_14 and s.updated_at < b.t_7),
      '30d', (select count(*) from public.app_state s where s.updated_at >= b.t_30)
    ),
    'runs', jsonb_build_object(
      'total', (select count(*) from runs),
      '7d', (select count(*) from runs_7d),
      'prev7d', (select count(*) from runs where r->>'date' > b.d_14 and r->>'date' <= b.d_7),
      'runners_7d', (select count(distinct user_id) from runs_7d),
      'gps_7d', (select count(*) from runs_7d where r->>'source' = 'gps'),
      'cross_training_7d', (select count(*) from runs_7d where r->>'type' = 'OTHER'),
      'km_7d', (
        select coalesce(round(sum((r->>'km')::numeric), 1), 0) from runs_7d
        where jsonb_typeof(r->'km') = 'number' and r->>'type' is distinct from 'OTHER'
      )
    ),
    'plans', jsonb_build_object(
      'total', (select count(*) from plans),
      'upcoming_race', (select count(*) from plans where p->>'raceDate' >= b.d_now),
      'by_style', (
        select coalesce(jsonb_object_agg(style, n), '{}'::jsonb)
        from (select coalesce(p->>'style', 'balanced') style, count(*) n from plans group by 1) x
      )
    ),
    'coach', jsonb_build_object(
      'conversations_total', (select count(*) from public.agent_trajectories),
      'conversations_7d', (select count(*) from public.agent_trajectories t where t.created_at >= b.t_7),
      'conversations_prev7d', (select count(*) from public.agent_trajectories t where t.created_at >= b.t_14 and t.created_at < b.t_7),
      'users_7d', (select count(distinct t.user_id) from public.agent_trajectories t where t.created_at >= b.t_7),
      'accepted_7d', (select count(*) from public.agent_trajectories t where t.created_at >= b.t_7 and t.status = 'accepted'),
      'tokens', (select jsonb_object_agg(name, by_model) from tokens)
    ),
    'feedback', jsonb_build_object(
      'beta_7d', (select count(*) from public.beta_feedback f where f.created_at >= b.t_7),
      'beta_total', (select count(*) from public.beta_feedback),
      'coach_flags_7d', (select count(*) from public.coach_feedback f where f.created_at >= b.t_7),
      'coach_flags_total', (select count(*) from public.coach_feedback)
    ),
    'integrations', (
      select coalesce(jsonb_object_agg(provider, n), '{}'::jsonb)
      from (select ic.provider, count(*) n from public.integration_connections ic group by 1) x
    ),
    'qr', jsonb_build_object(
      '7d', (select count(*) from public.qr_scans q where q.created_at >= b.t_7),
      'prev7d', (select count(*) from public.qr_scans q where q.created_at >= b.t_14 and q.created_at < b.t_7),
      'total', (select count(*) from public.qr_scans),
      'by_platform_7d', (
        select coalesce(jsonb_object_agg(platform, n), '{}'::jsonb)
        from (select q.platform, count(*) n from public.qr_scans q where q.created_at >= b.t_7 group by 1) x
      ),
      'by_platform_total', (
        select coalesce(jsonb_object_agg(platform, n), '{}'::jsonb)
        from (select q.platform, count(*) n from public.qr_scans q group by 1) x
      ),
      -- Kept for the formatter deployed before this migration; the digest now reads by_src_7d.
      'by_src_total', (
        select coalesce(jsonb_object_agg(src, n), '{}'::jsonb)
        from (select q.src, count(*) n from public.qr_scans q group by 1 order by n desc, q.src limit 20) x
      ),
      'by_src_7d', (
        select coalesce(jsonb_object_agg(src, n), '{}'::jsonb)
        from (
          select q.src, count(*) n from public.qr_scans q where q.created_at >= b.t_7
          group by 1 order by n desc, q.src limit 20
        ) x
      )
    ),
    'live', jsonb_build_object(
      'since', (select min(started_at) from broadcasts),
      'runs_7d', (select count(*) from broadcasts lb where lb.started_at >= b.t_7),
      'runs_prev7d', (select count(*) from broadcasts lb where lb.started_at >= b.t_14 and lb.started_at < b.t_7),
      'runners_7d', (select count(distinct lb.user_id) from broadcasts lb where lb.started_at >= b.t_7),
      'public_7d', (select count(*) from broadcasts lb where lb.started_at >= b.t_7 and lb.shared_public),
      'watched_7d', (select count(*) from broadcasts lb where lb.started_at >= b.t_7 and lb.viewers > 0),
      'watched_prev7d', (select count(*) from broadcasts lb where lb.started_at >= b.t_14 and lb.started_at < b.t_7 and lb.viewers > 0),
      'page_loads_7d', (select coalesce(sum(lb.viewers), 0) from broadcasts lb where lb.started_at >= b.t_7),
      'runs_total', (select count(*) from broadcasts),
      'watched_total', (select count(*) from broadcasts lb where lb.viewers > 0),
      'runners_with_link', (
        select count(*) from public.live_share_tokens t where t.revoked_at is null and t.user_id is not null
      ),
      'cheered_7d', (select count(*) from broadcasts lb where lb.started_at >= b.t_7 and lb.cheers > 0),
      'cheered_prev7d', (select count(*) from broadcasts lb where lb.started_at >= b.t_14 and lb.started_at < b.t_7 and lb.cheers > 0),
      'cheers_7d', (select coalesce(sum(lb.cheers), 0) from broadcasts lb where lb.started_at >= b.t_7),
      'cheers_prev7d', (select coalesce(sum(lb.cheers), 0) from broadcasts lb where lb.started_at >= b.t_14 and lb.started_at < b.t_7),
      'cheers_total', (select coalesce(sum(lb.cheers), 0) from broadcasts lb)
    ),
    'share_card', jsonb_build_object(
      'since', (select min(day) from share_counts),
      '7d', (select v from share_windows where name = '7d'),
      'total', (select v from share_windows where name = 'all')
    ),
    'signup_source', jsonb_build_object(
      'since', (select to_char(min(month), 'YYYY-MM') from public.signup_source_counts),
      'month', (select by_source from source_windows where name = 'month'),
      'prev_month', (select by_source from source_windows where name = 'prev_month'),
      'total', (select by_source from source_windows where name = 'all')
    ),
    'signup_link', jsonb_build_object(
      'since', (select to_char(min(month), 'YYYY-MM') from public.signup_link_counts),
      'month', (select by_link from link_windows where name = 'month'),
      'prev_month', (select by_link from link_windows where name = 'prev_month'),
      'total', (select by_link from link_windows where name = 'all')
    ),
    'race_groups', jsonb_build_object(
      'created_7d', (
        select count(*) from public.race_group_members m
        join public.race_groups g on g.id = m.group_id
        where m.joined_at = g.created_at and g.created_at >= b.t_7
      ),
      'joins_7d', (
        select count(*) from public.race_group_members m
        join public.race_groups g on g.id = m.group_id
        where m.joined_at >= b.t_7 and m.joined_at > g.created_at
      ),
      'new_runner_joins_7d', (
        select count(*) from public.race_group_members m
        join public.race_groups g on g.id = m.group_id
        join auth.users u on u.id = m.user_id
        where m.joined_at >= b.t_7 and m.joined_at > g.created_at
          and m.joined_at < u.created_at + interval '2 days'
      ),
      'active', (
        select count(*) from (
          select m.group_id from public.race_group_members m
          join public.race_editions e on e.id = m.edition_id
          where e.date >= current_date
          group by 1 having count(*) >= 2
        ) x
      ),
      -- The last completed ISO week, never the week in progress.
      'opens_last_week', coalesce((
        select jsonb_object_agg(o.state, o.n) from public.race_group_opens o
        where o.week = date_trunc('week', current_date)::date - 7
      ), '{}'::jsonb)
    ),
    'share_page', jsonb_build_object(
      -- The 7 completed UTC days, by style; removed rows (tombstones keep created_at) count.
      'created_7d', (
        select jsonb_build_object(
          'route', count(*) filter (where c.style = 'route'),
          'number', count(*) filter (where c.style = 'number'),
          'week', count(*) filter (where c.style = 'week'))
        from public.share_cards c
        where c.created_at >= date_trunc('day', b.t_now at time zone 'UTC') at time zone 'UTC' - interval '7 days'
          and c.created_at < date_trunc('day', b.t_now at time zone 'UTC') at time zone 'UTC'
      ),
      'live', (select count(*) from public.share_cards c where c.revoked_at is null),
      'removed', (select count(*) from public.share_cards c where c.revoked_at is not null),
      'live_images', (
        select count(*) from public.share_card_images i
        join public.share_cards c on c.token = i.token
        where c.revoked_at is null and c.image_expires_at > b.t_now
      ),
      'opens_last_week', coalesce((
        select jsonb_object_agg(o.outcome, o.n) from public.share_card_opens o
        where o.week = date_trunc('week', current_date)::date - 7
      ), '{}'::jsonb)
    )
  )
  from bounds b;
$$;

revoke execute on function public.admin_metrics() from public, anon, authenticated;
grant execute on function public.admin_metrics() to service_role;
