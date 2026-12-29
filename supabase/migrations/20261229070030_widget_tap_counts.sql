-- Home-screen widget taps: one total per UTC ISO week, platform, widget state and come-back line, never a row
-- per account. A week, not a day: a tap can lead straight to a run or a plan change the account's data dates.
-- docs/home-widget.md ("Tap counts"), docs/telemetry.md ("Non-personal server counters").

-- The state and line values are WIDGET_STATES and WIDGET_LINES in src/utils/homeWidgetTypes.ts.
create table public.widget_tap_counts (
  week     date not null check (extract(isodow from week) = 1),
  platform text not null check (platform in ('android', 'ios')),
  state    text not null check (state in ('run', 'race', 'rest', 'done', 'open', 'skipped', 'small', 'comeback', 'preplan', 'noplan', 'stale')),
  line     text not null default '' check (line in ('', 'tenMinutes', 'nothingToCatchUp', 'got15', 'reason', 'stillYourPlan', 'shoesOn', 'fiveOutFiveBack',
    'slowWelcome', 'slowCounts', 'planFits', 'oneRun', 'tooMuchPlan')),
  n        bigint not null default 0 check (n >= 0),
  primary key (week, platform, state, line),
  -- Only a come-back entry carries a line.
  check (line = '' or state = 'comeback')
);

comment on table public.widget_tap_counts is
  'Weekly totals of home-screen widget taps per enum combination. Non-personal: no id, no instant, no order, no day. Written only by widget_tap_count(); read by admin_metrics().';

alter table public.widget_tap_counts enable row level security;
revoke all on public.widget_tap_counts from anon, authenticated;

-- Definer: the caller may add one to a total but never read, write or order the rows.
-- Signed-in callers only; the week is the server's UTC ISO week. An unknown value fails a check.
create or replace function public.widget_tap_count(p_platform text, p_state text, p_line text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    return;
  end if;
  insert into public.widget_tap_counts as c (week, platform, state, line, n)
  values (pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'UTC')::date, p_platform, p_state, p_line, 1)
  on conflict (week, platform, state, line)
  do update set n = c.n + 1;
end;
$$;

revoke execute on function public.widget_tap_count(text, text, text) from public, anon;
grant execute on function public.widget_tap_count(text, text, text) to authenticated;

-- admin_metrics() as of 20261218223254_share_moment_counts, plus the 'widget_taps' section.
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
    where coalesce(c.chosen, c.preselected) in ('route', 'number', 'week')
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
  -- The moment cards (not a run's): one style per row, `chosen` on a hand-off, `preselected` on an open.
  moment_counts as (
    select c.day, c.event, coalesce(c.chosen, c.preselected) as style, c.n
    from public.share_card_counts c
    where coalesce(c.chosen, c.preselected) in ('badge', 'badges', 'stats', 'year')
  ),
  moment_windows as (
    select w.name, (
      select coalesce(jsonb_object_agg(style, jsonb_build_object(
        'opened', o, 'shared', sh, 'saved', sv
      )), '{}'::jsonb)
      from (
        select m.style,
          coalesce(sum(m.n) filter (where m.event = 'opened'), 0) o,
          coalesce(sum(m.n) filter (where m.event = 'shared'), 0) sh,
          coalesce(sum(m.n) filter (where m.event = 'saved'), 0) sv
        from moment_counts m
        where w.name = 'all' or (m.day >= k.d0 - 7 and m.day < k.d0)
        group by 1
      ) x
    ) as v
    from (values ('7d'), ('all')) w(name)
    cross join (select (pg_catalog.now() at time zone 'UTC')::date as d0) k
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
  ),
  -- The 4 completed UTC ISO weeks, never the one in progress: platform -> "state" or "state/line" -> taps.
  widget_taps as (
    select coalesce(jsonb_object_agg(p.platform, p.taps), '{}'::jsonb) as by_platform
    from (
      select x.platform, jsonb_object_agg(x.k, x.n) as taps
      from (
        select w.platform, w.state || case when w.line = '' then '' else '/' || w.line end as k, sum(w.n) as n
        from public.widget_tap_counts w
        cross join (select pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'UTC')::date as w0) t
        where w.week >= t.w0 - 28 and w.week < t.w0
        group by 1, 2
      ) x
      group by x.platform
    ) p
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
    'share_moments', jsonb_build_object(
      '7d', (select v from moment_windows where name = '7d'),
      'total', (select v from moment_windows where name = 'all')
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
    ),
    'widget_taps', (select by_platform from widget_taps)
  )
  from bounds b;
$$;

revoke execute on function public.admin_metrics() from public, anon, authenticated;
grant execute on function public.admin_metrics() to service_role;
