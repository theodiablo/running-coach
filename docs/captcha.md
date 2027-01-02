# Captcha on email sign-in, sign-up and password reset

**Built, and off.** First app version that supports it: **2.2.0** (release it with
`bump: minor`; if it went out under another number, correct it here:
`git tag --contains <merge commit> | sort -V | head -1`). Installed apps older than
that cannot sign in, sign up or reset by email while it is on, so raise the
minimum version first (below).

Google and Apple are never affected: GoTrue checks no captcha on the OAuth
exchange (`pkce`), the iOS sheet (`id_token`) or a session refresh. Nobody
already signed in notices anything.

## How it works

- **Supabase's switch is the only switch.** `useCaptcha` (`src/captcha/`) sends
  the request without a token; only when the server answers `captcha_failed` does
  it run a check and send again. With the switch off the app behaves as if this
  did not exist, and GoTrue ignores a token it did not ask for.
- **The check runs on its own page, `captcha.html`, in a frame.** Turnstile needs
  a real web page and the iOS shell's origin is `capacitor://localhost`, so both
  apps frame `https://run.camboulive.solutions/captcha.html`. The password page
  never runs Cloudflare's script (its CSP stays `script-src 'self'`), the site key
  is not baked into the apps, and a fix to the page needs no store release.
- **Installed apps meet whatever page is live**, so `src/captcha/protocol.ts` only
  ever gains fields, and `/captcha.html` never moves.
- **That path is served without the security headers** (`infra/site.tf`,
  `infra/previews.tf`): `X-Frame-Options: DENY` would blank it. The page answers
  only our own site and the two shell origins (`isAllowedParent`).
- **On Android the framed page can't reach the native plugins** only because of our
  `@capacitor/android` patch (`docs/live-tracking.md`, "npm dependency patches"):
  never turn this on for a build without it. Third-party cookies are allowed in the
  WebView (`MainActivity`) because Turnstile asks for them.
- While a check runs the form is held, and **Cancel** is the way out.
- A token works once, for 5 minutes, so each request runs its own check.

The admin panel uses the same page for a check of its own, always on and
verified by the `admin` function (`docs/admin-panel.md`). It shares the site key,
so `TURNSTILE_SITE_KEY` may be set while this switch is off.

## When to turn it on

Any of these from the daily scan (`docs/monitoring.md`): `auth-burst` on
`user_confirmation_requested` well above real signups, `auth-failed` `per-ip` on
several days, or auth mail nearing the hourly cap (`docs/capacity.md`).

## Turning it on

1. Cloudflare → Turnstile → add a widget, mode **Managed**, hostname
   `run.camboulive.solutions` (`previews.camboulive.solutions` too, to try it on a
   PR preview). No `localhost`: the page is always ours.
2. Put the **site key** in the repo variable `TURNSTILE_SITE_KEY` and redeploy the
   web ("Deploy to S3 / CloudFront" on `main`). Check
   `curl -I https://run.camboulive.solutions/captcha.html` answers 200 with no
   `X-Frame-Options`; if it has one, `terraform.yml` has not applied. The page is
   empty either way, so step 4 is the first real test of the key.
3. Add Cloudflare to `public/privacy.html` and the stores' data declarations.
4. Rehearse: Supabase → Authentication → Bot and Abuse Protection → enable
   captcha, provider Turnstile, **secret key**. At a quiet hour, sign out, then
   sign in, create an account and ask for a reset by email, on the web, on Android
   and on an iPhone (a TestFlight tester) with 2.2.0 or later, then switch it off
   again. Older apps can't use email sign-in meanwhile.
5. Promote 2.2.0 or later to production in both stores (`/promote`), publish it
   (`/promote publish`), then raise the floor: `app_config.min_supported_version` **and**
   `min_supported_version_ios` to 2.2.0. On iOS that locks out phones stuck on
   iOS 15: read the warning in `docs/release.md` ("Build numbers & the update
   gate") first.
6. Enable it again in Supabase, for good.

Expect `auth-failed` in the daily scan to rise once it is on: the first password
sign-in of each visit is refused with a 400 before its check runs, and counts as a
failure. Raise that threshold in `scripts/log-scan-abuse.sql` then.

**Turning it off** is the Supabase switch alone; no deploy, no release.

If Cloudflare is down or blocked, email sign-in fails with "the security check
didn't go through"; Google and Apple still work. Store reviewers sign in by
email: after enabling, check the review account gets through.

## Trying it before production

Cloudflare's test site keys work on any host: `1x00000000000000000000AA` always
passes, `2x00000000000000000000AB` fails, `3x00000000000000000000FF` asks for a tap
(secret `1x0000000000000000000000000000000AA`). Set one as
`VITE_TURNSTILE_SITE_KEY` for `npm run dev`. The server side needs a hosted
Supabase project with captcha on: the CSP in `index.html` only lets the app talk to
`*.supabase.co`, so a local stack can't be used as is.
