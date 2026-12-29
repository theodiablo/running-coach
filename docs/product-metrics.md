# Product metrics

Maintainer-only numbers about the product: users, activity, runs, plans, coach
use and spend, feedback. Today they arrive as a weekly email; the same endpoint
is ready for a dashboard page.

## What the digest shows

Every figure is the **last 7 days, against the 7 before** (`(prev N)`): a
weekly mail carries no all-time totals. The few state snapshots that have no
week (plans by style, connected integrations) sit apart under "Right now".
Unpriced coach models are only listed when used in the last 30 days.

- **Signups** this week are split by sign-in method (`auth.users` provider) and
  followed through: how many have onboarded, built a plan, and logged a run
  dated from their signup on (imported history and future-dated logs don't
  count; runs carry local dates, so the bounds allow a day either side of UTC).
  The ratio is the week's activation; a signup from yesterday has had less time.
- **Store link scans** are the acquisition channel: `/get` scans by source this
  week (flyers, social profiles, `share-<style>` from share cards).

## Where the numbers come from

`public.admin_metrics()` returns one jsonb of **aggregates only** — no emails,
ids or per-user rows — so nothing it returns is personal data. It is
`security definer` (it counts `auth.users`), executable by `service_role`
alone. Run it in the SQL editor to see the raw shape.

The database is the source of truth, not PostHog: analytics are opt-in, so
event counts undercount, and runs and plans live only in the `app_state` blob.

- **Active** = an `app_state` save in the window. Sessions refresh silently, so
  `auth.users.last_sign_in_at` undercounts badly; don't switch to it.
- **Runs** are windowed by the run's own `date`, not when it was saved, so an
  import of old runs doesn't spike "this week". Distance excludes `OTHER`.
- **Plans** are only the current plan per user. There is no record of each
  generation, so "plans built per week" needs a server-side counter first.
- **Coach spend** is tokens from `agent_rounds` × list price in
  `_shared/adminMetrics.ts` (`MODEL_PRICES`), ignoring caching. A model not in
  the map gets a "Not in spend" row (turns + which windows it touched), never a guessed price — add it when `COACH_MODEL`
  changes. Anthropic exposes no prepaid-balance endpoint; its Admin API key can
  manage the whole organization, so don't store one here just for a cost figure.
- Your own account is counted like any other.
- **Live sharing** is windowed by the run's start, from the `live_broadcasts`
  ledger (`docs/live-sharing.md`, "Usage metrics"), which only exists from its
  migration on (`live.since` is where the history starts). "Watched" means
  at least one public watch-page load received the run live; page loads are not
  people. Share links count runners holding an active link. **Cheered** is the
  runs with at least one cheer and the cheers summed over the same window
  (`cheered_*`, `cheers_*`, `cheers_total`; taps, not people), omitted before the
  cheers migration (`docs/cheers.md`).
- **Store link scans** come from `qr_scans` (`docs/store-redirect.md`); the
  digest omits the section when the field is absent, and the by-source line
  before the `by_src_7d` migration.
- **How new runners found the app** comes from `signup_source_counts`: the
  one optional onboarding question ("How did you find Running Coach?"), counted
  once when onboarding completes and kept as non-personal totals **per calendar
  month** (UTC), never with the account (`docs/telemetry.md`, "Non-personal
  server counters"). Only runners who were shown the question are counted, so a
  runner already part-way through onboarding when it shipped is not in it. A
  skipped question is `unanswered`, so each line reads "answered of everyone
  asked". A runner who reloads after answering resumes past the question and is
  not counted either way. The digest shows this
  month, last month and all time; it is self-reported, and not comparable row
  by row with "New this week". Omitted before the migration lands.
- **Which link brought new runners** comes from `signup_link_counts`, kept
  as monthly totals like the question above (`docs/link-source.md`). It
  measures Android (the Play install referrer, installs within 30 days) and
  the web (only a visitor who tapped Join or Start my plan on an invite or
  watch page); iPhone and Android shells without the plugin are absent, and
  App Store Connect's campaign view is the iPhone read. The denominators
  differ from "How new runners found the app" (that one counts everyone shown
  the question, this one everyone measured), so the rows are not comparable
  one by one. Omitted before the migration lands.
- **Share card** comes from `share_card_counts`, daily non-personal totals
  (`docs/telemetry.md`, "Non-personal server counters"; what each count means in
  `docs/share-card.md`, "Analytics"), so it counts every runner, not the opt-in
  slice. The week is the **7 completed UTC days** before the digest (counts are
  per day, so a rolling 168 hours would drop most of the oldest day):
  - **Opened**: builder opens by entry point (finish screen / run detail),
    and by platform.
  - **Handed off**: `shared` (OS sheet) and `saved` (desktop download) counts;
    two styles shared from one visit count twice.
  - **Kept the pick / Changed it**: the share rate per visit, split on whether
    the style handed off (or on screen at close) was the pre-selected one:
    first hand-offs / (first hand-offs + `closed` counts). Opens minus both is the
    visits whose closing count was lost (app killed, failed call).
  - **Pick > shared**: every hand-off as `preselected>chosen`.

  Counts are approximate (best-effort writes, any signed-in client can add to
  them, and today's counts wait for tomorrow's digest); `since` (not mailed) is
  where the history starts. The digest omits the section when the field is absent.
  The section counts the three run styles only; the same table's other rows
  (badge, badges progress, stats, year in review) are the next bullet.
- **Share moments** (`share_moments`, same counter, same 7 completed UTC days):
  opens, shares and downloads per card that is not a run's (`badge`, `badges`,
  `stats`, `year`), keyed by the style on screen. One digest line per style with
  any activity, nothing when all are zero, and nothing before the migration lands.
- **Running it together** (`race_groups`, `docs/race-group.md`) is counted from
  the member rows, never the group rows (a link, leave, link loop leaves empty
  groups): groups started and joined by link in the last 7 days (a starter is
  the row written with its group), how many of those joiners are new runners
  (joined within 2 days of signing up), and upcoming groups of 2 or more. Invite
  page opens are the weekly `race_group_opens` counter, read for the last full
  ISO week and split ok / full / dead link. Aggregates only; the digest omits
  the section when the field is absent.
- **Shared card pages** (`share_cards`, `docs/share-link.md`): cards created in
  the last 7 completed UTC days by style, how many are live, removed, and still
  carry a preview image, plus page opens for the last full ISO week from the
  weekly `share_card_opens` counter, split ok / dead link. Aggregates only; the
  digest omits the section when the field is absent. Reports of a card are
  counted in the log scan (`docs/monitoring.md`), not here.
- **Widget taps** (`widget_taps`, from the weekly `widget_tap_counts` counter,
  `docs/home-widget.md`, "Tap counts"): taps over the 4 completed ISO weeks
  (UTC), as platform, then `state` or `state/line`, then the total. One digest
  line per platform; nothing when there are no taps or before the migration
  lands. Views are not counted, so these are not a tap rate.
- **Crashes** come from PostHog, not the database: this week's crash types from
  opt-in reports, `NEW` when first seen this week, with the builds that sent
  them. The digest omits the section unless the function has
  `POSTHOG_PERSONAL_API_KEY` and `POSTHOG_PROJECT_ID`, and says so when the
  query fails (`docs/telemetry.md`, "Hearing about crashes").

## The edge function (`admin-metrics`)

`verify_jwt = false` in `supabase/config.toml`, because the digest caller has no
JWT. Both doors are checked in the function; anything else is 403.

1. **Digest** — `POST` with header `x-admin-digest-secret` equal to the
   function secret `ADMIN_DIGEST_SECRET` (constant-time compare; an unset secret
   matches nothing). Emails `formatDigest`'s text to `MAINTAINER_EMAIL` through
   the same SES secrets as `notify-contribution`.
2. **Dashboard** — `GET` with a user access token. Admitted only when the
   verified user is `ADMIN_USER_ID` **and** the token is `aal2` (signed in with
   MFA). Returns the metrics plus `coach.cost` per window.

## Setup

- `supabase secrets set ADMIN_DIGEST_SECRET=$(openssl rand -hex 32)` and the
  same value as the repo secret `ADMIN_DIGEST_SECRET`.
- `.github/workflows/admin-metrics-digest.yml` posts every Monday 06:20 UTC
  (or run it by hand from Actions); it skips itself while the secret is absent
  and fails, so GitHub notifies, on any non-200.
- For the dashboard door only: `supabase secrets set ADMIN_USER_ID=<your
  auth.users id>`, and enrol a TOTP factor on that account (Supabase Auth MFA)
  so it can reach `aal2`. Unset, the door is closed.

## A dashboard page, later

Host it apart from the app bundle (its own subdomain on S3 + CloudFront, via
Terraform), so admin code never ships to every user. It signs in with Supabase
Auth + MFA and calls the dashboard door; no new identity provider is needed
while it only shows aggregates. If it ever shows per-user rows or gains write
actions, isolate it behind its own identity (e.g. a Cognito pool with sign-up
disabled) so a stolen app session can't reach it.
