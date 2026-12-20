-- Daily Supabase log scan, second half (scripts/log-scan.sh): function lifecycle, Postgres,
-- realtime, abuse and silence. Its own query so log-scan.sql stays small enough for the logs
-- API (docs/monitoring.md). Same rules: anomalies only, counts and codes only, no IPs or names.
select src, code, what, n from (

  -- Lifecycle events other than Boot/Shutdown/Log: a boot failure or a crash.
  select 'function-event' as src, log_attributes['event_type'] as code,
         log_attributes['function_id'] as what, count() as n
  from logs
  where source = 'function_logs' and log_attributes['event_type'] not in ('Boot', 'Shutdown', 'Log', '')
  group by code, what having n >= 1

  union all
  -- Postgres: FATAL/PANIC always; an ERROR state seen daily (signed-out clients
  -- refused by grants/RLS, realtime filter checks, unique-slug retries) only in bulk.
  select 'postgres' as src, log_attributes['parsed.error_severity'] as code,
         log_attributes['parsed.sql_state_code'] as what, count() as n
  from logs
  -- Typos in SQL hand-run through the Supabase MCP connector are not app errors.
  where source = 'postgres_logs' and log_attributes['parsed.error_severity'] in ('ERROR', 'FATAL', 'PANIC')
    and not (log_attributes['parsed.application_name'] = 'mgmt-api'
             and position(log_attributes['parsed.query'], '-- source: POST /mcp') > 0)
  group by code, what
  having n >= if(code = 'ERROR' and what in ('42501', 'P0001', '23505'), 25, 1)

  union all
  -- Realtime errors: live sharing rides on it.
  select 'realtime' as src, log_attributes['level'] as code, 'realtime error log' as what, count() as n
  from logs
  where source = 'realtime_logs' and log_attributes['level'] in ('error', 'critical')
  group by code having n >= 3

  -- Abuse and attacks ----------------------------------------------------------

  union all
  -- Failed password sign-ins / token refreshes, all sources.
  select 'auth-failed' as src, '400' as code, '/auth/v1/token' as what, count() as n
  from logs
  where source = 'edge_logs' and log_attributes['request.path'] = '/auth/v1/token'
    and log_attributes['response.status_code'] = '400'
  having n >= 20

  union all
  -- Addresses with 10+ failed sign-ins: credential stuffing. Counts IPs, never names them.
  select 'auth-failed' as src, 'per-ip' as code, 'IPs with 10+ failures' as what, count() as n
  from (
    select log_attributes['request.headers.cf_connecting_ip'] as ip, count() as c
    from logs
    where source = 'edge_logs' and log_attributes['request.path'] = '/auth/v1/token'
      and log_attributes['response.status_code'] = '400' and ip != ''
    group by ip having c >= 10
  )
  having n >= 1

  union all
  -- Signup / reset bursts: throwaway accounts multiply coach budgets and catalogue
  -- caps; a reset burst can be someone mail-bombing an address.
  select 'auth-burst' as src, JSONExtractString(event_message, 'auth_audit_event', 'action') as code,
         'per day' as what, count() as n
  from logs
  where source = 'auth_audit_logs'
    and JSONExtractString(event_message, 'auth_audit_event', 'action') in ('user_signedup', 'user_recovery_requested')
  group by code having n >= 20

  union all
  -- Coach volume: the model bill. About 75 calls on a normal day.
  select 'coach-volume' as src, 'calls' as code, '/functions/v1/coach-agent' as what, count() as n
  from logs
  where source = 'function_edge_logs' and log_attributes['request.pathname'] = '/functions/v1/coach-agent'
  having n >= 400

  union all
  -- One address driving the coach hard: scripted use. Counts IPs, never names them.
  select 'coach-volume' as src, 'per-ip' as code, 'IPs with 150+ coach calls' as what, count() as n
  from (
    select log_attributes['request.headers.cf_connecting_ip'] as ip, count() as c
    from logs
    where source = 'function_edge_logs' and log_attributes['request.pathname'] = '/functions/v1/coach-agent'
      and ip != ''
    group by ip having c >= 150
  )
  having n >= 1

  -- Silence ----------------------------------------------------------------------

  union all
  -- Too little successful traffic: the app may be down before it reaches Supabase
  -- (a broken deploy, DNS, a crash on launch), which produces no errors at all.
  select 'traffic' as src, 'low' as code, 'successful API responses' as what, count() as n
  from logs
  where source = 'edge_logs' and toInt32OrZero(log_attributes['response.status_code']) between 200 and 399
  having n < 50
)
