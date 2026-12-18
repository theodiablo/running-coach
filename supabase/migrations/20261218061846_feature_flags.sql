-- Per-account feature flags (docs/monetization.md, "Rollout by feature flag"): the premium unveil is the first.
--
--   profiles.features            the flags switched on for ONE account (e.g. '{premium}'). Owner-readable
--                                like premium_until; service-role-writable only.
--   app_config.enabled_features  the flags switched on for EVERYONE (the global rollout).
--
-- Unknown names are ignored by every reader; both default to none, so nothing turns on by this migration.
--
-- Security (profiles.features): NO grant statements, by construction, exactly as premium_until
-- (20260724130100): column-level insert/update grants on profiles do not extend to later columns, so no
-- client can write it, and the table-level SELECT plus the "profiles read own" policy scope reads to the owner.
alter table public.profiles
  add column if not exists features text[] not null default '{}';

comment on column public.profiles.features is
  'Feature flags enabled for this account (e.g. premium). Unknown names are ignored. Service-role-writable only.';

-- app_config is world-readable through a column-level grant (20260718182947): a new client-visible column
-- must join that list. The edge functions read it as service_role.
alter table public.app_config
  add column if not exists enabled_features text[] not null default '{}';

comment on column public.app_config.enabled_features is
  'Feature flags enabled for every account (global rollout). Written through privileged SQL only.';

grant select (id, min_supported_version, latest_version,
              min_supported_version_ios, latest_version_ios, enabled_features, updated_at)
  on public.app_config to anon, authenticated;

grant select on public.app_config to service_role;
