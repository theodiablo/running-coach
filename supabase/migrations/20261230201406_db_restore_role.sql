-- Dedicated login role for the restore job (.github/workflows/db-restore.yml).
--
-- The job puts one part of one account's app_state row back from a backup, so it
-- reads and updates that table and nothing else. Not the postgres credential
-- (it owns every table and can drop them) and not db_backup (which must stay
-- unable to write).
--
-- BYPASSRLS because app_state's policies only ever match the signed-in user.
-- The UPDATE grant names the two columns the job writes.
--
-- No password is set here, on purpose (it would be committed to git). Set it out
-- of band and put the URI in the restore environment's SUPABASE_DB_RESTORE_URL:
--
--   alter role db_restore with password '<generated>';
--
-- Without a password the role cannot authenticate. See docs/backups.md.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'db_restore') then
    create role db_restore with login;
  end if;
end
$$;

alter role db_restore with login bypassrls connection limit 3;

grant usage on schema public to db_restore;
grant select on public.app_state to db_restore;
grant update (data, updated_at) on public.app_state to db_restore;
