-- Shared runs start when the runner does (docs/live-sharing.md, "The clock starts when the runner does").
--
-- The phone's running totals count the standing before a race, and while its screen is off they
-- arrive here raw. So:
--   * stats.waiting = true (not set off yet): the stored zeros stay, and the answer says so, which
--     is live-publish's cue to look for the departure in the stored points;
--   * stats.lead (what the totals had counted at the departure): taken off each native batch, and
--     carried over, since this function rebuilds `stats` wholesale.
-- A row with neither (an older app) is written exactly as before.
--
-- Body otherwise identical to 20260914063945.
create or replace function public.live_publish_append(
  p_token text,
  p_points jsonb,
  p_stats jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
-- greatest() skips nulls, so a missing figure has to fall back to the stored one before it.
declare
  v_tail_ms numeric;
  v_count integer;
  v_capped boolean := false;
  v_waiting boolean := false;
  v_batch jsonb;
  v_now_ms numeric := extract(epoch from now()) * 1000;
begin
  select max((p->>2)::numeric) into v_tail_ms
  from public.live_runs r, jsonb_array_elements(r.points) p
  where r.publish_token = p_token and jsonb_typeof(p) = 'array';

  select coalesce(jsonb_agg(
    case when jsonb_typeof(e) = 'null' then e
         else jsonb_build_array(e->0, e->1,
                to_jsonb(least((e->>2)::numeric, v_now_ms)), e->3)
    end order by ord), '[]'::jsonb)
  into v_batch
  from jsonb_array_elements(p_points) with ordinality t(e, ord)
  where jsonb_typeof(e) = 'null'
     or v_tail_ms is null or (e->>2)::numeric > v_tail_ms;

  update public.live_runs
  set points = case when jsonb_array_length(points) < 20000
                    then points || v_batch else points end,
      stats = case
        when stats->>'waiting' = 'true' then stats
        else jsonb_build_object(
          'km',          greatest(coalesce((p_stats->>'km')::numeric - coalesce((stats#>>'{lead,km}')::numeric, 0),
                                  (stats->>'km')::numeric, 0), 0),
          'durationSec', greatest(coalesce((p_stats->>'durationSec')::numeric - coalesce((stats#>>'{lead,durationSec}')::numeric, 0),
                                  (stats->>'durationSec')::numeric, 0), 0),
          'elevation',   greatest(coalesce((p_stats->>'elevation')::numeric - coalesce((stats#>>'{lead,elevation}')::numeric, 0),
                                  (stats->>'elevation')::numeric, 0), 0),
          'avgPace',     coalesce(
            case when stats ? 'lead'
                 then round(nullif(greatest((p_stats->>'durationSec')::numeric - coalesce((stats#>>'{lead,durationSec}')::numeric, 0), 0), 0)
                      / nullif(greatest((p_stats->>'km')::numeric - coalesce((stats#>>'{lead,km}')::numeric, 0), 0), 0))
                 else (p_stats->>'avgPace')::numeric end,
            (stats->>'avgPace')::numeric, 0),
          'curPace',     coalesce((p_stats->>'curPace')::numeric, (stats->>'curPace')::numeric, 0))
          || case when stats ? 'lead' then jsonb_build_object('lead', stats->'lead') else '{}'::jsonb end
      end
  where publish_token = p_token
    and status in ('live', 'paused')
    and updated_at > now() - interval '6 hours'
    and started_at > now() - interval '24 hours'
  returning jsonb_array_length(points) >= 20000, coalesce(stats->>'waiting' = 'true', false)
  into v_capped, v_waiting;

  get diagnostics v_count = row_count;
  if v_count = 0 then
    return jsonb_build_object('live', false);
  end if;
  return jsonb_build_object('live', true, 'capped', v_capped, 'waiting', v_waiting);
end;
$$;
