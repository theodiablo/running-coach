-- Cover the foreign keys the performance advisor flags as unindexed: an account
-- deletion cascades through each of them.
create index if not exists beta_feedback_user_id_idx on public.beta_feedback (user_id);
create index if not exists coach_feedback_user_id_idx on public.coach_feedback (user_id);
create index if not exists contribution_notifications_user_id_idx on public.contribution_notifications (user_id);
create index if not exists race_editions_created_by_idx on public.race_editions (created_by);
create index if not exists race_group_members_group_edition_idx on public.race_group_members (group_id, edition_id);
create index if not exists race_reports_reporter_id_idx on public.race_reports (reporter_id);
create index if not exists races_created_by_idx on public.races (created_by);
