-- Weekly coach review (premium, docs/coach-agent.md "Weekly review"): a
-- trajectory the app opens for the runner, at most one per runner per week.
-- review_week is the Monday the review was written for; null = an ordinary
-- conversation. The unique index is what makes the `review` action idempotent.

alter table public.agent_trajectories
  add column if not exists review_week date;

create unique index if not exists agent_trajectories_review_week_idx
  on public.agent_trajectories (user_id, review_week)
  where review_week is not null;
