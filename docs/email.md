# News email and unsubscribing

Running Coach sends two kinds of mail, and they never share a path:

- **Account mail** (sign-in links, password resets, email change) goes through
  GoTrue on `mail.camboulive.solutions` (`infra/ses_sending.tf`,
  `docs/release.md`). It is transactional, has no unsubscribe, and must never
  carry an announcement.
- **News mail** (a new feature, sent rarely) is everything else. It leaves from
  its own SES identity, `news.camboulive.solutions`, with its own configuration
  set `runapp-news` (`infra/ses_news.tf`), so complaints about a campaign can't
  hurt the reputation that password resets depend on. A complaint or a bounce
  suppresses that address for news mail. The identity inherits the account's
  production access and only needs its DKIM records, which Terraform writes, to
  verify. Send as `Running Coach <hello@news.camboulive.solutions>`.

**There is no news sending credential yet.** The apply role may only create an
IAM user carrying the auth SMTP boundary (`run-app-ses-smtp-boundary`), which
allows sending from the auth identity alone, and it can't rewrite that boundary.
A news sender needs its own boundary (send from `news.` and `runapp-news`
only) plus a matching grant on the apply role: a security-reviewed change of
its own. For a one-off send, a key made by hand for a user under that boundary
works the same way the SMTP key does (`infra/README.md`).

## Consent

No opt-in for news mail was ever collected. A rare product-update email to
existing accounts relies on the existing-customer basis, which holds only if
**every message carries a working unsubscribe** and an opt-out is honoured
before the next send. So the sender must:

- skip every account whose `email_preferences.news_opt_out_at` is set,
- put the account's own unsubscribe link in the body **and** in the headers
  below,
- send nothing to an address that hard-bounced or complained.

## The unsubscribe link

`public.email_preferences` (service role only): one row per account, with a
random `unsubscribe_token` (a UUID, 122 random bits) and `news_opt_out_at`.
Deleting the account deletes the row (cascade).

The token is the whole capability. It reaches its own row and no other, so a
link can only unsubscribe the account it was sent to. It isn't derived from the
user id or the address, so it can't be guessed from either. There is no
"unsubscribe this address" form, which anyone could use against someone else.

- **Page**: `https://run.camboulive.solutions/unsubscribe/<token>`
  (`src/unsubscribe/PublicUnsubscribe.tsx`, branched in `main.tsx` before `App`).
  Opening it only **reads** the state, because mail scanners open links before
  the recipient does. Unsubscribing takes a tap. The page also offers
  "Subscribe again", the way back on. It loads no session, stores nothing and
  sends no analytics.
- **Function**: `email-unsubscribe` (`verify_jwt = false`), POST only. It takes
  the page's JSON `{t, action: status|unsubscribe|resubscribe}`, and also the
  **RFC 8058 one-click** POST that Gmail and Yahoo send from their own
  "Unsubscribe" button: form body `List-Unsubscribe=One-Click`, token in `?t=`.
  An unknown or malformed token answers `{state: "gone"}`. Repeating an opt-out
  keeps its first timestamp. Parsing is `_shared/emailPrefs.mjs`; the write is
  `email_news_preference()`.
- **Accepted:** whoever holds a link (say, a forwarded email) can also
  resubscribe that one account. It reaches nothing else, and the account's owner
  can unsubscribe again from any later email.

## Sending (service role)

Create the missing rows, then read each recipient with their token. Read the
list right before sending, not hours earlier, so a recent opt-out is honoured:

```sql
insert into public.email_preferences (user_id)
select id from auth.users on conflict (user_id) do nothing;

select u.email, ep.unsubscribe_token
from auth.users u join public.email_preferences ep on ep.user_id = u.id
where ep.news_opt_out_at is null and u.email is not null and u.email_confirmed_at is not null;
```

Each message carries:

```
List-Unsubscribe: <https://<project-ref>.supabase.co/functions/v1/email-unsubscribe?t=<token>>
List-Unsubscribe-Post: List-Unsubscribe=One-Click
```

plus the page link (`unsubscribeUrl` in `_shared/emailPrefs.mjs`) visibly in
the body. Both headers must be covered by the DKIM signature, which SES does
for headers set at send time.
