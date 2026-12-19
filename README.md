# Running Coach 🏃

> A free, open-source training app I built because I got tired of being nagged to upgrade.

**[→ Try it live at run.camboulive.solutions](https://run.camboulive.solutions)**

---

## Why this exists

I recently got into running and started preparing for a race. I just wanted a simple app to:

- Build a training plan around my race date and goal time
- Log my runs and track my progress
- Not get pestered about going Premium every five minutes

Spoiler: every app I tried failed the last point. Strava, I'm looking at you.

So I did what any reasonable person would do — I spent a weekend vibe-coding my own.

If you're in the same boat, **[sign up and give it a go](https://run.camboulive.solutions)** — it's free, no premium tier, no upsells. Ever.

You can also fork it, run your own copy, or suggest features. All feedback is welcome!

---

## Design philosophy: boring is good

The app is intentionally **100% static and serverless**:

- The entire thing is a React SPA that compiles to a handful of static files, deployed on S3 + CloudFront.
- Auth and per-user data (runs, plan, settings) are handled by [Supabase](https://supabase.com) — no custom backend, no server to patch.
- This keeps the attack surface tiny, the maintenance burden near zero, and the hosting cost close to nothing.

---

## Tech stack

- **React 19 + Vite** — the SPA itself
- **Tailwind CSS** — styling
- **Supabase** — auth + a single JSONB row per user for all app state
- **S3 + CloudFront** — hosting, deployed via GitHub Actions on every push to `main`

---

## Running your own copy

Want to fork this and make it yours? Here's everything you need.

### Prerequisites

- **Node 22.22.2+** — what CI runs; on newer lines `jsdom` needs 24.15+ or 26+
- A free **[Supabase](https://supabase.com)** account (the free tier is plenty)

### 1. Create a Supabase project

Go to [supabase.com](https://supabase.com), create a new project, then grab your
**Project URL** and **anon (public) key** from *Settings → API*.

### 2. Set up the database schema

In your Supabase project, open the **SQL Editor** and run **every** migration
file from `supabase/migrations/` in filename (timestamp) order — the list grows
over time, so don't rely on a snapshot of it. Highlights of what they set up:
the core schema + RLS (`init_schema`), GPS route traces (`run_routes`), the app
version gate for the in-app update prompt (`app_config`, plus the iOS columns
in `app_config_ios`), the shared races catalogue, and the AI-coach tables.

Alternatively, if you have the [Supabase CLI](https://supabase.com/docs/guides/cli)
and Docker installed, you can run a full local stack:

```sh
supabase start        # spins up a local Postgres + Auth + Studio
supabase db push      # applies migrations
```

### 3. Point the app at your Supabase project

Set your Supabase URL and anon key as Vite environment variables. For local
development, put them in `.env.local`; CI builds derive the URL from the repo
variable `SUPABASE_PROJECT_REF`.

```sh
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key-here
```

### 4. Run it

```sh
npm install
npm run dev
```

That's it — the app is fully self-contained once it talks to your own Supabase project.

### 5. Deploy (optional)

Pushes to `main` trigger `.github/workflows/deploy.yml`, which builds the app and
syncs `dist/` to an S3 bucket behind a CloudFront distribution. Set these
**repository secrets** in your fork (*Settings → Secrets and variables → Actions*):

| Secret | Value |
|--------|-------|
| `AWS_REGION` | e.g. `eu-west-3` |
| `AWS_DEPLOY_ROLE_ARN` | IAM role ARN assumable via OIDC from GitHub Actions |
| `S3_BUCKET_NAME` | target S3 bucket (serve as a static website or via CloudFront) |
| `CLOUDFRONT_DISTRIBUTION_ID` | distribution to invalidate after each deploy |
| `VITE_MAPTILER_KEY` | *(optional)* MapTiler key for the map basemap on GPS-tracked runs — see [Maps](#maps). Omit it and the app still records runs, just without tiles. |
| `VITE_POSTHOG_KEY` | *(optional)* PostHog project API key for analytics + crash reporting — see [docs/telemetry.md](docs/telemetry.md). Omit it and the app sends no telemetry at all. |
| `VITE_REVENUECAT_KEY_ANDROID` / `VITE_REVENUECAT_KEY_IOS` | *(optional, native builds only)* RevenueCat public SDK keys (one per store app). Omit them and the apps have no purchase flow; the web build never uses them. |

The workflow uses GitHub's OIDC provider to assume the IAM role — no long-lived
AWS credentials stored in GitHub. The role needs S3 write access and these
CloudFront permissions: `CreateInvalidation`, `ListResponseHeadersPolicies`,
`CreateResponseHeadersPolicy`, `GetResponseHeadersPolicy`,
`UpdateResponseHeadersPolicy`, `GetDistributionConfig`, `UpdateDistribution`.

---

## Local development commands

```sh
npm install           # install dependencies (run first after cloning)
npm run dev           # start the Vite dev server
npm test              # run the Vitest suite once
npm run test:watch    # watch mode
npm run lint          # ESLint
npm run build         # production build → dist/
npm run preview       # preview the production build locally
```

---

## Mobile apps (background GPS tracking)

The web app records runs only while the screen is on — browsers can't track in the
background. The **Android and iOS apps** wrap the same web build in
[Capacitor](https://capacitorjs.com) shells and swap the GPS source for a native
background-location plugin, so a run keeps recording with the screen off or the app
backgrounded. The UI, save path, and `run_routes` storage are reused unchanged; the
web app is unaffected (a single bundle serves all — `Capacitor.isNativePlatform()`
is `false` in the browser).

**Build Android locally** (needs Android Studio / the Android SDK + JDK 21):

```sh
npm install
npm run build              # → dist/
npx cap sync android       # copy web assets + native plugins into android/
npx cap open android       # open in Android Studio, run on a device/emulator
```

**Build iOS locally** (needs a Mac with Xcode 26+; the project is SPM-based — no
CocoaPods):

```sh
npm install
npm run build              # → dist/
npx cap sync ios           # copy web assets + rewrite CapApp-SPM/Package.swift
npx cap open ios           # open in Xcode, run on a device/simulator
```

Debug builds need no signing. Store releases are built by
`.github/workflows/release.yml` (manual or on a `v*` tag), which builds the web
bundle once and ships **both stores in parallel**:

- **Android** needs repository secrets `ANDROID_KEYSTORE_BASE64`,
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, and
  `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` (a Play Developer API service-account JSON
  key; grant the account "Release to testing tracks" in Play Console → Users &
  permissions) for the Play upload (internal track — bump the step's `track` to
  `production` to ship to users).
- **iOS** needs an App Store Connect API key as secrets `ASC_API_KEY_P8_BASE64`,
  `ASC_API_KEY_ID`, `ASC_API_ISSUER_ID`, plus the `APPLE_TEAM_ID` repo variable;
  signing is cloud-managed (`-allowProvisioningUpdates`) and the build lands in
  TestFlight. The key's role must be **Admin**: automatic provisioning
  creates/refreshes certificates and profiles, which App Manager keys aren't
  allowed to do (Apple gates certificate access to Admin / Account Holder).

The two store jobs are independent — one failing never blocks the other; re-run
just the failed job and it uploads with a fresh build number.

### Versioning, releases and installing a build

A release is a `v*` tag (or **Actions → "Release mobile apps" → Run workflow**,
which works from a phone); version names and build numbers are derived at build
time, never hand-edited. The in-app update prompt follows the `app_config` row,
promoted by hand with **Actions → "Publish app version"** once a store publishes.
Cutting a release, build numbers, the update gate, sideloading a PR's debug APK
and the one-time dashboard configuration (Supabase redirect allow-list, MapTiler
origins, Play Console declarations) are all in [`docs/release.md`](docs/release.md).

## Maps

Run tracking draws the route on [MapTiler](https://www.maptiler.com/) tiles, keyed
by the `VITE_MAPTILER_KEY` build-time variable (CI: a repository secret read by
`deploy.yml` and `deploy-pr.yml`; local: a gitignored `.env.local`). Without a key
the run still records, only the basemap is missing. The key is inlined into the
public bundle, so it must be origin-restricted in the MapTiler dashboard. Style
choice, the free-plan limits and the Android `https://localhost` origin are in
[`docs/live-tracking.md`](docs/live-tracking.md) ("Map basemap (MapTiler)").


## Security

- A Content-Security-Policy is set in `index.html` as defence-in-depth.
- `.github/workflows/security.yml` runs Semgrep on every PR and push to `main`.
- The MapTiler key (`VITE_MAPTILER_KEY`) is inlined into the public bundle, so it
  must be **origin-restricted in the MapTiler dashboard** to your domain(s) — see
  [Maps](#maps). No default key ships in the source.
- Password policy lives in `supabase/config.toml` for local dev; the live project's
  policy must be set in the Supabase dashboard.

---

## Your data

When you sign up, the app stores (in your own RLS-isolated rows):

- Your email address (for login)
- Your runs (date, distance, duration, HR, effort, notes) and GPS routes
- Your training plan and race settings
- Your name, if you enter one during onboarding

No ads, ever. I will never sell your data or use it for anything other than running the app.

**Analytics & crash reporting.** If the app is built with a PostHog key
(`VITE_POSTHOG_KEY`), it can send a small set of product-usage events (e.g. a run
was logged, a plan generated) and crash reports — processed by
[PostHog](https://posthog.com) (EU hosting) as a sub-processor, to help fix bugs
and see what's used. It does **not** send your run contents, routes, notes, or
HR. This is **opt-in**: nothing is collected until you accept the consent banner
shown on first visit — decline and it stays fully off. You can change your mind
any time in **Settings → Privacy** (the choice is remembered per device). On the
Android app, every crash also asks before it's sent. Builds without the key send
nothing at all.

The app is open source — you can read exactly what gets stored in
`supabase/migrations/` and `src/db.ts`, and exactly what telemetry is sent in
`src/telemetry/`.

The workflow uses GitHub's OIDC provider to assume an AWS IAM role
(`aws-actions/configure-aws-credentials`) — no long-lived AWS keys stored in
GitHub.

### PR previews

`.github/workflows/deploy-pr.yml` deploys a preview for each pull request to its
own prefix in the same bucket — `s3://<bucket>/pr/<number>/`, served at
`https://run.camboulive.solutions/pr/<number>/index.html` — and removes it when
the PR is closed. The deployed URL is posted (and kept up to date) as a PR
comment. (CloudFront only resolves a default root object at `/`, so previews
link straight to `index.html`.)

Every PR gets one regardless of its base branch, so a stacked PR (based on
another PR's branch rather than `main`) is previewable too — each one has its
own `/pr/<number>/` prefix, so a whole stack can be open at once.

Only the **code owners** listed in `.github/CODEOWNERS` trigger a preview: the
job is gated on the PR author having write access (`OWNER`/`MEMBER`/
`COLLABORATOR`), and because the workflow uses `pull_request` (not
`pull_request_target`), fork PRs cannot assume any AWS role. Previews use their
own OIDC role, which can only write under `pr/` and invalidate the cache; the
production deploy role is trusted from `main` alone.

---

## License

[MIT](LICENSE) — do whatever you want with it, just keep the copyright notice and give a shoutout to the original project if you reuse it.
