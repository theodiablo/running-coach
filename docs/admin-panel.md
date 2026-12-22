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

## Security model

The site is static files and holds no secret; the repository is public, so the
code is not the lock. The lock is the `admin` edge function
(`supabase/functions/admin/`), the panel's only door:

1. The token is verified (`auth.getUser`).
2. The user is in `ADMIN_USER_ID` (a function secret; one id or several). A
   secret, not a table: nothing running in the project can change it.
3. The session is `aal2`, and its last authenticator code is at most 12 hours
   old (`MAX_CODE_AGE_SEC`), whatever the token's own lifetime.
4. The action is one of a fixed list; each write is one SQL function with
   validated arguments. There is no generic passthrough.
5. A write is recorded in `admin_audit` before it runs.

Every other account gets the same 403. An admin's password-only session gets
`mfa_required`, which tells whoever holds that password the account is an
admin. The pure half
(`_shared/adminPanel.ts`) is tested in `src/utils/adminPanel.test.ts`.

What each piece is for:

- **A stolen app session** (the maintainer's own included) has never passed MFA
  and stops at step 3. The panel's session sits in the admin origin's storage,
  which the app's code cannot read.
- **A leaked password** gives an `aal1` session; adding or removing an
  authenticator needs `aal2` once one is enrolled.
- **Text written by strangers** (race names, crawler notes, report notes) is
  the panel's main risk: it exists to display it. It is rendered as text only,
  links are limited to `http(s)` (`safeHref`) and open with
  `rel="noopener noreferrer"`, and the site is served with a strict
  Content-Security-Policy (`infra/admin.tf`, repeated as a `<meta>` by the
  build): own scripts only, connections only to Supabase and `api.github.com`,
  no framing. No third-party script, analytics or error reporter runs on it.
- **Script running in the panel anyway** holds the admin account's own `aal2`
  session. The CSP limits its connections to Supabase Auth and the `admin`
  function (not the data API), so it can call the listed actions, and it can
  act on the admin account itself through Auth: add an authenticator, change
  the password. This is why the admin account should be a dedicated one (see
  "Going live"): it then has no runs or routes to read and no app to lose.
  A CSP does not stop a script from navigating the page elsewhere.
- **The audit trail** is append-only: `service_role` may insert and read
  `admin_audit`, never update, delete or truncate it. Every request checks that
  its session has a `session.start` row; the first one writes it and emails
  `MAINTAINER_EMAIL`, whatever action it calls, so a sign-in the maintainer did
  not make is heard about. A write's row is written before it runs, so a row
  is a change that was asked for, not proof it went through.
- **A row its owner can still edit**: an unverified race belongs to its
  contributor, who could swap its link between the queue loading and the click.
  Verify sends what was on screen and the SQL refuses a row that differs.
- **The deploy role** can write the admin bucket (it publishes the site) but is
  denied changes to the admin headers policy; PR previews use another role with
  no access to either.
- **CORS** names the admin origin only (plus `ADMIN_PANEL_DEV_ORIGIN` when that
  secret is set for local work), and a browser request from any other origin is
  refused before the gate. This is hygiene, not the boundary: step 1 to 3 are.
- **Signing out** of the panel ends that device's session only (`scope:
  "local"`); a global sign-out would also sign the phone out of the app.

The SQL side (`20261222140216_admin_panel.sql`): every function is `security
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
- **Reject** on an edition deletes that unverified edition, and its unverified
  race only when no other edition is left; on a race with no edition listed, the
  whole unverified race. It closes the crawl item so it is never proposed
  again. An edition a runner points at (saved, training target, a plan's race
  session, the race field, a race group) is refused: fix it in place
  (`docs/races.md`, "Catalogue date changes").
- A crawler **review** item added nothing. Add it by hand if it holds up, then
  "Mark as handled"; or reject it.
- The thank-you email to a contributor is still the `validate-contribution`
  skill; the in-app thanks happens by itself.

## Going live

Use a **dedicated admin account**, not your runner account. Two reasons: a
script that ever ran in the panel would hold that account's session (above),
and Supabase Auth ends an account's other password-only sessions each time an
authenticator code is verified, which would sign your phone out of the app at
every panel sign-in. (The second is GoTrue's documented behaviour, not yet
observed on this project.)

1. Run `terraform apply` from a workstation on the branch before merging
   (`infra/README.md`, "Admin panel site"), then set the repo variable
   `ADMIN_DISTRIBUTION_ID`.
2. Supabase Auth: add `https://admin.run.camboulive.solutions` to the redirect
   allow-list, and turn TOTP on (Authentication, Multi-Factor). TOTP is then
   open to every account through the API; the app has no code screen, so a
   runner who enrolled would be asked for `aal2` to change their email or
   password.
3. Create the admin account (email and a long unique password), then
   `supabase secrets set ADMIN_USER_ID=<its auth.users id>`. Unset, the door is
   closed to everyone. `admin-metrics` reads the same secret.
4. Straight away, sign in on the panel and enrol the authenticator. Until one
   is enrolled, the password alone could enrol one, so do not leave the gap.
   Check afterwards that the account has exactly one verified factor.

To add an admin, append their account's id to the secret (comma-separated) and
have them enrol at once. To shut the panel, unset the secret.

**If a sign-in mail is not yours, or the authenticator is lost:** unset
`ADMIN_USER_ID` first. Only then sign the account out everywhere, change its
password and replace the authenticator, and set the secret again last. Removing
the authenticator while the id is still listed reopens the gap in step 4.

## Adding to it

A new action is a `case` in `admin/index.ts`, a parser in
`_shared/adminPanel.ts` and, for a write, one SQL function plus an `audit()`
call before it. Aggregates and catalogue data are in scope; anything that shows
a runner's text, address or email, or changes what an account can do, needs a
security review first.
