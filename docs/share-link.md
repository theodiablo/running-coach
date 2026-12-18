# Share card: a card that leads somewhere (design, not built)

Status: design for review (2026-12-18). Two levels; **Level A is recommended
now**, Level B is written down so it can be picked up or rejected later
deliberately. Related: `docs/share-card.md` (the card), `docs/store-redirect.md`
(`/get`), `docs/link-source.md` (counting what a link brought), `docs/social.md`
("Growth review").

## The problem

The card image carries no address. The only link is in the share **text**
(`shareCard.shareText`, "Tracked with Running Coach. Get it at:
https://run.camboulive.solutions/get?src=share-<style>", `shareLink()` in
`src/share/shareImage.ts`), and many targets drop text that travels with an
image: Instagram and Facebook stories always, several chat apps on one platform
or the other. A card forwarded a second time (save image, send again) has lost
it for certain. So the share builder's output today names the app
("Running Coach" next to the brand mark) and nothing else: a viewer who wants
it has to search a store for a generic name.

What each style prints at the bottom today (`src/share/drawCard.ts`, card space
360 x 640, exported at `EXPORT_SCALE = 3`, so 1080 x 1920):

| Style | Bottom row |
| --- | --- |
| route | footer line at y 616, 11 px muted: `shareCard.footer` "Tracked with Running Coach", or `footerStores` "... · free on iPhone and Android" once `APP_STORE_URL` is set (`cardView.ts`); device tag right |
| number | brand mark + "Running Coach" at y 604; device tag right |
| week | brand mark + `shareCard.week.footer` "My plan, built by Running Coach" at y 615; device tag right |

## Level A: the address on the image (recommended)

### A1. Print one short address on every style

Every style gets **one address line**: `run.camboulive.solutions/get`, not
translated, drawn last on the card in the style's muted colour at 11 px
(fitted down to 9 px with `fitText`, never ellipsized: a cut address is worse
than none, so the layout reserves its width and the footer text and device tag
give way first).

- **Why `/get`, not the homepage.** `/get` already sends a phone to its own
  store and anything else to the web app (`routeScan`), and it is counted. The
  homepage on a phone is the sign-up form, one step further from an install.
- **Why no `src` on the printed address.** Nobody types `?src=share-route`.
  A typed visit arrives with no `src`, which `normalizeSrc` files as `none`.
  Flyers always carry their own `src` (`docs/store-redirect.md`, "Making a
  flyer code"), so after this ships the digest's `none` line in "Store link
  scans" is, in practice, people typing the address off a card. The digest
  label becomes "none (typed, mostly from share cards)". No new slug, no
  migration, no Terraform: the `/get` behaviour matches the bare path already.
- **Layout per style** (exact pixels settled against the snapshots):
  - route: the footer line moves up to y 600 and the address takes y 622; the
    device tag stays on the footer line.
  - number: the address goes under "Running Coach", left-aligned at the brand
    text's x, y 622, in `INK` at reduced alpha (the card is orange).
  - week: the footer moves up to y 604 and the address goes under it at
    y 624 (below that, story viewers' overlays start).
  - All three keep at least 12 px of bottom margin in card space. Instagram
    and WhatsApp stories overlay a reply bar on the bottom ~8% of a 9:16
    image; check by sharing a real export to both before merging, and move the
    whole bottom row up if the address sits under the bar.
- **`APP_STORE_ID` gating stays as is.** `footerStores` ("free on iPhone and
  Android") still waits for `APP_STORE_URL`, because TestFlight is not
  something to promise a stranger. The address is honest either way: `/get`
  sends an iPhone to TestFlight today and to the listing later, with no card
  change (`IOS_URL` in `_shared/storeRedirect.mjs`).
- **Nothing per run.** The address is the same string on every card, so the
  image says nothing new about the runner.

### A2. Make the existing caption link survive more often

What the code can still do for the text, cheaply:

- **Keep the URL last and on its own line.** Change the three locales'
  `shareText` to "Tracked with Running Coach.\n<url>". Several apps only
  autolink a URL that is separated by whitespace from preceding punctuation,
  and a caption truncated by a preview keeps the first line. No behaviour
  change otherwise.
- **"Copy link" after a hand-off.** Once a share lands (`"shared"`), the
  builder shows a secondary "Copy link" button that copies `shareLink(style)`
  (`navigator.clipboard`, the same fallback `shareText` uses). This is the
  path for Instagram's link sticker and for any app that dropped the caption:
  the runner adds it by hand. It counts nothing new (the visit is counted at
  `/get`). It is a button, not a nag: shown in the builder only, never a
  toast or a second sheet.
- Not done: sharing the link as a separate second share (two OS sheets in a
  row reads as a bug), and putting the URL into the web share's `url` field
  next to `files` (targets disagree on which one they keep, and some drop the
  file).

### A3. A QR code on the card: not worth it

Considered and rejected for now:

- **It can't be scanned where the card is seen.** A card is viewed on the
  phone that would have to scan it. Lens and Live Text can read a QR from a
  screenshot, but that is three steps more than reading a printed address.
- **It costs the card's design.** A scannable code at 1080 px needs about
  200 x 200 px of quiet area: a fifth of the width on a card whose bottom row
  is already full. It reads as an advert, and the card exists to be something
  a runner is proud to post.
- **If ever added**, it must encode the same constant per style
  (`/get?src=share-<style>`), never a run, user or share id, so a scan counts
  the style and nothing else; and it needs a QR encoder in the bundle (a small
  dependency or ~300 lines), checked against the iOS regex rule
  (`scripts/check-bundle-regex.mjs`).

### Level A: work and tests

One PR, about half a day:

1. `drawCard.ts`: an `addressLine(ctx, y, color)` helper, called by the three
   `draw*Card` functions; the constant lives next to `WEB_APP_ORIGIN`
   (`src/constants.ts`, `SHARE_ADDRESS = "run.camboulive.solutions/get"`), and
   a test pins it to `WEB_APP_ORIGIN`'s host.
2. `shareText` in en/fr/es on two lines (French `tu`, no em dash); "Copy link"
   button and its copy key in `ShareCardSheet`.
3. Tests: `drawCard.test.ts` asserts the address is drawn, whole, on every
   style at the narrowest font size with the longest device tag and footer;
   `shareImage.test.ts` for the two-line text; the builder test for "Copy
   link" appearing only after `"shared"`. UI snapshots change on purpose
   (`npm run ui:snapshots -- --compare`).
4. Docs: `docs/share-card.md` (bottom row, share text), `docs/store-redirect.md`
   (what `none` now means), `docs/product-metrics.md` (digest label).

No native change, so it ships to web at once and to the shells with the next
store release.

## Level B: a public page per shared run (not now)

A link such as `https://run.camboulive.solutions/c/<token>` that previews as
the card in a chat app and opens a page showing the card and the store
buttons. Written down in full so its price is visible.

### What it would and would not fix

It fixes the **link-only** share: a runner who sends the URL alone gets a rich
preview (the card) instead of the homepage preview. It does **not** fix the
problem above: when the image and the link go together, chat apps show the
image and rarely unfurl a link inside an image caption, and story apps still
drop the caption. So Level B is a second way to share (a link), not a repair
of the first; Level A is still needed.

### What serves the preview

Chat unfurlers don't run JavaScript, and the SPA hands one static
`index.html` to every path (`custom_error_response` in `infra/site.tf`), so
per-URL Open Graph tags need something that answers per URL:

| Option | Verdict |
| --- | --- |
| **Edge function behind a CloudFront behaviour** (the `/live-watch/*` pattern): behaviour `/c/*` → origin `supabase-functions` → function `c`, serving the HTML (`og:image`, `og:title`, `noindex`, `no-referrer`, the page) and `/c/<token>.png` | **Chosen if built.** One `ordered_cache_behavior` in `infra/site.tf` (a Terraform change applied on merge, CLAUDE.md), `CachingOptimized` keyed on the path, so no cookie or query reaches supabase.co; the function sends `s-maxage=300` on a found card and `no-store` on everything else, like `live-watch`. |
| CloudFront Function rewriting to a static file (the `/watch/*` pattern) | Not enough: `watch.html` works because every run link shares one generic preview. A per-card image needs a per-card answer. |
| Lambda@Edge | Rejected: a new IAM role and a regional deployment the apply role can't create, for what an edge function already does. |
| S3 objects per card (HTML + PNG written into the site bucket) | Rejected: the client would need write access to the deploy-owned bucket, and `deploy.yml`'s sync would have to learn not to delete them. |

### What is stored

- **The rendered PNG, and nothing else of the run.** It is the exact export
  the runner handed off: route already masked at start and finish
  (`routeShape`, offset circles), heart rate off unless they turned it on.
  Never the trace, the run, the route id or the plan. A page built from the
  run would have to re-implement the mask server-side and could drift from
  what the runner previewed.
- Table `share_pages (token text primary key, user_id uuid null references
  auth.users on delete set null, run_id text not null, style text check in
  ('route','number','week'), created_at, revoked_at)`; the image in a private
  Storage bucket `share-pages` at `<token>.png`, read only by the `c` function
  (service role). `token` is 128 random bits, base64url, minted on the phone,
  the shape pinned in one shared `.mjs` like `liveShare.mjs`.
- **Removed is a tombstone, never freed.** A removed page keeps its row with
  `revoked_at` (the image is deleted), because a freed token could be claimed
  again by anyone holding the old link, who would then own the URL the runner
  sent around (the live link's reasoning, `docs/live-sharing.md`, "One
  standing address").

### Writing it: one edge function, not a direct upload

`share-page-publish` (JWT) takes the PNG and the token, and checks: PNG magic
bytes, exactly 1080 x 1920, at most 2 MB, at most 20 pages per user per day.
Without it, any signed-in account could host arbitrary images on our domain
(phishing, worse), which is the largest new risk this feature brings. It writes
the row and the object, and answers one of `ok`, `limit`, `invalid`.

- **On the tap, never ahead of it.** The export is prepared before the tap
  (`docs/share-card.md`, "Speed"), but uploading it then would publish a card
  the runner never sent. So "Share link" mints the token, opens the OS sheet
  with the URL at once, and uploads in parallel. An unfurler that fetches
  before the upload lands caches a generic preview, so the sheet waits for the
  upload up to ~1.5 s before opening, then opens anyway.
- Offline or failed: the share falls back to the `/get` link and says
  nothing; no queue.

### What the page shows

Exactly the card, nothing more: the image with alt text from the card's own
words (style and figures, no place), "Made with Running Coach", and the store
and web buttons through `/get` (`src=card-page-<target>`, the watch page's
`to=` parameter, `docs/watch-cta.md`). No name, no date beyond the card's, no
map, no other run, no link to the live page. `noindex, nofollow`,
`Disallow: /c/` in `robots.txt`, `scrubUrl` redacts `/c/<token>`, and the
page is a `main.tsx` branch before `<App/>` like `/watch/` and `/join/`, folded
out of native builds. A dead or unknown token gets one uniform "This card is
no longer shared" page with the store buttons, whatever the reason.

### Deletion

- **Per card**: run detail shows "Shared as a link" with Remove (tombstones
  the row, deletes the image).
- **All at once**: Settings → Account, "Shared run cards (n)" with Remove all.
- **With the run**: `deleteRun` removes the run's pages (by `run_id`), best
  effort and retried on the next open, like other server-side cleanups.
- **Expiry**: 30 days after creation (proposed; the maintainer decides), by a
  scheduled purge that tombstones and deletes the image.
- **Account deletion**: `delete_my_account` cannot delete Storage objects, so
  the deletion path calls the purge for that user first; `user_id` is `set
  null` on delete so the tombstones outlive the account.
- **Not recallable**: a preview already rendered in a chat, and copies in
  unfurler caches (WhatsApp, iMessage, Slack keep their own). The removal
  sheet says "Previews already sent stay in those chats."

### Threat model

- **The link is a capability**: whoever holds it sees one image the runner
  chose to send. 128 bits defeats enumeration; nothing else is load-bearing.
- **The image may still say a lot**: a masked route of a run from home still
  shows the neighbourhood's shape. That is already true of the shared image;
  the page adds persistence and a URL, which expiry and removal bound.
- **Hosting abuse**, above: validation, size, a daily cap, and a "Report"
  link on the page writing `race_reports` (`reason = 'share_page'`).
- **No new cross-user read of runner data**: the function reads one object
  by token and nothing else. Still, it is a new public door: security review
  (opus) before merge, per CLAUDE.md's "two doors" rule, which this would
  widen to three.

### Privacy page text (`public/privacy.html`, new section)

"**Sharing a run card as a link.** If you choose *Share link*, we store the
card image you shared (and nothing else about the run) so the link can show
it. Anyone with the link can see that image. You can remove it at any time
from the run or from Settings → Account, and it is removed automatically after
30 days or when you delete the run or your account. Previews that chat apps
already made of it stay in those chats."

### Level B: work packages

1. Migration: `share_pages`, the bucket, RLS (owner select/insert, update of
   `revoked_at` only), service-role grants, purge function and schedule.
2. Edge functions `share-page-publish` and `c` (HTML + PNG, uniform answer,
   cache headers), with `deno.json` each.
3. Terraform: the `/c/*` behaviour; `robots.txt`.
4. Client: mint, publish, the builder's "Share link" button, run detail and
   Settings management, `deleteRun` and account-deletion hooks, the public
   page branch in `main.tsx`.
5. Copy in en/fr/es, privacy page, docs.
6. Security review and tests (function validation, uniform answers, tombstone
   reuse refused, purge, page shows nothing beyond the image).

About 5 to 8 days and a review round, against half a day for Level A.

## Recommendation

Build **Level A now** (A1 + A2; no QR). It fixes the actual failure (the
address is in the pixels, so it survives every app and every re-share), costs
one small PR, needs no migration, function or Terraform, and its typed visits
already show up in the digest. Revisit Level B only if, after Level A, runners
are seen sharing the link alone, or if `docs/link-source.md`'s counts show
share cards bringing people in and a richer landing would convert more of
them.
