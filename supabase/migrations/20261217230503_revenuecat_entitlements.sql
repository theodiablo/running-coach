-- Append-only ledger of RevenueCat webhook events (docs/monetization.md, "The purchase flow").
-- The revenuecat-webhook function is the single automated writer of profiles.premium_until / premium_since.
-- Only the fields the function reads are stored: no raw payload (it can carry subscriber attributes).

create table if not exists public.entitlement_events (
  id            bigint generated always as identity primary key,
  event_id      text not null unique,
  user_id       uuid references auth.users(id) on delete cascade,
  type          text not null,
  product_id    text,
  store         text,
  period_type   text,
  environment   text,
  event_at      timestamptz not null,
  expiration_at timestamptz,
  applied       boolean not null default false,
  processed_at  timestamptz,
  received_at   timestamptz not null default now()
);
create index if not exists entitlement_events_user_idx on public.entitlement_events (user_id, event_at desc);

alter table public.entitlement_events enable row level security;
revoke all on public.entitlement_events from anon, authenticated;
-- processed_at null = a redelivery must reprocess the event, so no delete is needed.
grant select, insert, update on public.entitlement_events to service_role;
grant usage, select on sequence public.entitlement_events_id_seq to service_role;
