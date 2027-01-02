# Admin panel

The maintainer's own site, `https://admin.run.camboulive.solutions`: what needs
attention today, product stats for any dates, the race queue, reports, links to
logs and jobs, and an audit trail. It is a separate bundle (`src/admin/`,
`admin/index.html`, `vite.admin.config.ts`), so no admin code ships in the app
or the APK, and the app never imports it (`src/admin/isolation.test.ts`).

`npm run dev:admin` serves it on port 5174; `npm run build:admin` writes
`dist-admin/`, which `deploy.yml` publishes.

## What is on it

| Page | Shows | Writes |
| --- | --- | --- |
| Today | Open reports, the race queue's sizes, the last run of each scheduled job (GitHub's public API) | none |
| Stats | `admin_metrics_range(from, to)` for a chosen period against the one before, and `admin_metrics()` for "right now" | none |
| Races | Runner contributions and the crawler's open items (`admin_race_queue()`) | verify, fix and verify, reject |
| Reports | Open `race_reports`, shared cards with their preview | take a card down, dismiss |
| Logs and jobs | Links to Supabase logs, GitHub workflows, PostHog and the store consoles | none |
| Audit | `admin_audit`, newest first | none |

Deliberately absent: a runner's training data, routes or live position, looking
up one runner, log lines, starting a job, feature and premium switches, any SQL
or query box, secrets. Adding one of these is a design change with its own
security review. Two limits on "no runner data" to keep in mind:

- The SQL does read every `app_state` row, to count. Only totals leave, but a
  total over a one-day period with one runner in it is that runner's distance.
- A race report's note is text a runner typed, shown as is; it can hold a name.

## Stats periods

Days are UTC and both ends count. Presets and what each is compared with live in
`src/admin/periods.ts`: a rolling or custom window against the same number of
days right before it; a month or year against the calendar unit before (to the
same day when it is in progress). Limits worth knowing:

- **Active runners** exists only for a period that ends today. `app_state` keeps
  one `updated_at`, so who was active in a past window cannot be recovered.
- **How runners found the app** and **which link brought them** are kept per
  calendar month, so every month a period touches is counted whole.
- **Followed through** is where a period's signups stand now, not where they
  stood when the period ended.
- Share-card counts are per UTC day; live sharing is windowed by the run's start.
- A period is at most 800 days.
- The weekly email will not match to the unit: it counts a rolling 7 days from
  the moment it is sent, and its share-card figures stop at yesterday.

## Security model

The site is static files and holds no secret; the repository is public, so the
code is not the lock. The lock is the `admin` edge function
(`supabase/functions/admin/`), the panel's only door:

1. The token is verified (`auth.getUser`).
2. The user is in `ADMIN_USER_ID` (a function secret; one id or several). A
   secret, not a table: nothing running in the project can change it.
3. That session gave the function an authenticator code at most 12 hours ago
   (`MAX_CODE_AGE_SEC`). The function checks the code itself against
   `ADMIN_TOTP_SECRET` (RFC 6238) and records the session in `admin_unlocks`.
   The code is only looked at after a captcha (Cloudflare Turnstile) the function
   verifies with `ADMIN_TURNSTILE_SECRET`; unset, nobody gets past this step.
4. The action is one of a fixed list; each write is one SQL function with
   validated arguments. There is no generic passthrough.
5. A write is recorded in `admin_audit` before it runs.

Every other account gets the same 403, with or without a code. The pure half
(`_shared/adminPanel.ts`) is tested in `src/utils/adminPanel.test.ts`,
including the RFC's test vectors.

**Why the code is the panel's own and not Supabase MFA.** The admin is the
maintainer's runner account, with one login. Supabase's MFA would sign every
other session of that account out at each code (the phone, mid-run included),
open authenticator enrolment to every runner, and ask the app for a code it has
no screen for when changing an email or password. Checked here, the code
touches nothing but the panel. What it costs: the code no longer protects the
account itself, only this door, and the checking is ours to keep right:

- a code works once (`admin_unlocks.step` is unique) and only within one time
  step either side of now;
- five attempts for an account inside 15 minutes, right or wrong, close the step
  until the oldest is 15 minutes old. Each is audited as `code.try` before the
  code is checked, so parallel guesses cannot slip under the limit; a wrong one
  is also audited as `code.fail`;
- the secret is at least 160 bits, and an unset or malformed one closes the
  door for everyone;
- an unlock belongs to one session id: the phone's session of the same account
  is not opened by it.

**Why the captcha is at the code step.** Supabase Auth's own captcha is one
switch for the project, so it would ask every runner (`docs/captcha.md`; it
stays off). And a check drawn on the password form could be skipped by calling
Supabase directly. At the code step the function enforces it, for password and
Google sign-ins alike. The panel frames the app site's `captcha.html`, so
Cloudflare's script never runs on the admin origin. If Cloudflare is down, no
new session can open the panel; one already open keeps its 12 hours.

What each piece is for:

- **A stolen app session or a leaked password** stops at step 3 without the
  authenticator. The panel's session sits in the admin origin's storage, which
  the app's code cannot read.
- **Text written by strangers** (race names, crawler notes, report notes) is
  the panel's main risk: it exists to display it. It is rendered as text only,
  links are limited to `http(s)` (`safeHref`), show their host and open with
  `rel="noopener noreferrer"`, and the site is served with a strict
  Content-Security-Policy (`infra/admin.tf`, repeated as a `<meta>` by the
  build): own scripts only, no framing, connections only to Supabase Auth, the
  `admin` function and this repository's GitHub API, frames only from the app site
  (the captcha page). No third-party script,
  analytics or error reporter runs on it.
- **Script running in the panel anyway** would hold the maintainer's own
  session. The CSP keeps it off the data API, so it cannot read runs or routes
  from there, but it could call the listed actions, reach Supabase Auth as the
  maintainer (change the password), and send the token elsewhere by navigating
  the page; with the token, the data API is reachable from anywhere. That is
  the accepted cost of one login, and the reason for the rules above.
- **The audit trail** is append-only: `service_role` may insert and read
  `admin_audit`, never update, delete or truncate it. A session's first
  accepted code writes `session.start` and emails `MAINTAINER_EMAIL`; no action
  runs before it, so a sign-in the maintainer did not make is heard about. A
  write's row is written before it runs, so a row is a change that was asked
  for, not proof it went through.
- **A row its owner can still edit**: an unverified race belongs to its
  contributor, who could swap its link or coordinates between the queue loading
  and the click. Verify sends what was on screen and the SQL refuses a row that
  differs.
- **The deploy role** can write the admin bucket (it publishes the site) but is
  denied changes to the admin headers policy; PR previews use another role with
  no access to either.
- **CORS** names the admin origin only (plus `ADMIN_PANEL_DEV_ORIGIN` when that
  secret is set for local work), and a browser request from any other origin is
  refused before the gate. This is hygiene, not the boundary: steps 1 to 3 are.
- **Signing out** of the panel ends that device's session only (`scope:
  "local"`); a global sign-out would also sign the phone out of the app.
- **The older `admin-metrics` dashboard door** asks for a Supabase `aal2`
  session, which no account has while Supabase MFA is off: it stays shut.

The SQL side (`20270101114321_admin_panel.sql`): every function is `security
definer` (they read `auth.users` and other runners' `app_state`, and write
catalogue rows `service_role` has no grant on), executable by `service_role`
alone. None returns an account id: a contributed row is a flag, a report carries
no reporter, and `admin_edition_refs` returns a count.

## Race queue rules

The same rules as the `review-race-crawl` and `validate-contribution` skills,
which stay the way to check an item against the organiser:

- **Verify** flips `verified` on the race and the edition, after applying any
  corrected field. The table checks still judge the values, and a corrected
  distance must be one of the race's distances.
- **Verify** adds an edition's distance to the race's list when it is missing
  (a runner adding an edition cannot extend it).
- **Reject** on an edition deletes that unverified edition, and its unverified
  race only when no other edition is left; on a race with no edition listed, the
  whole unverified race. It closes the crawl item so it is never proposed
  again. An edition a runner points at (saved, training target, a plan's race
  session, the race field, a race group) is refused: fix it in place
  (`docs/races.md`, "Catalogue date changes"). A contributor who saved their
  own junk entry counts too; that one goes through the SQL editor.
- A crawler **review** item added nothing, so both of its buttons only close
  the item, whatever race it was matched to. Add it by hand if it holds up,
  then "Mark as handled"; or reject it.
- The thank-you email to a contributor is still the `validate-contribution`
  skill; the in-app thanks happens by itself.

## Going live

1. Before merging, run `terraform apply` from a workstation on the branch
   (`infra/README.md`, "Admin panel site").
2. Merge. The migration, the function and the app deploy; the function refuses
   everyone until both secrets below are set.
3. Set the repo variable `ADMIN_DISTRIBUTION_ID` and re-run the Deploy workflow
   to publish the site.
4. Supabase Auth: add `https://admin.run.camboulive.solutions` to the redirect
   allow-list (Google sign-in returns there).
5. `node scripts/admin-totp-secret.mjs`, add the key it prints to your
   authenticator app, then `supabase secrets set ADMIN_TOTP_SECRET=<key>`. The
   key is shown once and stored nowhere else.
6. `supabase secrets set ADMIN_USER_ID=<your auth.users id>`. Set it last:
   with the code secret already in place there is no moment where the login
   alone opens the panel.

7. Captcha: Cloudflare → Turnstile → add a widget, mode Managed, hostname
   `run.camboulive.solutions` (the framed page's host, not the admin one). Put its
   site key in the repo variable `TURNSTILE_SITE_KEY`, its secret key in
   `supabase secrets set ADMIN_TURNSTILE_SECRET=<secret>`, and re-run the Deploy
   workflow. The site key alone turns nothing on for runners.

For local work, run `npm run dev` beside `npm run dev:admin` (the panel frames
port 5173) with Cloudflare's test keys (`docs/captcha.md`).

To add an admin, append their id to `ADMIN_USER_ID` (comma-separated) and give
them the authenticator key; it is one key for the panel, not one per person.
To shut the panel, unset `ADMIN_USER_ID`.

**If a sign-in mail is not yours:** unset `ADMIN_USER_ID` first. Then change
your password, sign out everywhere, replace `ADMIN_TOTP_SECRET` (step 5), and
set `ADMIN_USER_ID` again last. A lost phone is the same from "replace".

## Adding to it

A new action is a `case` in `admin/index.ts`, a parser in
`_shared/adminPanel.ts` and, for a write, one SQL function plus an `audit()`
call before it. Aggregates and catalogue data are in scope; anything that shows
a runner's text, address or email, or changes what an account can do, needs a
security review first.
