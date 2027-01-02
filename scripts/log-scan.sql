-- Daily Supabase log scan (scripts/log-scan.sh): gateway and edge functions; the rest is in
-- log-scan-health.sql and log-scan-abuse.sql. Returns ONLY anomalies: a quiet day is zero rows.
-- Thresholds live here; see docs/monitoring.md before tuning.
-- Columns are counts and codes only: the job summary is public. Never output an
-- IP, a user id, a name or a log message. A path is attacker-chosen text, so it
-- only ever surfaces as a label from the fixed lists below ('other' otherwise);
-- add a table or function there when it ships. log-scan.sh filters cells again.
select src, code, what, n from (

  -- Failures -----------------------------------------------------------------

  -- Gateway: auth 5xx (users locked out), other 5xx, admin API writes (no edge
  -- function calls it: outside dashboard use, the service-role key is in use),
  -- 429s, and 403/404/405 probing. 401 is the known signed-out-client noise, as is a 403
  -- from /auth/v1/user (a signed token whose session was revoked: can't be forged).
  select src, code, what, count() as n
  from (
    select log_attributes['request.path'] as p, log_attributes['request.method'] as m,
           toInt32OrZero(log_attributes['response.status_code']) as st, splitByChar('/', p) as s,
           multiIf(startsWith(p, '/auth/v1/admin/') and m not in ('GET', 'HEAD', 'OPTIONS'), 'auth-admin',
                   st >= 500 and startsWith(p, '/auth/v1/'), 'auth', st >= 500, 'api',
                   st = 429, 'rate-limited', st in (404, 405) or (st = 403 and p != '/auth/v1/user'), 'probing', '') as src,
           multiIf(src = 'auth-admin', m, src = 'probing', '403/404/405', toString(st)) as code,
           if(s[3] = 'v1' and has(['auth', 'rest', 'functions', 'realtime', 'storage', 'graphql'], s[2]),
              concat('/', s[2], '/v1/', if(has([
                'token', 'signup', 'recover', 'verify', 'user', 'logout', 'otp', 'magiclink', 'authorize',
                'callback', 'admin', 'settings', 'health', 'factors', 'resend', 'reauthenticate', 'invite',
                'rpc', 'admin_audit', 'admin_report_handled', 'admin_unlocks', 'agent_rounds', 'agent_trajectories', 'agent_usage', 'app_config', 'app_state',
                'apple_auth_grants', 'beta_feedback', 'coach_feedback', 'contribution_notifications', 'email_preferences', 'entitlement_events',
                'integration_connections', 'integration_staged_workouts', 'integration_sync_usage',
                'live_broadcast_viewers', 'live_broadcasts', 'live_runs', 'live_share_tokens', 'polar_tokens',
                'profiles', 'qr_scans', 'race_crawl_items', 'race_editions', 'race_field_members', 'race_group_members', 'race_group_opens', 'race_groups', 'race_reports', 'races', 'route_suggest_usage',
                'run_debriefs', 'run_routes', 'saved_routes', 'share_card_counts', 'share_card_images', 'share_card_opens', 'share_cards', 'shell_diagnostics', 'signup_link_counts', 'signup_source_counts', 'widget_tap_counts', 'websocket', 'object', 'bucket',
                'admin', 'admin-metrics', 'apple-auth', 'c', 'coach-agent', 'crash-alert', 'coros-import', 'email-unsubscribe', 'garmin-import', 'garmin-webhook', 'get', 'group-invite', 'live-cheer', 'live-publish',
                'live-watch', 'notify-contribution', 'polar-import', 'premium-sync', 'revenuecat-webhook', 'route-suggest', 'share-card-publish', 'suunto-import',
                'suunto-webhook'], s[4]),
                s[4], 'other')), 'other') as what
    from logs
    where source = 'edge_logs'
  )
  where src != ''
  group by src, code, what
  having n >= multiIf(src in ('auth', 'auth-admin'), 1, src = 'api', 3, src = 'rate-limited', 10, 50)

  union all
  -- GoTrue's own error lines (its access log carries no route).
  select 'auth' as src, log_attributes['level'] as code, 'gotrue error log' as what, count() as n
  from logs
  where source = 'auth_logs' and log_attributes['level'] in ('error', 'fatal', 'panic')
  group by code having n >= 1

  union all
  -- Edge functions: any 5xx, or calls of 30 s or more (drifting toward the wall-clock limit).
  select src, code, what, count() as n
  from (
    select toInt32OrZero(log_attributes['response.status_code']) as st,
           splitByChar('/', log_attributes['request.pathname'])[4] as f,
           if(st >= 500, 'function', 'function-slow') as src, if(st >= 500, toString(st), '>=30s') as code,
           if(has(['admin', 'admin-metrics', 'apple-auth', 'c', 'coach-agent', 'crash-alert', 'coros-import', 'email-unsubscribe', 'garmin-import', 'garmin-webhook', 'get', 'group-invite', 'live-cheer', 'live-publish',
                   'live-watch', 'notify-contribution', 'polar-import', 'premium-sync', 'revenuecat-webhook', 'route-suggest', 'share-card-publish', 'suunto-import',
                   'suunto-webhook'], f), f, 'other') as what
    from logs
    where source = 'function_edge_logs'
      and (st >= 500 or toFloat64OrZero(log_attributes['execution_time_ms']) >= 30000)
  )
  group by src, code, what having n >= if(src = 'function', 1, 3)

)
