-- Daily Supabase log scan (scripts/log-scan.sh): function lifecycle, Postgres, realtime and
-- signup bursts. Its own query so each stays light enough for the logs API (docs/monitoring.md).
-- Same rules: anomalies only, counts and codes only, no IPs or names.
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

  union all
  -- Signup / reset bursts: throwaway accounts multiply coach budgets and catalogue
  -- caps; a reset burst can be someone mail-bombing an address.
  -- An email signup is user_confirmation_requested until its link is opened, so bots that
  -- never confirm show only there.
  select 'auth-burst' as src, JSONExtractString(event_message, 'auth_audit_event', 'action') as code,
         'per day' as what, count() as n
  from logs
  where source = 'auth_audit_logs'
    and JSONExtractString(event_message, 'auth_audit_event', 'action') in ('user_signedup', 'user_confirmation_requested', 'user_repeated_signup', 'user_recovery_requested')
  group by code having n >= 20

)
