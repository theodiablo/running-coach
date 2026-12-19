-- Live runs over Realtime Broadcast, stage 1 of 2 (docs/live-sharing.md, "Transport").
--
-- Every write to a live_runs row sends a content-free ping to the owner's private topic
-- `live_runs:<user_id>`; the watcher refetches through live_runs' own RLS. Broadcast from the
-- database streams realtime.messages over one replication connection, unlike postgres_changes,
-- whose WAL poller is most of this database's time. live_runs stays in supabase_realtime until
-- stage 2, so clients still subscribed with postgres_changes keep working.

-- Definer: the writer is the runner (authenticated), and realtime.messages has no insert policy.
-- A Realtime failure must never fail the run's write, so every error is swallowed.
create or replace function public.live_runs_broadcast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    '{}'::jsonb,
    'changed',
    'live_runs:' || coalesce(new.user_id, old.user_id)::text,
    true
  );
  return null;
exception when others then
  raise warning 'live_runs_broadcast: %', sqlerrm;
  return null;
end;
$$;

revoke execute on function public.live_runs_broadcast() from public, anon, authenticated;

drop trigger if exists live_runs_broadcast on public.live_runs;
create trigger live_runs_broadcast
  after insert or update or delete on public.live_runs
  for each row execute function public.live_runs_broadcast();

-- Join (and receive) only your own topic. No insert policy: clients cannot send on it.
drop policy if exists "live_runs owner receives own topic" on realtime.messages;
create policy "live_runs owner receives own topic"
  on realtime.messages for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) = 'live_runs:' || (select auth.uid())::text
  );
