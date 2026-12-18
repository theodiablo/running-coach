-- News email opt-out (docs/email.md): one row per account, created by the sender when it first mails them. The
-- random token in each email's unsubscribe link is the only capability: it reaches its own row and no other.

create table public.email_preferences (
  user_id           uuid primary key references auth.users(id) on delete cascade,
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  news_opt_out_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.email_preferences is
  'News email opt-out per account. news_opt_out_at set = never send news mail. The token is the unsubscribe link''s capability. Service role only.';

alter table public.email_preferences enable row level security;
revoke all on public.email_preferences from anon, authenticated;
grant select, insert, update on public.email_preferences to service_role;

-- Read (p_subscribed null) or set one token's choice: 'subscribed', 'unsubscribed', or 'gone' for an unknown token.
-- The first opt-out time is kept, so a repeated one-click POST doesn't move it.
create or replace function public.email_news_preference(p_token uuid, p_subscribed boolean default null)
returns text language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_out timestamptz;
begin
  if p_subscribed is null then
    select news_opt_out_at into v_out from public.email_preferences where unsubscribe_token = p_token;
  else
    update public.email_preferences
      set news_opt_out_at = case when p_subscribed then null else coalesce(news_opt_out_at, now()) end,
          updated_at = now()
      where unsubscribe_token = p_token
      returning news_opt_out_at into v_out;
  end if;
  if not found then return 'gone'; end if;
  return case when v_out is null then 'subscribed' else 'unsubscribed' end;
end;
$$;

revoke execute on function public.email_news_preference(uuid, boolean) from public, anon, authenticated;
grant execute on function public.email_news_preference(uuid, boolean) to service_role;
