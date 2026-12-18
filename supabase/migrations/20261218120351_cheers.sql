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

-- admin_metrics() as of 20261217153729_admin_metrics_groups, plus the cheers keys in 'live'.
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
    )
  )
  from bounds b;
$$;

revoke execute on function public.admin_metrics() from public, anon, authenticated;
grant execute on function public.admin_metrics() to service_role;
