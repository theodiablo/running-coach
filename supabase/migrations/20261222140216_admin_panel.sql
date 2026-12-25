-- The maintainer admin panel (docs/admin-panel.md). Everything here is reached by the `admin` edge
-- function alone, after its gate: service-role-only tables, and security definer functions (they read
-- auth.users and other runners' app_state, and write catalogue rows service_role has no grant on).

-- ── Audit trail ───────────────────────────────────────────────────────────────
create table public.admin_audit (
  id         uuid primary key default gen_random_uuid(),
  at         timestamptz not null default now(),
  user_id    uuid not null,
  session_id text check (session_id is null or length(session_id) <= 80),
  action     text not null check (length(action) between 1 and 60),
  target     text check (target is null or length(target) <= 300),
  detail     jsonb check (detail is null or octet_length(detail::text) <= 8192)
);
create index admin_audit_at_idx on public.admin_audit (at desc);
create unique index admin_audit_session_idx on public.admin_audit (session_id) where action = 'session.start';

comment on table public.admin_audit is
  'What the admin panel did: one row per session start and per write. Append-only: service_role may insert and read, never update or delete.';

alter table public.admin_audit enable row level security;
revoke all on public.admin_audit from anon, authenticated, service_role;
grant select, insert on public.admin_audit to service_role;

-- ── Sessions that gave an authenticator code ─────────────────────────────────
-- The admin function checks the code itself; a row opens that one session for 12 hours. `step` is the
-- code's time step, unique so a code works once.
create table public.admin_unlocks (
  session_id text primary key check (length(session_id) between 1 and 80),
  user_id    uuid not null,
  at         timestamptz not null default now(),
  step       bigint not null unique
);

alter table public.admin_unlocks enable row level security;
revoke all on public.admin_unlocks from anon, authenticated, service_role;
grant select, insert, update on public.admin_unlocks to service_role;

-- ── Reports the maintainer has dealt with ─────────────────────────────────────
-- Its own table: race_reports is client-insertable, so a column there could be set by the reporter.
create table public.admin_report_handled (
  report_id  uuid primary key references public.race_reports(id) on delete cascade,
  at         timestamptz not null default now(),
  outcome    text not null check (outcome in ('dismissed', 'taken_down'))
);

alter table public.admin_report_handled enable row level security;
revoke all on public.admin_report_handled from anon, authenticated, service_role;
grant select on public.admin_report_handled to service_role;

-- ── Metrics over any window ───────────────────────────────────────────────────
-- Aggregates only, like admin_metrics(). Days are UTC, both ends included. `active` is null for a
-- window that ended before today: app_state keeps one updated_at, so past activity is not recoverable.
create function public.admin_metrics_range(p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with
  b as (
    select p_from as d0, p_to as d1,
      (p_from::timestamp at time zone 'UTC') as t0,
      ((p_to + 1)::timestamp at time zone 'UTC') as t1,
      to_char(p_from, 'YYYY-MM-DD') as s0,
      to_char(p_to, 'YYYY-MM-DD') as s1,
      (now() at time zone 'UTC')::date as today
  ),
  runs as (
    select s.user_id, r
    from public.app_state s
    cross join b
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(s.data->'rc_runs') = 'array' then s.data->'rc_runs' else '[]'::jsonb end
    ) r
    where r->>'date' >= b.s0 and r->>'date' <= b.s1
  ),
  new_users as (
    select (u.created_at at time zone 'UTC')::date as day,
      coalesce(u.raw_app_meta_data->>'provider', 'unknown') as provider,
      coalesce(s.data->'rc_settings'->>'onboarded' = 'true', false) as onboarded,
      coalesce(jsonb_typeof(s.data->'rc_plan') = 'object', false) as planned,
      case when jsonb_typeof(s.data->'rc_runs') = 'array' then exists (
        select 1 from jsonb_array_elements(s.data->'rc_runs') r
        where r->>'date' >= to_char((u.created_at at time zone 'UTC')::date - 1, 'YYYY-MM-DD')
          and r->>'date' <= to_char(b.today + 1, 'YYYY-MM-DD')
      ) else false end as ran
    from auth.users u
    cross join b
    left join public.app_state s on s.user_id = u.id
    where u.created_at >= b.t0 and u.created_at < b.t1
  ),
  rounds as (
    select ar.model, count(*) as rounds, sum(ar.input_tokens) as input, sum(ar.output_tokens) as output
    from public.agent_rounds ar, b
    where ar.created_at >= b.t0 and ar.created_at < b.t1
    group by ar.model
  ),
  trajectories as (
    select t.user_id, t.status from public.agent_trajectories t, b
    where t.created_at >= b.t0 and t.created_at < b.t1
  ),
  scans as (
    select q.platform, q.src from public.qr_scans q, b
    where q.created_at >= b.t0 and q.created_at < b.t1
  ),
  broadcasts as (
    select lb.user_id, lb.shared_public, lb.cheers,
      (select count(*) from public.live_broadcast_viewers v where v.broadcast_id = lb.id) as viewers
    from public.live_broadcasts lb, b
    where lb.started_at >= b.t0 and lb.started_at < b.t1
  ),
  cards as (
    select c.event, c.entry, c.n,
      coalesce(c.chosen, c.preselected) in ('route', 'number', 'week') as run_card
    from public.share_card_counts c, b
    where c.day >= b.d0 and c.day <= b.d1
  ),
  joins as (
    select m.joined_at = g.created_at as starter,
      m.joined_at < u.created_at + interval '2 days' as new_runner
    from public.race_group_members m
    join public.race_groups g on g.id = m.group_id
    left join auth.users u on u.id = m.user_id
    cross join b
    where m.joined_at >= b.t0 and m.joined_at < b.t1
  ),
  days as (
    select g::date as day from b, generate_series(b.d0::timestamp, b.d1::timestamp, interval '1 day') g
  )
  select jsonb_build_object(
    'from', b.d0,
    'to', b.d1,
    'signups', (
      select jsonb_build_object(
        'n', count(*),
        'by_provider', coalesce((
          select jsonb_object_agg(provider, n) from (select provider, count(*) n from new_users group by 1) x
        ), '{}'::jsonb),
        'onboarded', count(*) filter (where onboarded),
        'planned', count(*) filter (where planned),
        'ran', count(*) filter (where ran)
      ) from new_users
    ),
    'active', case when b.d1 >= b.today
      then (select count(*) from public.app_state s where s.updated_at >= b.t0) end,
    'runs', jsonb_build_object(
      'n', (select count(*) from runs),
      'runners', (select count(distinct user_id) from runs),
      'gps', (select count(*) from runs where r->>'source' = 'gps'),
      'cross_training', (select count(*) from runs where r->>'type' = 'OTHER'),
      'km', (
        select coalesce(round(sum((r->>'km')::numeric), 1), 0) from runs
        where jsonb_typeof(r->'km') = 'number' and r->>'type' is distinct from 'OTHER'
      )
    ),
    'coach', jsonb_build_object(
      'conversations', (select count(*) from trajectories),
      'users', (select count(distinct user_id) from trajectories),
      'accepted', (select count(*) from trajectories where status = 'accepted'),
      'tokens', coalesce((
        select jsonb_object_agg(model, jsonb_build_object('rounds', rounds, 'input', input, 'output', output))
        from rounds
      ), '{}'::jsonb)
    ),
    'feedback', jsonb_build_object(
      'beta', (select count(*) from public.beta_feedback f where f.created_at >= b.t0 and f.created_at < b.t1),
      'coach_flags', (select count(*) from public.coach_feedback f where f.created_at >= b.t0 and f.created_at < b.t1)
    ),
    'qr', jsonb_build_object(
      'n', (select count(*) from scans),
      'by_platform', coalesce((
        select jsonb_object_agg(platform, n) from (select platform, count(*) n from scans group by 1) x
      ), '{}'::jsonb),
      'by_src', coalesce((
        select jsonb_object_agg(src, n)
        from (select src, count(*) n from scans group by 1 order by n desc, src limit 20) x
      ), '{}'::jsonb)
    ),
    'live', jsonb_build_object(
      'runs', (select count(*) from broadcasts),
      'runners', (select count(distinct user_id) from broadcasts),
      'public', (select count(*) from broadcasts where shared_public),
      'watched', (select count(*) from broadcasts where viewers > 0),
      'page_loads', (select coalesce(sum(viewers), 0) from broadcasts),
      'cheered', (select count(*) from broadcasts where cheers > 0),
      'cheers', (select coalesce(sum(cheers), 0) from broadcasts)
    ),
    'share_card', jsonb_build_object(
      'opened', (select coalesce(sum(n), 0) from cards where run_card and event = 'opened'),
      'shared', (select coalesce(sum(n), 0) from cards where run_card and event = 'shared'),
      'saved', (select coalesce(sum(n), 0) from cards where run_card and event = 'saved'),
      'moments_opened', (select coalesce(sum(n), 0) from cards where not run_card and event = 'opened'),
      'moments_shared', (select coalesce(sum(n), 0) from cards where not run_card and event in ('shared', 'saved'))
    ),
    'share_page', jsonb_build_object(
      'created', (select count(*) from public.share_cards c where c.created_at >= b.t0 and c.created_at < b.t1)
    ),
    'race_groups', jsonb_build_object(
      'created', (select count(*) from joins where starter),
      'joins', (select count(*) from joins where not starter),
      'new_runner_joins', (select count(*) from joins where not starter and new_runner)
    ),
    -- Kept per calendar month, so a window counts every month it touches.
    'signup_source', coalesce((
      select jsonb_object_agg(source, n) from (
        select s.source, sum(s.n) n from public.signup_source_counts s
        where s.month >= date_trunc('month', b.d0)::date and s.month <= b.d1 group by 1
      ) x
    ), '{}'::jsonb),
    'signup_link', coalesce((
      select jsonb_object_agg(link, n) from (
        select s.link, sum(s.n) n from public.signup_link_counts s
        where s.month >= date_trunc('month', b.d0)::date and s.month <= b.d1 group by 1
      ) x
    ), '{}'::jsonb),
    'series', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'd', d.day,
        'signups', coalesce(su.n, 0), 'runs', coalesce(ru.n, 0)
      ) order by d.day), '[]'::jsonb)
      from days d
      left join (select nu.day, count(*) n from new_users nu group by 1) su on su.day = d.day
      left join (select r->>'date' as day, count(*) n from runs group by 1) ru on ru.day = to_char(d.day, 'YYYY-MM-DD')
    )
  )
  from b;
$$;

revoke execute on function public.admin_metrics_range(date, date) from public, anon, authenticated;
grant execute on function public.admin_metrics_range(date, date) to service_role;

-- ── Race queue ────────────────────────────────────────────────────────────────
-- How many runners point at each edition: a saved race, the training target, a plan's race session,
-- the race field or a race group (the last two cascade on delete). Counts, never a row.
create function public.admin_edition_refs(p_ids text[])
returns table (edition_id text, refs integer)
language sql
stable
security definer
set search_path = ''
as $$
  with hits as (
    select s.user_id, x #>> '{}' as id from public.app_state s
      cross join lateral jsonb_path_query(s.data, '$.rc_races.participations[*].editionId') x
    union
    select s.user_id, x #>> '{}' from public.app_state s
      cross join lateral jsonb_path_query(s.data, '$.rc_plan.weeks[*].sessions[*].editionId') x
    union
    select s.user_id, s.data->'rc_settings'->>'targetEditionId' from public.app_state s
    union
    select m.user_id, m.edition_id from public.race_field_members m
    union
    select g.user_id, g.edition_id from public.race_group_members g
  )
  select i.id, count(h.user_id)::integer
  from unnest(p_ids) as i(id) left join hits h on h.id = i.id
  group by i.id;
$$;

revoke execute on function public.admin_edition_refs(text[]) from public, anon, authenticated;
grant execute on function public.admin_edition_refs(text[]) to service_role;

-- The crawler's open items and the runners' unverified rows. No account id leaves: `contributed` is a flag.
create function public.admin_race_queue()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with
  race_json as (
    select r.slug, jsonb_build_object(
      'slug', r.slug, 'name', r.name, 'city', r.city, 'country', r.country, 'lat', r.lat, 'lng', r.lng,
      'distances', r.distances, 'url', r.url, 'terrain', r.terrain, 'verified', r.verified,
      'contributed', r.created_by is not null
    ) as j
    from public.races r
  ),
  items as materialized (
    select i.* from public.race_crawl_items i
    where i.status in ('inserted', 'review') and i.date >= current_date
    order by i.status, i.candidate->>'country', i.date
    limit 300
  ),
  -- Only what the queue shows is counted: unverified editions and the items' own.
  refs as materialized (
    select * from public.admin_edition_refs(array(
      select e.id from public.race_editions e where not e.verified
      union select i.edition_id from items i where i.edition_id is not null))
  ),
  edition_json as materialized (
    select e.id, e.race_slug, e.verified, jsonb_build_object(
      'id', e.id, 'date', e.date, 'distance_km', e.distance_km, 'elevation', e.elevation,
      'verified', e.verified, 'contributed', e.created_by is not null, 'refs', f.refs
    ) as j
    from refs f join public.race_editions e on e.id = f.edition_id
  ),
  -- Unverified rows the crawler did not add: a runner's contribution.
  open_editions as (
    select e.id, e.race_slug from public.race_editions e
    where not e.verified and not exists (
      select 1 from public.race_crawl_items i where i.edition_id = e.id and i.status = 'inserted')
  ),
  open_races as (
    select r.slug from public.races r
    where not r.verified and not exists (
      select 1 from public.race_crawl_items i
      where i.race_slug = r.slug and i.status = 'inserted' and i.verdict = 'newRace')
    union
    select race_slug from open_editions
  )
  select jsonb_build_object(
    'crawl', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'source', i.source, 'source_key', i.source_key, 'date', i.date,
        'verdict', i.verdict, 'status', i.status, 'note', i.note, 'url', i.url,
        'candidate', jsonb_build_object(
          'name', i.candidate->>'name', 'city', i.candidate->>'city', 'country', i.candidate->>'country',
          'distances', i.candidate->'distances', 'organiserUrl', i.candidate->>'organiserUrl'),
        'race', (select rj.j from race_json rj where rj.slug = i.race_slug),
        'edition', (select ej.j from edition_json ej where ej.id = i.edition_id)
      ) order by i.status, i.candidate->>'country', i.date), '[]'::jsonb)
      from items i
    ),
    'contributions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'race', rj.j,
        'editions', (
          select coalesce(jsonb_agg(ej.j order by ej.j->>'date'), '[]'::jsonb)
          from edition_json ej where ej.race_slug = o.slug and not ej.verified)
      ) order by rj.j->>'name'), '[]'::jsonb)
      from open_races o join race_json rj on rj.slug = o.slug
    ),
    'waiting', (select count(*) from public.race_crawl_items i where i.status = 'waiting')
  );
$$;

revoke execute on function public.admin_race_queue() from public, anon, authenticated;
grant execute on function public.admin_race_queue() to service_role;

-- Verify a race and/or an edition, applying the fields the maintainer corrected first, and close the
-- crawl item if there is one. With neither a slug nor an edition it only closes the item (handled by hand).
-- p_seen is what the panel displayed: an unverified row is its owner's to edit, so a changed one is refused.
create function public.admin_race_verify(
  p_slug text, p_edition_id text, p_race jsonb, p_edition jsonb, p_item jsonb, p_note text, p_seen jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_race public.races%rowtype;
  v_edition public.race_editions%rowtype;
  v_items integer := 0;
begin
  if p_slug is not null then
    select * into v_race from public.races r where r.slug = p_slug for update;
    if not found then raise exception 'race % not found', p_slug using errcode = 'P0002'; end if;
    if p_seen ? 'race' and p_seen->'race' is distinct from jsonb_build_object(
      'name', v_race.name, 'city', v_race.city, 'country', v_race.country, 'url', v_race.url, 'terrain', v_race.terrain,
      'lat', v_race.lat, 'lng', v_race.lng, 'distances', v_race.distances
    ) then
      raise exception 'the race changed since you loaded it: reload and check it again' using errcode = 'P0001';
    end if;
    update public.races r set
      name    = case when p_race ? 'name' then p_race->>'name' else r.name end,
      city    = case when p_race ? 'city' then nullif(p_race->>'city', '') else r.city end,
      country = case when p_race ? 'country' then p_race->>'country' else r.country end,
      lat     = case when p_race ? 'lat' then (p_race->>'lat')::double precision else r.lat end,
      lng     = case when p_race ? 'lng' then (p_race->>'lng')::double precision else r.lng end,
      url     = case when p_race ? 'url' then nullif(p_race->>'url', '') else r.url end,
      terrain = case when p_race ? 'terrain' then nullif(p_race->>'terrain', '') else r.terrain end,
      verified = true
    where r.slug = p_slug
    returning * into v_race;
    if not found then raise exception 'race % not found', p_slug using errcode = 'P0002'; end if;
  end if;

  if p_edition_id is not null then
    select * into v_edition from public.race_editions e where e.id = p_edition_id for update;
    if not found then raise exception 'edition % not found', p_edition_id using errcode = 'P0002'; end if;
    if p_seen ? 'edition' and p_seen->'edition' is distinct from jsonb_build_object(
      'date', v_edition.date, 'distance_km', v_edition.distance_km, 'elevation', v_edition.elevation
    ) then
      raise exception 'the edition changed since you loaded it: reload and check it again' using errcode = 'P0001';
    end if;
    update public.race_editions e set
      date        = case when p_edition ? 'date' then (p_edition->>'date')::date else e.date end,
      distance_km = case when p_edition ? 'distance_km' then (p_edition->>'distance_km')::double precision else e.distance_km end,
      elevation   = case when p_edition ? 'elevation' then (p_edition->>'elevation')::integer else e.elevation end,
      verified = true
    where e.id = p_edition_id and (p_slug is null or e.race_slug = p_slug)
    returning * into v_edition;
    if not found then raise exception 'edition % not found', p_edition_id using errcode = 'P0002'; end if;
    -- A runner adding an edition cannot extend the race's distances: the verified one joins the list.
    update public.races r set distances = r.distances || to_jsonb(v_edition.distance_km)
    where r.slug = v_edition.race_slug and not exists (
      select 1 from jsonb_array_elements(r.distances) d
      where jsonb_typeof(d) = 'number' and (d #>> '{}')::double precision = v_edition.distance_km);
  end if;

  if p_item is not null then
    update public.race_crawl_items i set status = 'verified', note = coalesce(nullif(p_note, ''), i.note)
    where i.source = p_item->>'source' and i.source_key = p_item->>'source_key' and i.date = (p_item->>'date')::date
      and i.status in ('inserted', 'review');
    get diagnostics v_items = row_count;
    if v_items = 0 then raise exception 'crawl item not found or already closed' using errcode = 'P0002'; end if;
  end if;

  if p_slug is null and p_edition_id is null and p_item is null then
    raise exception 'nothing to verify' using errcode = '22023';
  end if;

  return jsonb_build_object('race', v_race.slug, 'edition', v_edition.id, 'items', v_items);
end;
$$;

revoke execute on function public.admin_race_verify(text, text, jsonb, jsonb, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_race_verify(text, text, jsonb, jsonb, jsonb, text, jsonb) to service_role;

-- Reject and close the crawl item so it is never proposed again. With an edition: that unverified
-- edition, and its unverified race only if no edition is left. With a slug alone: the whole unverified
-- race. Anything a runner points at is refused (fix it in place instead: docs/races.md).
create function public.admin_race_reject(p_slug text, p_edition_id text, p_item jsonb, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refs integer;
  v_editions integer := 0;
  v_races integer := 0;
  v_items integer := 0;
begin
  -- A review item added nothing: refusing it only closes it, whatever race it was matched to.
  if p_item is not null and (p_slug is not null or p_edition_id is not null) and exists (
    select 1 from public.race_crawl_items i
    where i.source = p_item->>'source' and i.source_key = p_item->>'source_key' and i.date = (p_item->>'date')::date
      and i.status = 'review'
  ) then
    raise exception 'a review item is closed on its own: it added nothing to remove' using errcode = '22023';
  end if;

  if p_edition_id is not null then
    -- Race before edition, the order verify and a contributor's own delete take.
    perform 1 from public.races r
    where r.slug = (select e.race_slug from public.race_editions e where e.id = p_edition_id) for update;
    perform 1 from public.race_editions e where e.id = p_edition_id for update;
    select coalesce(sum(f.refs), 0) into v_refs from public.admin_edition_refs(array[p_edition_id]) f;
    if v_refs > 0 then
      raise exception 'edition is used by % runner(s): fix it in place', v_refs using errcode = '23503';
    end if;
    delete from public.race_editions e
    where e.id = p_edition_id and not e.verified and (p_slug is null or e.race_slug = p_slug);
    get diagnostics v_editions = row_count;
    if v_editions = 0 then raise exception 'edition not found or already verified' using errcode = 'P0002'; end if;
    delete from public.races r
    where r.slug = p_slug and not r.verified
      and not exists (select 1 from public.race_editions e where e.race_slug = r.slug);
    get diagnostics v_races = row_count;
  elsif p_slug is not null then
    perform 1 from public.races r where r.slug = p_slug for update;
    perform 1 from public.race_editions e where e.race_slug = p_slug for update;
    if exists (select 1 from public.race_editions e where e.race_slug = p_slug and e.verified) then
      raise exception 'this race has a verified edition: reject its editions one by one' using errcode = '23503';
    end if;
    select coalesce(sum(f.refs), 0) into v_refs from public.admin_edition_refs(array(
      select e.id from public.race_editions e where e.race_slug = p_slug)) f;
    if v_refs > 0 then
      raise exception 'an edition of this race is used by a runner: fix it in place' using errcode = '23503';
    end if;
    delete from public.races r where r.slug = p_slug and not r.verified;
    get diagnostics v_races = row_count;
  end if;

  if p_item is not null then
    update public.race_crawl_items i set status = 'rejected', note = coalesce(nullif(p_note, ''), i.note)
    where i.source = p_item->>'source' and i.source_key = p_item->>'source_key' and i.date = (p_item->>'date')::date
      and i.status in ('inserted', 'review');
    get diagnostics v_items = row_count;
    if v_items = 0 then raise exception 'crawl item not found or already closed' using errcode = 'P0002'; end if;
  end if;

  if v_editions + v_races + v_items = 0 then
    raise exception 'nothing was rejected' using errcode = 'P0002';
  end if;

  return jsonb_build_object('editions', v_editions, 'races', v_races, 'items', v_items);
end;
$$;

revoke execute on function public.admin_race_reject(text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_race_reject(text, text, jsonb, text) to service_role;

-- ── Reports ───────────────────────────────────────────────────────────────────
-- Open reports, without the reporter. A shared card's report carries its token in `note` (docs/monitoring.md).
create function public.admin_reports()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', rr.id, 'created_at', rr.created_at, 'reason', rr.reason,
    'note', case when rr.reason = 'share_page' then null else rr.note end,
    'race_slug', rr.race_slug, 'edition_id', rr.edition_id,
    'race_name', (select r.name from public.races r where r.slug = rr.race_slug),
    'card', case when rr.reason = 'share_page' then (
      select jsonb_build_object('token', c.token, 'style', c.style, 'live', c.revoked_at is null,
        'has_image', coalesce(c.revoked_at is null and c.image_expires_at > now(), false))
      from public.share_cards c where c.token = rr.note) end
  ) order by rr.created_at desc), '[]'::jsonb)
  from (
    select * from public.race_reports x
    where not exists (select 1 from public.admin_report_handled h where h.report_id = x.id)
    order by (x.reason = 'share_page') desc, x.created_at desc limit 200
  ) rr;
$$;

revoke execute on function public.admin_reports() from public, anon, authenticated;
grant execute on function public.admin_reports() to service_role;

-- Close a report. With p_takedown, a shared card's report also revokes the card (its trigger erases
-- the card and image) and closes every other open report of the same card.
create function public.admin_report_resolve(p_id uuid, p_takedown boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_report public.race_reports%rowtype;
  v_cards integer := 0;
  v_closed integer := 0;
begin
  select * into v_report from public.race_reports rr where rr.id = p_id;
  if not found then raise exception 'report not found' using errcode = 'P0002'; end if;

  if p_takedown then
    if v_report.reason <> 'share_page' then
      raise exception 'only a shared card can be taken down' using errcode = '22023';
    end if;
    update public.share_cards c set revoked_at = now() where c.token = v_report.note and c.revoked_at is null;
    get diagnostics v_cards = row_count;
  end if;

  insert into public.admin_report_handled (report_id, outcome)
  select rr.id, case when p_takedown then 'taken_down' else 'dismissed' end
  from public.race_reports rr
  where rr.id = p_id or (p_takedown and rr.reason = 'share_page' and rr.note = v_report.note)
  on conflict (report_id) do nothing;
  get diagnostics v_closed = row_count;

  return jsonb_build_object('cards', v_cards, 'closed', v_closed);
end;
$$;

revoke execute on function public.admin_report_resolve(uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_report_resolve(uuid, boolean) to service_role;
