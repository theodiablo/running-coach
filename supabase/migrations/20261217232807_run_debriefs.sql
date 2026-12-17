-- Post-run debrief (premium, docs/coach-agent.md "Post-run debrief"): one coach comment per saved run.
-- The (user_id, run_id) key is what makes the `debrief` action idempotent, and a row doubles as the claim
-- that holds the run while the model writes (text null). Deliberately NOT an agent_trajectories row:
-- the free allowance counts those. Service role only: no client policy, a user can neither read nor mint one.

create table if not exists public.run_debriefs (
  user_id       uuid not null references auth.users(id) on delete cascade,
  run_id        text not null,
  text          text,
  model         text,
  input_tokens  integer,
  output_tokens integer,
  created_at    timestamptz not null default now(),
  primary key (user_id, run_id)
);

-- The daily ceiling counts a runner's recent rows.
create index if not exists run_debriefs_user_created_idx
  on public.run_debriefs (user_id, created_at);

alter table public.run_debriefs enable row level security;
revoke all on public.run_debriefs from anon, authenticated;
grant select, insert, update, delete on public.run_debriefs to service_role;
