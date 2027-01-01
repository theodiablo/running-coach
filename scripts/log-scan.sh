#!/usr/bin/env bash
# Daily Supabase log and security-advisor scan: silent on a quiet day, exit 1 on an
# anomaly so GitHub notifies. Detail and tuning: docs/monitoring.md.
#
# Needs SUPABASE_LOGS_TOKEN (scoped: Logs Read + Advisors Read on this project
# only) and SUPABASE_PROJECT_REF. Output is counts and codes only: CI summaries
# on this repo are public.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
api="https://api.supabase.com/v1/projects/${SUPABASE_PROJECT_REF:?}"
summary="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

# WARN/ERROR findings already reviewed, as lint:schema.object(args), so a new overload
# or schema still alerts. INFO lints are not checked. A grouped shape (findings[]) is read too.
ACCEPTED_LINTS='authenticated_security_definer_function_executable:public.delete_my_account()
authenticated_security_definer_function_executable:public.race_field(p_edition_id text)
authenticated_security_definer_function_executable:public.race_group(p_edition_id text)
authenticated_security_definer_function_executable:public.race_group_join(p_token text, p_goal_sec integer, p_switch boolean)
authenticated_security_definer_function_executable:public.race_group_link(p_edition_id text, p_goal_sec integer, p_reset boolean)
authenticated_security_definer_function_executable:public.share_card_count(p_event text, p_entry text, p_preselected text, p_chosen text, p_platform text, p_first_share boolean)
authenticated_security_definer_function_executable:public.signup_link_count(p_link text)
authenticated_security_definer_function_executable:public.signup_source_count(p_source text)
authenticated_security_definer_function_executable:public.widget_tap_count(p_platform text, p_state text, p_line text)
auth_leaked_password_protection:Auth'

get() {
  curl -fsS --get --max-time 60 -H "Authorization: Bearer ${SUPABASE_LOGS_TOKEN:?}" "$@"
}

end="$(date -u +%Y-%m-%dT%H:%M:00Z)"
start="$(date -u -d "$end - 24 hours" +%Y-%m-%dT%H:%M:00Z)"
# Each query travels in the URL of a GET, so comments and whitespace go. Several queries, so
# one the logs API refuses can't blind the others (docs/monitoring.md).
failed=()
anomalies="[]"
for q in log-scan log-scan-health log-scan-abuse log-scan-errors; do
  sql="$(grep -v '^[[:space:]]*--' "$here/$q.sql" | tr -s ' \n' ' ')"
  # The logs backend drops a heavy query now and then and asks for a retry: one more try.
  err=""
  for attempt in 1 2; do
    if logs="$(get "$api/analytics/endpoints/logs" \
      --data-urlencode "sql=$sql" \
      --data-urlencode "iso_timestamp_start=$start" \
      --data-urlencode "iso_timestamp_end=$end")"; then
      err="$(jq -c '.error // empty' <<<"$logs")"
      [ -z "$err" ] && break
      err="log query error: $err"
    else
      # 401/403 above: the token (docs/monitoring.md, Setup 1). 5xx: the query or Supabase.
      err="log query failed (HTTP status above)"
    fi
    [ "$attempt" = 1 ] && sleep 10
  done
  if [ -n "$err" ]; then
    echo "::error::$q.sql: $err"
    failed+=("$q")
    continue
  fi
  anomalies="$(jq -c --argjson acc "$anomalies" '$acc + (.result // [])' <<<"$logs")"
done
# Every cell reaches public Markdown: keep a safe charset only, and cap its length.
anomalies="$(jq -c '
  map(with_entries(.value |= (tostring | gsub("[^A-Za-z0-9 _./:+=>-]"; "?") | .[0:80])))
  | sort_by(-(.n | tonumber))' <<<"$anomalies")"
n_anomalies="$(jq 'length' <<<"$anomalies")"

# Experimental endpoint: a failure here warns rather than alerts.
new_lints="[]"
if advisors="$(get "$api/advisors/security")"; then
  new_lints="$(jq -c --arg accepted "$ACCEPTED_LINTS" '
    ($accepted | split("\n")) as $ok
    | [.lints[]? | select(.level != "INFO") as $l
       | ($l.findings // [$l])[]
       | .metadata as $m
       | "\($l.name):\(if $m.schema then "\($m.schema)." else "" end)\($m.name // $m.entity // "")\(if $m.arguments != null then "(\($m.arguments))" else "" end)"
       | select(. as $k | $ok | index($k) | not)
       | "\($l.level) \(.)"]' <<<"$advisors")"
else
  echo "::warning::Security advisors unavailable; logs were still scanned."
fi
n_lints="$(jq 'length' <<<"$new_lints")"

{
  echo "## Supabase log scan"
  echo
  echo "Window: \`$start\` to \`$end\`"
  echo
  if [ "${#failed[@]}" != "0" ]; then
    echo "Query failed: ${failed[*]} (see the job log)."
    echo
  fi
  if [ "$n_anomalies" = "0" ] && [ "$n_lints" = "0" ] && [ "${#failed[@]}" = "0" ]; then
    echo "Nothing above threshold."
  fi
  if [ "$n_anomalies" != "0" ]; then
    echo "| Source | Code | What | Count |"
    echo "| --- | --- | --- | --- |"
    jq -r '.[] | "| \(.src) | \(.code) | `\(.what)` | \(.n) |"' <<<"$anomalies"
    echo
  fi
  if [ "$n_lints" != "0" ]; then
    echo "New security advisor findings:"
    echo
    jq -r '.[] | "- `\(.)`"' <<<"$new_lints"
  fi
} >> "$summary"

if [ "${#failed[@]}" != "0" ]; then
  exit 1
fi
if [ "$n_anomalies" != "0" ] || [ "$n_lints" != "0" ]; then
  echo "::error::Supabase needs a look: $n_anomalies log anomaly row(s), $n_lints new advisor finding(s). See the job summary."
  exit 1
fi
