# Share card: a card that leads somewhere (Level A built, Level B designed, not built)

Status: **Level A is built** (2026-12-18: the address on every card, the caption
link on its own line, Copy link after a share; see `docs/share-card.md`). Level B
is written down so it can be picked up or rejected later deliberately. Related: `docs/share-card.md` (the card), `docs/store-redirect.md`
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

## Level A: the address on the image (built)

Every style prints `run.camboulive.solutions/get` (`SHARE_ADDRESS`, pinned to
`WEB_APP_ORIGIN`'s host by a test) on its own line at y 622: untranslated, no
`src` (a typed visit files as `none` in "Store link scans", so `none` is now
mostly people typing the address off a card), nothing per run, drawn whole
(shrunk, never clipped). The caption is the text line, then the `/get?src=share-<style>`
link alone on the next line, and a secondary **Copy link** button appears in the
builder after a successful `"shared"` hand-off. Layout and wording:
`docs/share-card.md`. Tests: `drawCard.test.ts` (address on every style, below
and clear of the cheers pill and footer, en/fr/es), `shareImage.test.ts`
(two-line text), `ShareCardSheet.test.tsx` (Copy link). Not done from this
design: the digest label change (the `none` line is not relabelled) and the
`docs/product-metrics.md` note. Unverified: the reply-bar check on a real
Instagram or WhatsApp story; the address sits at y 600+ of 640, inside the
bottom ~8%.

A QR code was considered and rejected: it cannot be scanned where the card is
seen and costs the card's design. If ever added it must encode the per-style
constant only, and the encoder must pass `scripts/check-bundle-regex.mjs`.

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

Level A is built (A1 + A2; no QR). It fixes the actual failure (the
address is in the pixels, so it survives every app and every re-share), costs
one small PR, needs no migration, function or Terraform, and its typed visits
already show up in the digest. Revisit Level B only if, after Level A, runners
are seen sharing the link alone, or if `docs/link-source.md`'s counts show
share cards bringing people in and a richer landing would convert more of
them.
