# Authentication and auth mail

Sign-in, deep-link callbacks, auth errors, email change and the mail they
depend on. The one-line rules are in `CLAUDE.md`; the full invariants live here.
Sign in with Apple's setup and token-revocation detail is in `docs/release.md`
("Sign in with Apple"). News mail and consent: `docs/email.md`.

## Auth callbacks

**Auth callbacks:** every native deep link is classified by the pure
`classifyAuthUrl` (`src/utils/authCallback.ts`) before App acts on it — Polar
return first (its `?code=` is not a Supabase code), then provider error, then
password recovery, then email-change OTP (`?token_hash=&type=`, which needs
`verifyOtp`, not the PKCE exchange), then `?code=`, then GoTrue's bare
`?message=` notice. Params are read from the query *and* the fragment.
**Recovery outranks `?code=`**: exchanged as an ordinary sign-in it drops the
user into the app with no way to set the password they came to replace, so
`App.tsx` renders `ResetPasswordScreen` over everything — before the store,
which it doesn't need and must not wait on — until a new password is saved. A recovery link must be redeemed into *its own* session (token_hash or code)
or fail — never fall through to whatever session the device already holds, which
is another account's. A session in the fragment (`#access_token=`, the implicit
flow a dashboard-sent reset uses) is never adopted: anyone can craft one, and
`setSession` on it would swap the device onto the sender's account. Send a reset
from the app's own "Forgot your password?" instead.
A web `?code=&type=recovery` is redeemed only if this browser held a PKCE verifier at boot (`hadPkceVerifierAtBoot`, read before `createClient`); with none, `initialize()` exchanges nothing and `getSession()` would return the account already signed in, so it fails. Any `access_token=`/`refresh_token=` fragment is stripped from the address bar on web boot (auth-js never consumes it under PKCE). Add new callback shapes there, with a
test, not as another branch in `App.tsx`. **Every branch must end in visible
feedback**: a signed-in user never sees `LoginScreen`, so an auth failure
reported there is invisible — emit `AUTH_NOTICE_EVENT` (toasted by
`RunningCoach`) instead. `profiles` has no email column — the account email
lives only in `auth.users`; read it from the auth session (`user.email`),
and admin SQL joins `auth.users` for address lookups.

## Never print a GoTrue error verbatim

**Never print a GoTrue error verbatim.** `authErrorMessage`
(`src/utils/authErrors.ts`) is the one map from a Supabase auth error to a
copy key AND a tone: a mailer cooldown is `info` amber ("we already sent it,
ask again in 52s"), never error red, which reads as "it failed" and sends the
user back to the button. Unmapped errors keep the server's own message — don't
trade a specific one for something vaguer. A successful send must also leave
nothing to press again (`LoginScreen` swaps the form for "check your inbox"),
or the user presses it into a run of 429s.

## The login screen: one form

**The login screen has one form, and it never asks the user to classify
themselves.** No sign-in/sign-up tabs: `Continue` tries to sign in, and the
one error that can't be told apart from the outside (`invalid_credentials`
answers identically for "no account" and "wrong password" — anything that told
them apart would be an account-enumeration oracle) opens a fork offering both
ways out with the typed credentials carried over. `intent` picks the copy and
which call goes first; it is not a mode the user sets. A `signUp` 200 is not
proof a mail went out: an existing address gets a decoy user with
`identities: []` and no email, which routes to the "already has an account"
fork, never "check your inbox". Reset copy never claims
an email was sent, for the same enumeration reason.

Every email request here goes through `withCaptcha`, a no-op until Supabase asks for
a captcha: `docs/captcha.md`.

## Google and Apple

**Google and Apple sit side by side above the form**, on every platform, and
Apple is not optional: it is what satisfies App Store guideline 4.8. iOS gets
the native sheet (`src/auth/appleSignIn.ts`), everything else the browser
flow. An Apple grant is stored so account deletion can revoke it
(`apple-auth`, 5.1.1(v)); setup and the nonce rule: `docs/release.md`.

## Email change

**Email change is one link + one notification, decided by server truth.**
`double_confirm_changes` is **off**, so the confirmation goes to the new
address only and the `email_changed` notification tells the old one — keep
that notification on, it's the only guard against a silent takeover. The
redirect can't tell you where the change stands (the link opens in the new
inbox, usually another device, where its `?code=` is unexchangeable even
though the change landed), so always `refreshSession` and let `user.new_email`
decide what to say — `settleEmailChange` in `App.tsx`. Auth email templates
are project config, not migrations: `supabase/templates/*.html` is the source
of truth, synced to the hosted project by hand (see "Supabase Auth email templates" below). Auth mail
leaves through **our own SES identity** (`mail.camboulive.solutions`, its DNS
records included, in `infra/ses_sending.tf`), never Supabase's built-in SMTP — that one is capped
at 2 emails/hour *project-wide* and its 429 is what the mailer-cooldown copy
above exists for. News mail leaves from its own identity
(`news.camboulive.solutions`, `infra/ses_news.tf`) and never goes through
GoTrue, whose mailer is transactional-only (`docs/email.md`).

## Supabase Auth email (SES SMTP)

**Supabase's built-in SMTP sends 2 emails per hour, project-wide.** It is a
development convenience, not a mail service — the cap is not per user, so on the
free plan two password resets in an hour is the whole allowance and everyone
else gets a 429 (`authErrorMessage` renders it as the amber cooldown). The fix
is not a paid plan: **it is our own SMTP**, which is free-plan-compatible and
also what makes the limit configurable.

Sending goes through SES on a dedicated identity, `mail.camboulive.solutions`
(`infra/ses_sending.tf`), separate from the apex — which receives inbound mail
and sends the contribution notifier, and which any future marketing sending
would otherwise share. **Auth mail gets its own reputation on purpose**: a
campaign's complaint rate must never be able to take password resets down with
it. News mail has its own identity, `news.camboulive.solutions` (`docs/email.md`);
it never goes through GoTrue, whose mailer is for user-triggered transactional
links only.

**Check the account is out of the SES sandbox before pointing Supabase at it.**
Production access is granted per AWS account and region, not per domain, so it
covers `eu-west-1` as a whole; in the sandbox SES delivers only to verified
addresses at 200/day, and every real signup fails silently. Console → SES →
Account dashboard says which.

### Setting it up

1. **`terraform apply` from a workstation, from the branch, BEFORE merging.**
   A change that widens the CI policy cannot be applied by CI itself
   (`infra/README.md`), and applying first leaves the merge with nothing to do
   — the workflow skips apply on a zero-change plan, so `main` stays green.
   Merging first gets a half-applied plan and a red default branch. Until that
   apply runs, the PR's own `terraform` check is red too: the Route 53 zone
   lookup needs a read the deployed plan role does not have yet
   (`infra/README.md`).
2. Wait for verification. The same apply writes the DNS records (DKIM CNAMEs,
   MAIL FROM MX and SPF, DMARC and the `_report._dmarc` record authorising its
   off-domain `rua` mailbox) into Route 53, so there is nothing to copy — but
   SES will not send until it sees them, usually minutes. SES → Verified
   identities → `mail.camboulive.solutions` says **Verified** when it is ready;
   configure Supabase before that and every auth email fails.
3. Dashboard → Authentication → Emails → **SMTP Settings**:
   host `email-smtp.eu-west-1.amazonaws.com`, port 587, sender
   `noreply@mail.camboulive.solutions`, username/password from a hand-made
   access key on `run-app-ses-smtp-auth` (`infra/README.md`, "Rotating the SMTP
   credentials": the password is the secret run through the SES SigV4
   transform, which `infra/ses-smtp-password.py` computes; the raw secret will
   not authenticate). Terraform no longer holds the key, so its secret never
   reaches state.
4. Dashboard → Authentication → **Rate Limits** → "Emails sent per hour". With
   custom SMTP the default becomes 30/hour and the field unlocks; raise it to
   whatever the signup volume needs (current values: `docs/capacity.md`). `[auth.rate_limit] email_sent` in
   `supabase/config.toml` is the **local stack only** and does not drive the
   hosted project — same manual-sync rule as the templates below.
5. Send a real password reset and check the headers: `dkim=pass` and
   `spf=pass` both aligned to `mail.camboulive.solutions`.

**When auth mail stops sending, the auth logs name the cause verbatim** —
Supabase → Logs → Auth, `/recover` or `/signup` at status 500. The client only
ever shows `authErrors.emailSendFailed` (GoTrue reports every mailer failure as
one `unexpected_failure`), so the log is the only place the reason exists. A 554
"Access denied" naming a resource ARN is an IAM gap in the SMTP user, not a
verification or sandbox problem: SES authorises a send against the identity
**and** the identity's default configuration set, so both belong in
`data.aws_iam_policy_document.ses_smtp_auth` — which is the boundary as well as
the grant, and editing it is a local apply (`infra/README.md`).

Rotating the credentials is `terraform taint aws_iam_access_key.ses_smtp_auth`
plus a new apply, then pasting the new pair into the dashboard. Nothing reads
them automatically.

## Supabase Auth email templates (manual sync)

The transactional emails Supabase Auth sends (confirm signup, reset password,
**change email address**) are **project configuration, not migrations** — no
workflow, migration or MCP tool deploys them. Source of truth lives in
`supabase/templates/*.html`, wired into `supabase/config.toml` under
`[auth.email.template.*]` / `[auth.email.notification.*]`, which is what
`supabase start` uses locally. The two sections resolve `content_path` from
**different bases** — `[template]` from the directory the CLI runs in (the repo
root, so `./supabase/templates/x.html`), `[notification]` from the config file's
own directory (so `./templates/x.html`). Copying one convention onto the other
breaks *every* CLI command that loads the config, including the release
workflow's version-staging step, which runs after the stores are published;
`src/supabaseConfig.test.ts` fails CI on a path that doesn't resolve. The hosted
project reads only what's in
**Dashboard → Authentication → Emails**, so after changing a template file,
paste the same body (and subject) into the matching dashboard template — and
flip the matching toggle where one exists. Nothing warns you if you forget: the
change simply never reaches a real user.

### The email-change pair

Two templates, and the settings they depend on, must move together:

| File | Dashboard template | Sent to |
|---|---|---|
| `email_change.html` | Change Email Address | the **new** address — the confirmation link |
| `email_changed_notification.html` | Email Changed Notification (needs its toggle **on**) | the previous address — after the fact, no link |

This shape is deliberate. **Secure email change (`double_confirm_changes`) is
OFF**: with it on, GoTrue sends the *same* `email_change` template to both
addresses with a different one-time link in each and cannot tell the template
which recipient it is rendering for, so a user gets two identical-looking mails
and the change lands only after both links — which reads as "why two emails, and
why did clicking one do nothing?". The `email_changed` notification restores the
security property that removed (the old address still hears about the change)
without adding a second thing to act on.

If you ever turn `double_confirm_changes` back on, `email_change.html` and the
app copy in `src/i18n/locales/*/settings.json` (`emailConfirmNote`,
`emailPending`) both become wrong — they name a single inbox. Test any change by
running the real flow: Settings → Account → Change, open the link in the new
inbox, and confirm the notification arrives at the old one.

### The password-reset pair

| File | Dashboard template | Sent to |
|---|---|---|
| `recovery.html` | Reset Password | the account's address — the link that opens the new-password screen |
| — (stock copy) | Password Changed Notification (needs its toggle **on**) | the account's address — after the fact, no link |

`recovery.html` builds its own link rather than using `{{ .ConfirmationURL }}`:
GoTrue's redirect through `/verify` can land as a bare `?code=`, which
`classifyAuthUrl` would otherwise have to read as an ordinary sign-in — dropping
the user into the app with no way to set the password they came to replace. The
`?token_hash=&type=recovery` shape it sends instead is unambiguous on the web
and on the native deep link alike. The app still recognises the stock shapes
(`?code=&type=recovery`, and supabase-js's `PASSWORD_RECOVERY` event), so a
dashboard still on the default template degrades rather than breaking — but it
degrades to a shape whose classification depends on which flow GoTrue picked,
so keep the two in sync.

Test a change by running the real flow: **Forgot your password?** on the login
screen, open the link on a *different* device from the one that asked (the
common case, and the one where a PKCE `?code=` is unexchangeable), set a new
password, and confirm the notification arrives.
