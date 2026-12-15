-- Function console.error lines, its own query so a failure here can't blind the main scan.
-- Client hang-ups log a few a day; anything else is a real failure, since a dead upstream
-- API still answers the app 200 and this line is its only trace. docs/monitoring.md.
select 'function-error-log' as src,
       if(positionCaseInsensitive(event_message, 'connection closed before message completed') > 0, 'hangup', 'error') as code,
       log_attributes['function_id'] as what, count() as n
from logs
where source = 'function_logs' and log_attributes['level'] = 'error'
group by code, what having n >= if(code = 'hangup', 10, 1)
