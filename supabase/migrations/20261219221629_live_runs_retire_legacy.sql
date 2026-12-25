-- Retires what only builds below 2.0.20 used (app_config.min_supported_version is 2.0.20).
-- docs/live-sharing.md ("Transport", "The link").

-- 1. Stage 2 of the Broadcast move: nothing subscribes with postgres_changes any more, so
--    leaving the publication is what stops Realtime's WAL poller.
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_runs'
  ) then
    alter publication supabase_realtime drop table public.live_runs;
  end if;
end $$;

-- 2. The legacy share token: live-watch resolves a link through live_share_tokens alone.
drop trigger if exists live_runs_no_foreign_share_token on public.live_runs;

create or replace function public.share_token_owner_conflict(p_token text, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.live_share_tokens where token = p_token and user_id is distinct from p_user_id
  );
$$;
revoke all on function public.share_token_owner_conflict(text, uuid) from public, anon, authenticated;

create or replace function public.live_broadcasts_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.live_broadcasts (user_id, started_at, shared_public, accepts_cheers)
  values (new.user_id, new.started_at,
          coalesce(new.share_public, false),
          coalesce(new.accepts_cheers, false))
  on conflict (user_id, started_at) do update
    set shared_public = public.live_broadcasts.shared_public or excluded.shared_public,
        accepts_cheers = public.live_broadcasts.accepts_cheers or excluded.accepts_cheers;
  return new;
exception when others then
  raise warning 'live_broadcasts_record: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public.live_broadcasts_record() from public, anon, authenticated;

-- Takes its unique index and shape check with it.
alter table public.live_runs drop column if exists share_token;
