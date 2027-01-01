# Database backups

Daily logical backup of the Supabase database to S3, plus how to restore it.

Workflow: `.github/workflows/db-backup.yml`.

## Why

The whole app state is one `jsonb` row per user in `public.app_state`, and the
client replaces that blob wholesale on every write (`src/db.ts`). There is no
history table and no per-row versioning, so a bad write is unrecoverable from
inside the database.

This is not theoretical. On 2026-07-26 a signed-in user's `app_state` read was
aborted on an offline cold start; `initStore` fell back to an empty cache while
leaving the store writable, the app rendered them as a new user, and the first
write replaced 14 runs, a 16-week plan and the coach's memory with a blank
slate. It was recoverable only because the coach agent's audit log
(`agent_rounds.input_context`) happened to hold a snapshot — luck, not design.
The write path is fixed (a failed load can no longer become a write), but the
row is still the only copy of the data. Hence this job.

## What it does

Every day at 02:20 UTC (and on `workflow_dispatch`):

1. Dumps three ways with `pg_dump` / `pg_dumpall` — roles, schema, and data —
   covering the `public` and `supabase_migrations` schemas. All application
   data lives in `public`; storage is unused. The client comes from PGDG
   pinned to `PG_MAJOR`, because Ubuntu's default `pg_dump` is a major version
   behind and refuses to dump PG17.

   **Not `supabase db dump`.** All three of the CLI's dump scripts hardcode
   `--role postgres`, so the CLI only works when the connecting role is a
   member of `postgres`. Granting that membership to `db_backup` would let it
   `SET ROLE postgres` and drop any table, which is precisely what the
   dedicated role exists to prevent. Calling `pg_dump` directly runs it with
   `db_backup`'s own privileges instead. This is not a preference; the CLI and
   a least-privilege role are mutually exclusive.
2. Refuses to upload a dump that is empty, has no `CREATE TABLE`, or carries
   fewer than `MIN_APP_STATE_ROWS` rows in its `COPY public.app_state` block. A
   backup that silently contains nothing reads as success forever, which is
   worse than a loud failure. The rows are counted, not just the COPY header:
   see [Why the row count matters](#why-the-row-count-matters).
3. Uploads one tarball to
   `s3://$BACKUP_S3_BUCKET/supabase/run-app-<UTC stamp>.tar.gz` with SSE, then
   re-reads its size to confirm the object is not truncated.
4. Deletes backups older than 30 days (`RETENTION_DAYS`), **always keeping the
   7 most recent** (`MIN_KEEP`) whatever their age, and only ever touching keys
   matching its own `run-app-<stamp>.tar.gz` pattern under its own prefix.

All three knobs (`RETENTION_DAYS`, `MIN_KEEP`, `MIN_APP_STATE_ROWS`) are `env:`
at the top of the workflow.

## Setup

The job skips itself with a warning until these exist.

| Secret | What |
| --- | --- |
| `SUPABASE_DB_URL` | Session pooler URI for the `db_backup` role — see below |
| `BACKUP_S3_BUCKET` | `run-app-db-backups` |
| `AWS_BACKUP_ROLE_ARN` | `arn:aws:iam::703323013899:role/GitHub-Actions-RunApp-backup` |

### AWS

Both AWS resources are Terraform-managed in `infra/` and already exist, as are
the two secrets naming them. See `infra/README.md`.

The bucket is private and deliberately separate from `S3_BUCKET_NAME`, which is
the CloudFront origin for the site and world-readable — these dumps contain
personal health data (runs, heart rate, notes). The role is separate from the
deploy role so that permission to delete backups stays out of the path that runs
on every push to `main`. It trusts only the `backup` GitHub Environment, whose
branch rule allows `main` alone, so the job cannot be dispatched from a topic
branch and no other job on `main` can assume it (`infra/README.md`). It cannot
read a dump either: uploads are verified from the bucket listing.

### The `db_backup` database role

The job only ever reads, so it does not use the `postgres` credential:
`postgres` owns every table in `public` and can drop them. It connects as
`db_backup`, created by
`supabase/migrations/20260726120000_db_backup_role.sql` with `LOGIN`,
`BYPASSRLS` and `pg_read_all_data` — reads everything, writes nothing.

The migration sets **no password**, because that would commit a credential to
git. Set it once, out of band, then build the secret:

```sql
alter role db_backup with password '<generated>';
```

```bash
gh secret set SUPABASE_DB_URL \
  --body 'postgresql://db_backup.jpnxghiyjpuqnznxyfaf:<password>@aws-1-eu-central-2.pooler.supabase.com:5432/postgres'
```

Until that runs, the role cannot authenticate and the migration is inert.

Three things to get right:

- **`aws-1`, not `aws-0`.** Supabase runs more than one Supavisor cluster per
  region and a project lives on exactly one. The project is in `eu-central-2`,
  and `aws-0-eu-central-2` answers `tenant/user not found` for this ref. If the
  assignment ever changes, the dashboard (Connect → Session pooler) is
  authoritative.
- **Port 5432, session mode.** Transaction mode on 6543 does not hold the
  session state `pg_dump` relies on.
- Use the pooler host, not `db.<ref>.supabase.co`. Direct database hostnames are
  IPv6-only and GitHub runners are IPv4-only. Percent-encode any special
  characters in the password (`openssl rand -hex 32` avoids the issue).

Supavisor accepts custom roles in its `<role>.<project-ref>` username format,
not just `postgres` — verified against the live pooler, which returns a SASL
challenge for `db_backup.<ref>` rather than rejecting the tenant.

### Why the row count matters

Every table in `public` has row level security enabled. `postgres` dumps them
because it owns them; any other role is subject to every policy unless it has
`BYPASSRLS`. A role without it produces this:

```
COPY public.app_state (user_id, data, updated_at) FROM stdin;
\.
```

A valid dump, structurally. Zero rows. The original guard tested only for the
presence of the `COPY public.app_state` line, which that output still satisfies,
so it would have uploaded an empty backup and reported success — the exact
failure this job exists to prevent, reintroduced through the back door. Hence
counting the rows between the header and the `\.` terminator, and hence
`BYPASSRLS` on the role being load-bearing rather than incidental.

If the guard ever fires with `0 rows`, check the role's attributes first:

```sql
select rolname, rolbypassrls, rolcanlogin from pg_roles where rolname = 'db_backup';
```

## Restoring

Backups are plain SQL. Prefer the narrowest restore that fixes the problem.

### The restore workflow (one account, one key)

`.github/workflows/db-restore.yml` puts **one key** of **one account's** blob
back from a backup (`rc_races`, `rc_runs`, ...), without anyone downloading a
dump. Two modes: `add-missing` keeps what the account holds now and adds the
items only the backup has (races by edition, runs by id, stretch entries);
`replace` puts the backup's value back whole (the only mode for the plan,
settings and coach memory). It is a dry run unless `apply` is ticked, and it
writes only onto the row it read, so close the app on every device first: a
save in between makes the run fail rather than overwrite it. The logic is
`scripts/db-restore.mjs` (`src/dbRestore.test.ts`).

**The repository is public, and so are its logs.** The account is therefore
named by a fingerprint, the SHA-256 of its user id: ids are random, so nobody
can work back from it. A raw id skips the job before anything logs it. The run's
title carries the fingerprint, so check it before approving. The job prints
counts and the backup's name only, discards psql's stderr (an error can quote
the statement), uploads no artifact and deletes its working copy.

**Who can run it.** The job runs for the repository owner only, from `main`
only, and waits for the `restore` environment's required reviewer. Its two
secrets live in that environment, and the AWS role trusts that environment
alone. This is the one place a CI job reads a dump (`infra/README.md`, "The
restore role").

One-time setup:

1. `cd infra/restore && terraform init && terraform apply` from a workstation
   (CI never applies this root).
2. GitHub, Settings, Environments, `restore`: required reviewer = you, with
   "Prevent self-review" off; deployment branches = `main` only.
3. Merge the PR, so `db_restore` exists, then set its password once
   (`alter role db_restore with password '<generated>';`). It can read and
   update `app_state` and nothing else.
4. Secrets of the `restore` environment:
   ```bash
   gh secret set AWS_RESTORE_ROLE_ARN    --env restore --body "$(terraform -chdir=infra/restore output -raw restore_role_arn)"
   gh secret set SUPABASE_DB_RESTORE_URL --env restore \
     --body 'postgresql://db_restore.jpnxghiyjpuqnznxyfaf:<password>@aws-1-eu-central-2.pooler.supabase.com:5432/postgres'
   ```

It also reads the repository-level `AWS_REGION` and `BACKUP_S3_BUCKET` the
backup already uses. What a run shows publicly is its inputs, the backup's
name, a count ("would add 3 item(s)") and whether it wrote: never whose,
beyond the fingerprint.
Restore `rc_runs` before `rc_plan`, or a restored session can point at a run
that is gone.

Each restore: start a dry run, approve it, read the summary, then run it again
with `-f apply=true`. The id is in Supabase, Authentication, Users (lowercase):

```bash
gh workflow run db-restore.yml --ref main -f key=rc_races -f mode=add-missing \
  -f account="$(printf %s '<user-uuid>' | sha256sum | cut -d' ' -f1)"
```

### One user's row by hand

Do this instead of a full restore whenever a single account is affected. Pull
the backup, extract that user's blob, and write it back:

```bash
aws s3 cp "s3://$BACKUP_S3_BUCKET/supabase/run-app-<stamp>.tar.gz" .
tar -xzf run-app-<stamp>.tar.gz
grep -A2 "COPY public.app_state" run-app-<stamp>/data.sql | grep "<user-uuid>"
```

The row is a tab-separated `user_id`, `data`, `updated_at`. Apply the `data`
value with a targeted `update public.app_state set data = '<json>'::jsonb
where user_id = '<uuid>'`.

**The user must close the app first.** A running client holds the pre-restore
blob in memory and will overwrite the row on its next write — this happened
during the July 2026 recovery and re-blanked a field that had just been
restored.

### Whole database

Into a fresh project, in this order:

```bash
psql "$TARGET_DB_URL" -f run-app-<stamp>/roles.sql
psql "$TARGET_DB_URL" -f run-app-<stamp>/schema.sql
psql "$TARGET_DB_URL" -f run-app-<stamp>/data.sql
```

`roles.sql` is dumped with `--no-role-passwords` (it reads `pg_roles` rather
than `pg_authid`, which a non-superuser cannot read) and is **not** filtered the
way the Supabase CLI filters it. It will contain `CREATE ROLE` statements for
platform-reserved roles that a Supabase project rejects, so expect to edit it
before restoring. Treat it as a record of what existed, not a runnable script.

Note what these dumps do **not** cover: `auth.users` is managed by the Supabase
platform and is not included, so a restore into a new project leaves rows whose
`user_id` has no matching account. For a full disaster recovery use Supabase's
own project-level backup/PITR, and treat these dumps as the table-level safety
net they are.

**Before a restored database serves any app traffic** (either kind: these dumps or
Supabase PITR), clear the race field's and the race groups' consent state, since a snapshot brings back
public names and by-name memberships runners may have withdrawn after it
(`docs/race-field.md`, `docs/race-group.md`). Run it as the last restore step, then let runners re-join:

```sql
delete from public.race_field_members;
delete from public.race_group_members;
delete from public.race_groups;
update public.profiles set public_name = null where public_name is not null;
```

Also stop every shared run card (`docs/share-link.md`): a snapshot brings back
cards runners removed after it, and runners simply re-share. The data dump omits
`share_card_images` (`--exclude-table-data`), so restored live cards would serve
the generic preview anyway.

```sql
update public.share_cards set revoked_at = now() where revoked_at is null;
```

The dumps do not carry the `cron` schema either, so the 30-day image purge is
gone after a restore into a new project. Re-create it (and the extension, if
the project lacks it):

```sql
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('purge-share-card-images', '17 * * * *', $$select public.purge_share_card_images()$$);
```

## Related

- `src/db.ts` — the single-blob store and the write-gate that keeps a failed
  read from becoming a delete.
- `docs/coach-agent.md` — `agent_rounds.input_context`, an incidental
  (append-only) snapshot of plan + recent runs that made the July 2026
  recovery possible.
