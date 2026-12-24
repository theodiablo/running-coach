-- Daily Supabase log scan (scripts/log-scan.sh): abuse and silence. Each source is read once and
-- its rules come out of that one pass, because the logs API refuses a query that scans too often
-- (docs/monitoring.md). Same rules: anomalies only, counts and codes only, no IPs or names.
select r.1 as src, r.2 as code, r.3 as what, r.4 as n
from (

  -- Failed password sign-ins / token refreshes, in total and by address (credential stuffing:
  -- counts IPs, never names them). Too little successful traffic: the app may be down before
  -- it reaches Supabase (a broken deploy, DNS, a crash on launch), which produces no errors.
  select arrayJoin([
           ('auth-failed', '400', '/auth/v1/token', sum(failed)),
           ('auth-failed', 'per-ip', 'IPs with 10+ failures', countIf(ip != '' and failed >= 10)),
           ('traffic', 'low', 'successful API responses', sum(ok))]) as r
  from (
    select log_attributes['request.headers.cf_connecting_ip'] as ip,
           countIf(log_attributes['request.path'] = '/auth/v1/token'
                   and log_attributes['response.status_code'] = '400') as failed,
           countIf(toInt32OrZero(log_attributes['response.status_code']) between 200 and 399) as ok
    from logs
    where source = 'edge_logs'
    group by ip
  )

  union all
  -- Coach volume: the model bill (about 75 calls on a normal day), and one address scripting it.
  select arrayJoin([
           ('coach-volume', 'calls', '/functions/v1/coach-agent', sum(c)),
           ('coach-volume', 'per-ip', 'IPs with 150+ coach calls', countIf(ip != '' and c >= 150))]) as r
  from (
    select log_attributes['request.headers.cf_connecting_ip'] as ip, count() as c
    from logs
    where source = 'function_edge_logs' and log_attributes['request.pathname'] = '/functions/v1/coach-agent'
    group by ip
  )

)
where multiIf(src = 'traffic', n < 50, code = '400', n >= 20, code = 'calls', n >= 400, n >= 1)
