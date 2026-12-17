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
| 2 | **Coach conversations** | a weekly allowance (see below) | the daily safety budget (`PREMIUM_RATE_LIMIT_PER_DAY`, 40) | Free side still on the old daily cap; the allowance ships with the unveil |
| 3 | **Post-run debrief**: two or three sentences on the run just saved, on the finish screen | absent | every saved run | Planned |
| 4 | **Speaks up when something changes**: missed sessions, a steep load ramp or drifting heart rate raise a proposed change | absent | yes | Planned |
| 5 | **Race-week briefing and race-day pacing plan**: per-kilometre splits for the course's elevation, from the existing predictions | absent | yes | **Partly built**: the race-day pacing plan (below), premium only. The race-week briefing text is not built |
| 6 | **Period comparisons** in Progress → Stats: this build against the last one, year over year, a year in review, PB progression | current stats and PBs | the comparisons | **Partly built**: the Stats "Compare periods" card (last 4 / 12 weeks vs the period before, this year vs last year), premium only. PB progression and the year in review are not built |
| 7 | **Route finder** (`docs/route-finder.md`) | a small monthly taste (about two routes), once unveiled | unlimited within the quota | **Built**, hidden behind `canShowPremiumTeaser`; the free taste is not built |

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
protect, so it is `isPremium || canShowPremiumTeaser` in `StatsView` and a free
runner sees nothing (no locked card).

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
page (`isPremium || canShowPremiumTeaser`) and the Home phase card during
`raceWeek` (`isPremium` only, the app raising it itself). **The gate is
client-only**: no server half, no model call, and a free runner sees nothing.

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
The decided shape:

- **Weekly, not monthly.** The plan runs in weeks, and a monthly allowance spent
  on day two leaves four dead weeks in which the coach is forgotten.
- **Counted in conversations, not rounds** (about two a week). A runner can
  reason about a conversation; a round is invisible to them.
- **The remaining count shows quietly in the coach screen**, so reaching the end
  is never a surprise.
- A new account's first days keep their higher budget
  (`NEW_USER_RATE_LIMIT_PER_DAY`): the first conversations shape the plan.

**This is the one deliberate exception to "nothing free is taken back", and it
ships only together with the purchase flow.** Lowering the free allowance while
there is nothing to buy would take something away and offer no way to get it
back. Until the unveil the daily cap stays as it is.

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
   free route taste, and `canShowPremiumTeaser`. Any one of them alone is either
   a dead end or a take-away.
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

Deliberately **no history table yet**: cumulative-months and lapse/return
history should be modelled on what the payment provider's webhook actually
sends, and adding a table later is a cheap append-only migration. **The first
automated writer must dual-write an append-only entitlement-events table**, and
from then on manual comps go through the provider's *granted entitlements* so
the webhook stays the single writer to these columns (otherwise an `EXPIRATION`
event silently revokes a hand-granted comp).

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
privileges — a useful self-test of the seam. There is **no purchase flow yet**,
so this is the only way in; consider granting it to existing tip-jar supporters
and beta testers so the feature has real users and the lock isn't purely
theoretical. Lapse is silent (no cron, no notice): acceptable while the gated
feature is ephemeral route suggestions and grants are manual.

**Free-user UX: nothing at all, on every platform.** `canShowPremiumTeaser` is
`false`, so a free user sees no premium entry point anywhere — for the route
finder that means both the tracker button and the plan session's "Find a route"
menu item are simply absent. This is the "demote the teaser to hidden rather
than let 'coming soon' rot" call, taken early and deliberately: with no purchase
flow, a locked affordance is a dead end that advertises a feature the user can
do nothing about. Premium users (granted by hand) see the real feature normally.

The locked-affordance + `PremiumTeaserSheet` treatment stays wired behind that
one flag, so the tier unveils by flipping it. Two rules for whoever does:

- **Gate a premium affordance the runner reaches for (a button, a menu item) on
  `isPremium || canShowPremiumTeaser`, never on `isPremium` alone** — that is
  what makes the whole tier reveal at once. A surface the app raises by itself
  (the weekly review's Home card) is `isPremium` only: the no-nag contract above
  allows no locked card in a free screen.
- **Flip it back to `!isIos`, not `true`,** unless StoreKit purchases ship at
  the same time: a permanently locked "coming soon" affordance is placeholder UI
  under App Store guideline 2.1, and payment-adjacent copy next to the external
  tip jar invites a 3.1.1 steering question. Teaser copy therefore names no
  price, no payment and no "supporters", and never asserts the viewer's own tier
  (an offline premium user can land there).

Known consequence: a premium user whose entitlement read failed at sign-in (say,
launched offline) now has no affordance to tap, and tapping was what triggered
the re-read. They recover on the next sign-in or app restart. Acceptable while
grants are manual and few; if the re-read ever becomes the only recovery path,
give `App.tsx` a retry instead of bringing the locked button back.

## Payments path (researched 2026-07)

Rates verified July 2026; re-check before building, these move.

| Route | Fees on a €4.99/mo sub | Notes |
|---|---|---|
| **IAP + RevenueCat** | ~15% | RevenueCat free below $2,500 MTR, then 1%. Stores are merchant of record → **zero VAT admin**. |
| Direct store IAP | ~15% | Same fees, but you own two receipt-validation paths + ASSN/RTDN webhooks. |
| Stripe web checkout | ~8-9% | Cheapest, but **you** become merchant of record → VAT/OSS registration and filings. |
| Merchant-of-record (Paddle etc.) | ~15% effective | 5% + $0.50 — the fixed fee eats a €4.99 ticket. Only sensible on an annual plan. |

**Recommendation: native IAP on both stores unified by RevenueCat.** It is free
at this scale, collapses the plumbing to one webhook writing `premium_until`
(plus the events table above), supports granted entitlements for comps, and the
stores handle all tax. Requires enrolling in Apple's **Small Business Program**
(15% instead of 30%). Google Play subscriptions are 15% with Play Billing,
dropping to ~10% via external/alternative billing in covered regions since June
2026.

Add **Stripe web checkout** later as a secondary channel, not a replacement:
outside the US storefront, guideline 3.1.3(b) requires a subscription unlocked
in the iOS app to *also* be available as IAP, so web-only is not App-Store-safe.
US iOS external links are currently 0% commission pending the Supreme Court
ruling (~2027) — treat that as temporary. EU DMA terms land around 7-15% all-in,
so they beat nothing at this scale.

When purchases ship, the privacy policy needs a payments-processor entry.
