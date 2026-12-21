-- Ceilings on the JSONB a signed-in client can write, far above real rows
-- (largest seen: 52 KB, 28 KB, 532 KB, 4 KB, 7 KB). docs/capacity.md.
alter table public.app_state
  add constraint app_state_data_size check (octet_length(data::text) <= 8388608);

alter table public.run_routes
  add constraint run_routes_points_size check (octet_length(points::text) <= 4194304),
  add constraint run_routes_stats_size check (octet_length(stats::text) <= 16777216);

alter table public.saved_routes
  add constraint saved_routes_points_size check (octet_length(points::text) <= 2097152);

alter table public.live_runs
  add constraint live_runs_points_size check (octet_length(points::text) <= 8388608),
  add constraint live_runs_stats_size check (octet_length(stats::text) <= 1048576);

alter table public.shell_diagnostics
  add constraint shell_diagnostics_events_size check (octet_length(events::text) <= 1048576),
  add constraint shell_diagnostics_track_size check (octet_length(track::text) <= 4194304);
