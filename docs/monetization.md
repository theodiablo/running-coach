# Monetization

How Running Coach makes money, and how it refuses to. Read this before adding a
paywall, a pricing section, a premium feature, or any change to the coach
allowance. Decided with the maintainer in 2026-12, replacing the earlier
"Supporter tier" notes; the load-bearing rules are summarized in `CLAUDE.md`.

## Direction

- **One recurring subscription** (monthly and annual), built on value that is
  either new or costs money every time it is used.
- **The selling is designed before the pricing.** The app exists because Strava
  and Runna kept pushing an upgrade at someone who found the free product
  useful. What was resented was the selling, not the price, so the rules below
  outrank any conversion argument.
- **The free app stays complete**: recording, plans, manual edits, imports,
  stretching, guided workouts, live sharing, the race catalogue, personal bests
  and a metered coach. The marketing promise "everything you need to train is
  free" must stay literally true.

## The no-nag contract

1. **Nothing interrupts.** No paywall is ever shown unprompted: no launch
   screen, no post-run pop-up, no banner.
2. **No locked cards in free screens.** A free runner never sees blurred stats,
   padlocks, or a proactive card they cannot open. A premium thing the app
   raises on its own is simply absent for them.
3. **One door.** One Premium page in Settings, plus a paywall only where the
   runner tapped a premium thing themselves or reached the end of an allowance
   through their own use.
4. **One mention, ever.** At most one dismissible card after a few weeks of real
   use, never repeated.
5. **Nothing free is taken back**, with the one recorded exception under "The
   coach allowance".
6. **Proactive coaching arrives inside the app**, never as a push notification
   by default, or the coach becomes the nagging this app was built to escape.

## Where the line is

**Charge for what costs money per use.** Recording, plans, imports, stretching
and live sharing cost close to nothing to serve and stay free. A coach round
costs a model call (about €0.06, measured 2026-07 on Sonnet: ~13k input and
~1.75k output tokens), and a route suggestion costs an upstream routing call.
"The coach costs money to run" is a pitch that can be said plainly.

Analysis with no marginal cost (period comparisons) is the second pillar. Cost
cannot justify that gate, so it is drawn on product value: the data and the
moment stay free, the long-range analysis is premium. Best efforts set the
precedent (`docs/best-efforts.md`): the PB moment is free, its history over time
is not.

## The offer

**Free:** everything you need to record, plan and run.
**Premium:** a coach that watches your training and speaks up, plus deeper tools
for race day and for looking back.

Premium features are **metered, never hidden**: where a free taste is possible
the free runner gets one, so the only paywall they meet is one their own use
reached.

| # | Feature | Free | Premium | Status |
|---|---|---|---|---|
| 1 | **Weekly review**: the coach reads last week against the plan and proposes at most one adjustment (`docs/coach-agent.md`, "Weekly review") | absent | one per week, offered on Home Monday to Thursday | **Built**, premium accounts only |
| 2 | **Coach conversations** | a weekly allowance (see below) | the daily safety budget (`PREMIUM_RATE_LIMIT_PER_DAY`, 40) | **Built, dormant** (`COACH_WEEKLY_ALLOWANCE`, off, global): free side stays on the old daily cap until the env switch is set, together with the global flag |
| 3 | **Post-run debrief**: two or three sentences on the run just saved (`docs/coach-agent.md`, "Post-run debrief") | absent | every run saved through the review flow | **Built**, premium accounts only (no teaser: an app-raised surface) |
| 4 | **Speaks up when something changes**: missed sessions, a steep load ramp or drifting heart rate raise a proposed change | absent | yes | **Built**, premium accounts only, `isPremium` only (no teaser: an app-raised surface); see "The coach speaks up" below |
| 5 | **Race-week briefing and race-day pacing plan**: per-kilometre splits for the course's elevation, from the existing predictions | absent | yes | **Built**: the race-day pacing plan and the race-week briefing (below), both client-only and `isPremium` only (a free runner sees nothing) |
| 6 | **Period comparisons** in Progress → Stats: this build against the last one, year over year, a year in review, PB progression | current stats and PBs | the comparisons | **Built**, `isPremium` only: the Stats "Compare periods", "Personal best progress" and "Year in review" cards; a free runner sees nothing, flag or not |
| 7 | **Route finder** (`docs/route-finder.md`) | a small monthly taste (about two routes), once unveiled | unlimited within the quota | **Built, dormant** (`ROUTE_FREE_TASTE`, off), hidden behind `premiumOpen`: free side stays premium-only until the env switch is set, together with the global flag |

The list stops there on purpose: a short list where each item is clearly good
sells better than a long one. The weekly review is first because it gives the
subscription a visible moment every week, which is what keeps it from being
cancelled.

### Period comparisons

`PeriodCompareCard` in Progress → Stats, math in `src/utils/periodCompare.ts`:
two date ranges of the runner's own `runs`, in memory, no server work. Running
distance, pace and heart rate exclude cross-training (`isCrossTraining`), which
counts toward time and its own count only. Changes are signed plain numbers in
neutral colour, never red, and an empty earlier period says so instead of
showing numbers. **The gate is client-only**: there is no server half to
protect, so it is `isPremium || premiumOpen` in `StatsView` and a free
runner sees nothing (no locked card).

### PB progression

`PbProgressionCard`, math in `src/utils/pbProgression.ts`: per standard distance,
the successive bests in date order, read only through `effortsFor` /
`rankRunEfforts` (so walks and cross-training stay out). An improvement is a
**strictly** faster time than every earlier one; a repeat is not a step. An
estimated effort is labelled "(estimate)" with a footnote, and a distance with
one effort reads as a first time, never a PB. A distance with no efforts is not
offered, and no efforts at all hides the card. Client-only gate, like the compare card.

### Year in review

`YearInReviewCard`, math in `src/utils/yearInReview.ts` (reusing `periodStats`):
runs, distance, time, elevation, longest run, busiest month, weeks with
activity and PBs set, for a picked calendar year (only years with runs; the
current year, else the latest). Cross-training counts toward time and weeks
only. **Busiest month** is the one with the most running distance; an **active
week** is a Mon-Sun week with any logged activity. PBs set are the progression
steps dated in the year that beat an earlier time (first efforts excluded).
No streaks, no verdicts: a quiet year is just smaller numbers. Client-only gate.

The free, shareable year-end story is a separate feature (`docs/share-moments.md`,
"Next to the premium Year in review card").

### The route finder taste

**Built and dormant**: `route-suggest` grants a free runner 2 suggestions per
calendar month (UTC) only while the function env `ROUTE_FREE_TASTE` is `true`
(or `1`); unset = today's `PREMIUM_REQUIRED`, exactly. Premium is never governed
by it and stays within `ROUTE_SUGGEST_LIMIT_PER_DAY`.

- **One use = one search**, for a free runner: a request that reached the
  provider spends one of the 2, whether or not it drew a loop, so looping barren
  requests drains the runner's own taste, never the shared provider quota. Only a
  provider fault on every seed (thrown fetch, 5xx, 429) or a refused request is
  refunded (`refundEmpty`, `routeTaste.mjs`). Premium is unchanged: a response with
  no drawable loop is refunded and costs nothing.
- **Counter**: the existing `route_suggest_usage` day rows, summed over the
  month (no migration). The unit is charged first, then the month is read and
  the charge refunded if it went over the cap, so concurrent requests can't both
  slip under. A failed or malformed read is "no taste" (`PREMIUM_REQUIRED`),
  never a pass. Premium days from the same month count too, so a lapsed
  premium account that used its routes this month has no taste left until the 1st.
- **Replies**: a free success carries `taste:{used,limit,remaining,resetsOn}`;
  a spent taste is `{code:"TASTE_USED_UP", taste}`. The client shows a quiet
  "N free route searches left this month" line only once the server reports it,
  and when spent a calm message with the reset date and one link to the Premium
  page (an allowed paywall spot: the runner exhausted an allowance). While the
  flag is off the sheet hands a free runner's `PREMIUM_REQUIRED` to the
  teaser. Premium sees nothing new.
- **The taste is global, not per cohort**: `ROUTE_FREE_TASTE` alone decides it;
  no edge function reads the feature flag. So during the cohort phase it stays
  OFF: a free cohort member who taps the finder gets `PREMIUM_REQUIRED`, and the
  sheet hands it to the teaser and the Premium page. It is turned on together
  with the global flag.
- **Flipping it** changes only the server's answer to free callers; the client
  is already shipped and gated on `isPremium || premiumOpen`, and shows the
  taste only when the server reports one.

### Race-day pacing plan

`PacingPlanSheet` (`src/modals/PacingPlanSheet.tsx`), math in
`src/utils/pacingPlan.ts`: by-time splits for a finish time, even or a gentle
negative split (first half 1.5% slower than average, second faster, summing
exactly to the target), checkpoints at 5K, 10K, half, 30K and the finish. The
time is `settings.goalSec`, else `predictRaceSec` labelled as a projection;
with neither, nothing renders. **The app knows only a total climb**
(`raceElevation` / the edition's `elevation`), no per-km profile, so there is no
per-km elevation adjustment: a significant climb (`HILLY_M_PER_KM`) adds one
line saying hills will move single kilometres and to run them by effort.
Entry points through `PacingPlanLink`: the target race's goal card on the race
page (`isPremium || premiumOpen`) and the Home phase card during
`raceWeek` (`isPremium` only, the app raising it itself). **The gate is
client-only**: no server half, no model call, and a free runner sees nothing.

### Race-week briefing

`RaceBriefingSheet` (`src/modals/RaceBriefingSheet.tsx`), facts from the pure
`raceBriefing` (`src/utils/raceBriefing.ts`): deterministic, no model call, no
server. It exists only while `planPhase` is `raceWeek` (null otherwise) and
returns typed sections the sheet words through `races.briefing.*`; each section
is null when its data is missing. Sections: the race (days to go, distance,
climb with `elevationKnown` keeping "flat" apart from "unknown"); the goal
(`settings.goalSec`, never `plan.goalSec`) against the `predictRaceSec`
projection as ahead of / in line with / behind (within 2%), or the prediction
alone with no goal, nothing when there is none; the pacing headline (even
pace, first checkpoint) with a button into `PacingPlanSheet`; the sessions
still open before the race (read-only, never a word about missed ones); this
week's planned km against the peak week; the longest run and total running km
since the plan began (`isCrossTraining` out); and three generic reminders. No
nutrition or medical advice, no number the data does not support. Entry points
through `RaceBriefingLink`: the target race's page (`isPremium ||
premiumOpen`) and the Home phase card (`isPremium` only, app-raised).
Client-only gate, a free runner sees nothing.

### Post-run debrief

After a run saved through the finish/review flow, premium runners get two or three plain sentences from
the coach about that run: how it went against what was planned, one thing noticed in the data, at most one
gentle pointer. It never proposes or changes the plan. It is an app-raised surface, so it is gated on
`isPremium` alone (never `premiumOpen`) and a free runner sees nothing, no locked card, and the
client makes no request for them. The gate is the edge function's.

Decisions: the server is the one source of "one per run" (`run_debriefs`), so a replayed or double-fired
request costs nothing; imports get none (the server refuses a provider id; the client also asks only for a single run saved through the review flow, so a typed run makes no request, though the server does not enforce that: its real bounds are eligibility, a run dated in the last 2 days, and the daily cap); it has its own small daily
ceiling (10) instead of the coach budget; the text is also kept on the run so it can be read again from the
run's detail. It arrives after the save, because the run must be saved before the server can read it, and
it never opens by itself ("nothing interrupts"): when the text lands the hub shows a quiet toast, "Your coach
left a note on this run", with a "Read it" action that opens the run's detail, which already shows it. No
toast while a recorder is up (the note is still on the run). `goToRuns` is not used: it navigates the runner
to History. Detail: `docs/coach-agent.md`.

### The coach speaks up

For premium runners only, one quiet signal at a time when something in their training changed. Detection is
deterministic and client-side (`coachSignals`, `src/utils/coachSignals.ts`), so there is no model call until
the runner taps; the tap opens a fresh coach chat with a first message describing the signal waiting in the
input (the runner presses Send; nothing is sent for them), and the coach proposes as always (propose and
confirm, editor never author). Most pressing first:

1. **Sessions piling up**: 3 or more `overdueSessions` (the overdue card's own definition and 14 day
   lookback). It is *not* a second card: the overdue card already covers the fact, so premium runners get a
   quiet "Ask your coach to rebalance the plan" line inside it.
2. **A steep ramp in what was logged**: running km (cross-training, walks excluded) in the last 7 days beyond
   the coach's own ceiling (`RAMP_FACTOR` 1.3 x the busier of the two weeks before + `RAMP_SLACK_KM` 3,
   exported from `_shared/coach/validation.mjs`), off a base of at least 10 km, and not in a week holding a
   race.
3. **Heart rate drifting up at the same easy pace**: median `hr` of EASY runs of 3 km or more in the last 21
   days against the previous 63 days, both sides restricted to runs within 6% of the recent median pace; at
   least 3 recent and 4 baseline runs carrying `hr` (a run under `HR_MIN_COVERAGE` carries none) and a gap
   of 6 bpm or more. Copy says "higher than usual", never a diagnosis.

Placement and no-nag rules: the standalone card (ramp, heart rate) is Home's attention `slot` just below the
overdue card, above update/review asks, and never while the weekly review owns the week (the helper is
silent whenever `weeklyReviewDue` is on, even once that card was declined) or a recorder is up. Acting on it
or dismissing it writes `settings.coachSignalSeen = {kind, week (Monday)}`: nothing more that week, and the
same cause not again for 21 days. An unanswered signal stays (it is recomputed, never stored). Free runners
see nothing, not even a locked card. Telemetry: `coach_signal` (`docs/telemetry.md`).

## Price and model

- **Recurring**, around €4 a month or €30 a year, well under the large running
  apps. It keeps the runner engaged past race day, where "What's next?" and the
  open plans already carry them.
- **Fixed-period training pass: an experiment for later.** The same premium sold
  for about 12 to 16 weeks with no renewal, once there are subscription numbers
  to compare it with. Not built, not promised.
- A supporter option at a price the runner chooses, and race-registration
  affiliate links on the catalogue, stay possible extras. The tip jar
  (`TIP_JAR_URL`, web only) is live.

## The coach allowance

Today the free cap is `RATE_LIMIT_PER_DAY` = 5 model rounds a day: up to 150 a
month, so a free runner never meets a limit and there is nothing to upgrade to.
The decided shape, **built and dormant** (server flag `COACH_WEEKLY_ALLOWANCE`,
unset = today's behaviour exactly; mechanics in `docs/coach-agent.md`, "Weekly
allowance"):

- **Weekly, not monthly.** The plan runs in weeks, and a monthly allowance spent
  on day two leaves four dead weeks in which the coach is forgotten.
- **Counted in conversations, not rounds: 2 a week.** A conversation is the
  server's own `agent_trajectories` row opened by a `propose`, which the client
  cannot create or hide, so no new model call or client trust is needed. Its
  follow-ups (critiques) belong to it, capped at 8 rounds so one open
  conversation is not unlimited use. The confirm, the premium weekly review and
  every no-model action cost nothing, and a round the model never answered
  costs nothing. Premium and accounts with a `coach_daily_limit` override are
  not governed.
- **The week turns on Monday 00:00 UTC** (`mondayOf`); the chat names the
  weekday in the runner's own zone.
- **The remaining count shows quietly in the coach screen**: one small grey line
  ("1 new conversation left this week · resets Monday") in place of the daily
  ring, never a banner, never red, nothing for premium or while the flag is off.
  When spent, a calm message with the weekday it returns, and one link to the
  Premium page only where premium affordances may show
  (`isPremium || premiumOpen`). This is one of the only two places a
  paywall may appear (the runner exhausted an allowance). A conversation already
  open can still be continued.
- **The new-account grace** (`NEW_USER_DAYS`, 3) enforces and counts nothing, so
  the first conversations that shape the plan are generous; counting starts when
  it ends. The daily budget stays as a safety bound (15 for governed accounts).

**This is the one deliberate exception to "nothing free is taken back", and it
ships only together with the purchase flow.** Lowering the free allowance while
there is nothing to buy would take something away and offer no way to get it
back. Until the unveil the flag stays unset. **Flipping it** (function secret
`COACH_WEEKLY_ALLOWANCE=true`) changes, for free accounts: 5 rounds a day become 2 conversations a week, the chat shows
the line above, and the exhausted state offers the Premium link. The switch is
global, not per cohort (no edge function reads the feature flag), so it stays
OFF during the cohort phase, or free runners outside the cohort would lose the
daily rounds with no way to buy; it is set together with the global flag.

## Decided against

- **Capping free history or data retention** (for example three months, with
  older runs archived until an upgrade). Storage is not a cost worth recovering:
  measured on production in 2026-12 the whole database was 31 MB, a GPS route
  about 12 kB and the largest account's state 13 kB, so a dedicated runner adds
  under 2 MB a year and a decade of history costs a few cents a year to keep. It
  would also read as ransom on something the runner made, break the free app
  (personal bests, predictions, the plan's fitness signal and the coach all read
  the log), punish only the runners who stayed, and sit badly with the GDPR right
  to a free copy. What survives of the idea: premium sells insight into history,
  never the history; accounts abandoned for 18 to 24 months may be archived
  after a warning email, as hygiene; and the maintainer-side tables
  (`shell_diagnostics`, the coach audit log) are the ones worth a retention rule.
- **Ads and selling data.** Hostile during a run, worth cents at this scale, and
  against the privacy stance.
- **A lifetime unlock on anything model-backed.** One payment against a cost
  that never ends.
- **Readiness or recovery scores.** The science is too soft to charge for.
- **Cosmetic perks** as a reason to buy.
- **Race organisers or clubs paying** (a branded live page for an event). Real
  money per customer, but sales work, not passive income.

## Expectations

Gentle selling converts fewer people: plan on roughly 1 to 3 percent of active
runners, not the 5 percent or more that aggressive apps reach. Income is limited
by how many people find the app, not by the model, and the no-nag stance is
itself a marketing line.

## Sequence

1. **Now, invisible to free runners:** build the lineup behind the seam. Premium
   is granted by hand, so each feature has real users before anyone can buy it.
2. **Unveil in one go:** purchase flow, the Premium page in Settings, pricing
   copy in `src/marketing/marketing.*.json`, the weekly coach allowance, the
   free route taste. The `premium` feature flag reveals the app side per account
   first, then globally; the two free-tier server switches turn on with the
   global flag ("Rollout by feature flag"). Any one of them alone is either a
   dead end or a take-away.
3. **Later:** the training-pass experiment; affiliates once the catalogue has
   traffic.

Things that shipped free stay free and never join the lineup: guided workouts
and audio guidance, stretching, live sharing and the `/watch/` pages, best
efforts and the PB moment, and everything after the finish line (debrief,
recovery plan, "What's next?", open plans, the block recap).

## The premium seam (shipped 2026-07)

The entitlement mechanism exists, and the **route finder** ("Find a route") is
the first premium-only feature. Consistent with the never-claw-back rule: it
landed premium-first and never shipped free.

**Schema** (`20260724130100_premium_until.sql`) — two nullable columns on
`profiles`, service-role-writable ONLY (no grant statements needed: the
column-scoped `authenticated` grants from `20260719120000` don't extend to new
columns, so this is airtight by construction; table-level `select` + "read own"
RLS still let a user read their own state):

- `premium_until` — NULL = free; a future timestamptz = premium.
- `premium_since` — first-ever grant, never cleared or moved forward. This is
  the loyalty datum ("supporter since …") no later history table could
  backfill, which is why it exists before there's a feature using it.

The history lives in `public.entitlement_events` (`20261217230503_revenuecat_entitlements.sql`,
append-only, service-role only, no raw payload), written by the RevenueCat webhook,
which is the single automated writer of these columns. Manual comps therefore go
through RevenueCat's *granted entitlements* (see "The purchase flow"). A hand
edit is left alone only while RevenueCat has never granted that account
anything; after its first applied event the next one overwrites it.

**Enforcement** is always server-side, per feature:

- `route-suggest` → `{code:"PREMIUM_REQUIRED"}` before it touches the quota
  table, so free callers never consume one.
- `coach-agent` → premium raises the daily budget to
  `PREMIUM_RATE_LIMIT_PER_DAY` (40, vs the free default of 5); precedence:
  `profiles.coach_daily_limit` override → premium → env default. Its `review`
  action (the weekly review) answers `PREMIUM_REQUIRED` to a free caller before
  any model call.

Both read the columns via the service-role client, and a failed read throws to
the generic error path rather than quietly reading as "free" — with one
deliberate exception. **Deployment ordering:** edge functions auto-deploy on
push to main while the Supabase GitHub integration applies migrations
separately, so a function can reach production before its column exists. Both treat PostgREST `42703`
(undefined_column) as "premium is not available here" rather than an error:
coach-agent falls back to the free budget (a throw would surface as
COACH_UNAVAILABLE for *every* user, premium or not) and route-suggest answers
PREMIUM_REQUIRED, keeping the gated feature shut. Apply the migration BEFORE
merging anything that ships these functions.

**Client** (`src/premium.ts`) is UI only. A failed/offline read means free, so
the teaser refetches when it opens. `'infinity'` is banned as a value: PostgREST
serialises it as a literal string that `Date.parse` turns into NaN, which would
demote a lifetime supporter to free at both ends. Use a concrete far-future date.

**Granting premium** (dashboard SQL editor, which runs as service role):

```sql
update public.profiles
   set premium_until = now() + interval '1 year',
       premium_since = coalesce(premium_since, now())
 where id = (select id from auth.users where email = 'someone@example.com');
```

The same statement from the app (anon/authenticated) fails on column
privileges, a useful self-test of the seam. Direct SQL is for development and
emergencies only: once the webhook is live, the next event
for that user overwrites it, so real comps are RevenueCat granted
entitlements.

**Free-user UX: nothing at all, until the account is in the rollout.**
`premiumOpen` (the `premium` feature flag, resolved in `App.tsx` and threaded
through the `shared` bag) is false for everyone by default, so a free user sees
no premium entry point anywhere: for the route finder, both the tracker button
and the plan session's "Find a route" menu item are simply absent. This is the
"demote the teaser to hidden rather than let 'coming soon' rot" call: with no
open purchase flow, a locked affordance is a dead end that advertises a feature
the user can do nothing about. Premium users see the real feature normally.

The locked-affordance + `PremiumTeaserSheet` treatment stays wired behind that
one per-account flag, so the tier unveils by switching it on. Two rules:

- **Gate a premium affordance the runner reaches for (a button, a menu item) on
  `isPremium || premiumOpen`, never on `isPremium` alone**, so the tier reveals
  for the whole cohort at once. A surface the app raises by itself (the weekly
  review's Home card) is `isPremium` only: the no-nag contract above allows no
  locked card in a free screen.
- **No platform exclusion.** The unveil used to exclude iOS unless StoreKit
  purchases shipped with it (a permanently locked "coming soon" affordance is
  placeholder UI under App Store guideline 2.1). They now do, through RevenueCat,
  and the Premium page already handles "billing unavailable", so the flag opens
  on every platform. Teaser copy still names no price, no payment and no
  "supporters", and never asserts the viewer's own tier (an offline premium user
  can land there).

Known consequence: a premium user whose entitlement read failed at sign-in (say,
launched offline) now has no affordance to tap, and tapping was what triggered
the re-read. They recover on the next sign-in or app restart. Acceptable while
grants are manual and few; if the re-read ever becomes the only recovery path,
give `App.tsx` a retry instead of bringing the locked button back.

### Rollout by feature flag

The unveil is a per-account feature flag, not a build constant, so it opens to a
few accounts first and then to everyone without a release.

- **Storage.** `profiles.features text[]` (one account) and
  `app_config.enabled_features text[]` (everyone), migration `feature_flags`.
  `profiles.features` is owner-readable and service-role-writable only, protected
  the same way as `premium_until` (no client column grant), so a runner cannot
  grant it to themselves and cannot read another's. Known names are `FEATURES`
  in `src/features.ts` (`"premium"`, `"share_links"`, `"garmin_intro"`); unknown names are ignored.
- **Client-side hiding only, not a security boundary.** The flag decides what the
  app shows. No edge function reads it. A runner who forces it on sees the
  paywall and premium entry points, and the server still refuses anything
  premium without `premium_until`.
- **Resolution.** `hasFeature(name, {userFeatures, globalFeatures})` = global on
  OR the account has it (`src/features.ts`, read in `src/premium.ts`). **Fail closed**: a
  failed read, a missing column (42703) or a missing row all mean off. The app
  reads `features` in the same request as `premium_until`, with the global list; `App.tsx` threads the result as `premiumOpen`.
- **What it opens.** Client: every `isPremium || premiumOpen` affordance, which
  is only ever a door to the Premium page (the hub entry, the teaser paths, the
  route finder entry, the coach "See Premium" link). A feature with no server
  half (Stats cards, pacing plan, race briefing) stays `isPremium` only, or the
  flag would hand it out free. The app configures the RevenueCat SDK only for an
  account that is premium or has the flag. Nothing server-side: the free coach allowance
  (`COACH_WEEKLY_ALLOWANCE`) and the free route taste (`ROUTE_FREE_TASTE`) are
  global env switches that never look at the flag. They stay OFF during the
  cohort phase and are turned on together with the global flag; turned on
  earlier, free runners outside the cohort would lose the daily coach rounds
  with no way to buy. Until then a cohort member who is free and taps the route
  finder gets `PREMIUM_REQUIRED`, which the sheet hands to the teaser and the
  Premium page.
- **Add an account** (service role / SQL editor; never from the client):
  `update public.profiles set features = array_append(features, 'premium') where id = (select id from auth.users where email = '<address>') and not 'premium' = any(features);`
- **Remove an account:** `update public.profiles set features = array_remove(features, 'premium') where id = (select id from auth.users where email = '<address>');`
- **Open to everyone:** `update public.app_config set enabled_features = array_append(enabled_features, 'premium') where id = 1 and not 'premium' = any(enabled_features);`
  (undo with `array_remove`).
- **When a change reaches a client.** The app re-reads the account's `features`
  and the global list on launch, whenever it returns to the foreground (at most
  once every 3 minutes), and when a premium teaser opens; a failed re-read keeps
  the last value rather than closing the paywall mid-session. So an add or
  removal shows on a long-lived native process at its next foreground, not
  instantly. A client still showing the paywall after a removal
  just meets the server's free answer.
- **Order of operations for the unveil:** (1) the activation checklist below,
  through the sandbox purchase setup; (2) add your own account to the cohort and
  walk the paywall; (3) a sandbox purchase from that account; (4) add a few
  accounts; (5) set the global flag and, in the same step, `COACH_WEEKLY_ALLOWANCE=true`
  and `ROUTE_FREE_TASTE=true`.

## Payments path (decided 2026-12-17)

**Store-only purchases, unified by RevenueCat.** Apple App Store and Google Play
in-app subscriptions, two plans (monthly and annual, annual the default
selection), one entitlement (`premium`). The stores are merchant of record, so
there is no VAT/OSS admin. RevenueCat is free below $2,500 monthly tracked
revenue, then 1%.

Why not web checkout (Stripe, Lemon Squeezy, Paddle):

- Web is not where the users are: 0 signed-in web users in the last 30 days (as
  of 2026-12-17), and the app is going mobile-first.
- The saving is about €0.17 per monthly charge, not worth a second payment path,
  merchant-of-record duties and a second webhook.
- Lemon Squeezy was reported to be closing (secondary source, unverified).
- Outside the US storefront, App Store guideline 3.1.3(b) needs IAP alongside any
  web unlock anyway, so web could only ever be an addition.

Fee caveats: Apple's rates (15% under the Small Business Program, which must be
enrolled in) are first-party; the other fee figures in the earlier research
(Google 15%, Stripe, Paddle) came from secondary sources. Apple's EU terms
changed on 2026-10-01 and were not re-read for this decision. Re-check before
quoting any number. Revisit web checkout only if signed-in web usage becomes
material.

When purchases ship, the privacy policy needs a payments-processor entry.

## The purchase flow

Client: RevenueCat SDK; `logIn(<supabase auth user id>)` so the RevenueCat app
user id is the auth user id (client half owns this). Server:
`supabase/functions/revenuecat-webhook` (`verify_jwt = false` in
`supabase/config.toml`), pure logic in `_shared/revenuecat.mjs` (tests:
`src/utils/revenuecat.test.ts`).

1. **Auth:** the `Authorization` header must equal `REVENUECAT_WEBHOOK_AUTH`
   (SHA-256 then constant-time compare). Unset (or `REVENUECAT_API_KEY` unset):
   503 (dormant, fail closed). Wrong: 401. POST only.
2. **Parse** (`parseEvent`, tolerant of `{api_version, event}` or a bare event);
   malformed answers 200 `ignored`.
3. **Record** in `entitlement_events` (unique `event_id`): the row holds only
   type, product, store, period, environment, timestamps and the resolved
   `user_id` (first UUID-shaped `app_user_id` / `original_app_user_id` / alias
   in `profiles`), never the payload. A duplicate `event_id` is acknowledged
   only if its row has `processed_at`; otherwise the redelivery reprocesses it.
4. **The event is only a trigger; RevenueCat's API is the truth.** The affected
   users are every UUID in `app_user_id`, `original_app_user_id`, `aliases`,
   `transferred_from`, `transferred_to` that exists in `profiles`. For each, the
   function reads `GET /v1/subscribers/{id}` (`Authorization: Bearer
   REVENUECAT_API_KEY`, 8 s timeout) and writes that user's whole state
   (`entitlementFromSubscriber`, `premiumWrite`): entitlement with an expiry ->
   `premium_until` = later of expiry and grace expiry (past or future); null
   expiry (lifetime, the only path to `2100-01-01`) -> far future; entitlement
   absent -> a future `premium_until` is cut to now, a past one is left alone.
   `premium_since = coalesce(premium_since, now())` only when the written value
   is in the future. Event types do not matter for the write, so there is no
   per-event arithmetic and no ordering guard: a stale event reads the same
   current state. TEST events and non-`PRODUCTION` environments (`SANDBOX` only
   if `REVENUECAT_APPLY_SANDBOX` is `true`) are recorded and trigger nothing.
   Never `infinity`.
5. **Failures never write on doubt.** A malformed body, a non-2xx, a network
   error or a timeout answers 500 (RevenueCat retries); the row stays
   unprocessed so the retry runs again. A 404 (unknown subscriber) counts as
   "entitlement absent" only for a user with an already-applied RevenueCat event
   in `entitlement_events`, else nothing changes. `processed_at` is set when
   processing completes, changed or not; `applied` means a profile row was
   written. The table missing (42P01/PGRST205) answers 503, so merge order with
   the migration is safe. Logs carry type, environment, counts and an error
   code only.

**Secrets** (`supabase secrets set`): `REVENUECAT_WEBHOOK_AUTH` (the value
RevenueCat is configured to send in `Authorization`; any long random string),
`REVENUECAT_API_KEY` (the project's SECRET API key, v1 REST read access),
`REVENUECAT_ENTITLEMENT_ID` (optional, default `premium`),
`REVENUECAT_APPLY_SANDBOX` (optional, `true` only while testing end to end).

**Why the API read.** The public SDK key lets anyone who learns an auth user id
`logIn` as them, buy or cancel a trial, or trigger a TRANSFER. Applying each
event's own expiry would let that overwrite the victim's real premium (an annual
subscriber demoted by an expiring monthly on the other store, a comp overwritten
by a renewal). Re-reading the subscriber makes the write the user's whole
current state, so the worst a forged event can do is cause a re-read.

**Manual comps** go through RevenueCat granted entitlements (Customer profile,
user id = auth user id, Entitlements, Grant `premium` for a duration). The grant
arrives as a production `NON_RENEWING_PURCHASE` with store `PROMOTIONAL`
(removal as `CANCELLATION`), the read sees it, and the webhook writes it. A
`premium_until` set by SQL survives only until RevenueCat first grants that
account something: "absent" in RevenueCat revokes only what RevenueCat granted
(that account has a `GRANT_MARKER` row in the ledger, written the first time a
read found the entitlement, so each side of a TRANSFER is tracked on its own). **Move every existing SQL comp, your own
included, to a granted entitlement before the first sandbox purchase**, or that
account's comp is replaced by whatever the purchase leaves behind.

**A late or lost webhook.** RevenueCat retries a failed delivery 5 times over
about 80 minutes and then stops. `premium-sync` (JWT-authenticated, the caller's
own id only, one call per 15 s through the ledger's unique `event_id`, recorded
as `CLIENT_SYNC`) runs the same re-read and write on request; the Premium page
calls it right after a purchase and after Restore, so activation does not wait
on the webhook. The client still never states an entitlement: it only chooses
when the server reads RevenueCat.

**Sandbox.** The subscriber read lists sandbox purchases beside real ones. An
entitlement whose backing subscription is `is_sandbox` reads as absent unless
`REVENUECAT_APPLY_SANDBOX=true`, so a TestFlight or licence-tester purchase
never becomes premium in production. The lookup is by the entitlement's
`product_identifier` (with or without a Play `:baseplan` suffix) and fails open
when it finds no backing subscription: confirm it on the first tester purchase.

**TRANSFER.** Restoring on a new account moves the entitlement in RevenueCat
(requires restore behaviour "transfer to the new app user id"). The event lists
`transferred_from` and `transferred_to`; both sides are affected users, each
re-read, so the `from` user loses premium and the `to` user gains it from the
same event, with no waiting for a later one.

**Checked against RevenueCat's docs (2026-12), not yet against live traffic.**
The event fields and types, the retry schedule, the header auth (the value is
sent verbatim, so the secret is the whole dashboard value) and the v1 subscriber
shape all match. Three things the docs changed: `GET /v1/subscribers/{id}`
*creates* an unknown customer and answers 201 with no entitlements (there is no
404), a TRANSFER carries no `app_user_id` and may omit `environment` (treated as
live), and RevenueCat itself recommends this re-read over per-event logic.
Still unproven: the TEST event's JSON, the v1 rate limit, and whether a V2
secret key is accepted by the v1 endpoint, so create the key as **V1**. Before
unveiling, send the test event and one sandbox purchase and compare the stored
row and `profiles.premium_until`; fix the parsers, not the data.

### Activation checklist (maintainer)

1. RevenueCat project with the iOS and Android apps added. Webhooks are a Pro
   plan feature (free under $2,500 of monthly tracked revenue, then 1% of
   revenue before store fees): check the plan shows them enabled.
2. App Store Connect: enrol in the Small Business Program; create a
   subscription group with monthly and annual products. Play Console: the same
   two products. Connect both stores to RevenueCat (shared secret / service
   credentials).
3. RevenueCat entitlement `premium` attached to both products; an offering with
   `monthly` and `annual` packages, annual the default.
4. Webhook in RevenueCat: URL `https://<project-ref>.supabase.co/functions/v1/revenuecat-webhook`,
   Authorization header value = `REVENUECAT_WEBHOOK_AUTH`. Limit it to the
   recommended event types (experiment and virtual-currency events would each
   cost a subscriber read).
5. Function secrets above set (including `REVENUECAT_API_KEY`); RevenueCat
   restore behaviour set to transfer to the new app user id (not legacy
   aliasing); the migration has landed (merge first, verify with
   `to_regclass('public.entitlement_events')`).
6. Repo SECRETS `VITE_REVENUECAT_KEY_ANDROID` and `VITE_REVENUECAT_KEY_IOS`
   (RevenueCat public SDK keys; the workflows read `secrets.*`). PR/preview APK
   builds carry the production SDK keys.
7. Send the test event, then one sandbox purchase with `REVENUECAT_APPLY_SANDBOX=true`;
   check the stored row and `profiles.premium_until`; then unset the flag
   immediately (sandbox entitlements may still appear in the subscriber read).
8. Privacy policy: add the payments-processor entry (RevenueCat, Apple, Google).
   App Store privacy details and Play Data safety: declare Purchases and User ID.
9. Native setup the sandbox cannot do or prove (all before the first sandbox
   purchase): enable the **In-App Purchase capability** on the iOS target in
   Xcode and let it resolve the SPM package; run one **release** Android build
   (R8 has only ever seen the debug APK with this plugin).
   `MainActivity` launches as `singleTop`, not Capacitor's default `singleTask`,
   which closes the Play purchase sheet when the runner comes back from a bank
   approval by the app icon; keep it, and re-test sign-in and import deep links
   on a device if it ever changes (a second copy of the app is the failure).
10. Move existing SQL comps to granted entitlements (above).
11. Only then open the tier by feature flag, in the order under "Rollout by feature flag" (your own account first, never everyone first). The two free-tier env switches stay off until the global flag.
