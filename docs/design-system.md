# Design system

One dark UI, one set of names for its colours, type steps, radii and building
blocks. Tokens live in the single `@theme` block in `src/index.css`;
primitives live in `src/components/ui/`. Tailwind v4 generates a utility per
token, so a token is used like any palette class (`bg-surface`, `text-fg-muted`,
`border-accent/25`).

## Colour tokens

Every token is an exact alias of a Tailwind palette colour, so swapping a raw
class for its token is pixel-neutral. Tints and borders use opacity modifiers
(`bg-warn/10`, `border-ok/30`), never a token of their own.

| Role | Tokens |
|---|---|
| Surfaces | `page` slate-900, `surface` slate-800 (cards, sheets), `raised` slate-700 (secondary buttons, wells), `raised-hover` slate-600 |
| Lines | `line-subtle` slate-800, `line` slate-700, `line-strong` slate-600, `line-hover` slate-500 |
| Text | `fg` white, `fg-strong` slate-100, `fg-soft` slate-200, `fg-subtle` slate-300, `fg-muted` slate-400, `fg-faint` slate-500, `fg-dim` slate-600 (placeholders, chevrons, the past); `on-accent` slate-900 (dark text on a bright fill); `scrim` black (overlays, with an opacity); `backdrop` slate-950 (behind a card, story or celebration) |
| Accent | `accent` orange-500 (fills), `accent-strong` orange-600 (hover), `accent-stronger` orange-700 (initials avatars), `accent-fg` orange-400 (text), `accent-fg-soft` orange-300, `accent-fg-pale` orange-200 |
| Status | `ok`/`ok-bright`/`ok-fg`/`ok-fg-pale` emerald 500/400/300/200, `ok-strong` emerald-600, `warn`/`warn-bright`/`warn-fg`/`warn-fg-pale` amber 500/400/300/200, `danger`/`danger-fg`/`danger-fg-soft`/`danger-fg-pale` red 500/400/300/200, `danger-strong`/`danger-stronger` red 600/700, `info`/`info-bright`/`info-fg`/`info-fg-pale` sky 500/400/300/200 |
| Stretching | `stretch`/`stretch-bright`/`stretch-fg`/`stretch-fg-pale` teal 500/400/300/200 |
| Session types | `type-<easy\|tempo\|intervals\|long\|race\|walk\|other>` the 400 (text, dots, bars); `-tint` the 500 under a tinted card. Emerald, yellow, orange, sky, red, cyan, violet. Categorical, never status: a race is not `danger` |
| Plan phase | `phase-build` yellow-400, `phase-build-tint` yellow-500. The other phases borrow status tokens |
| Brand | `ink` #0b1220, `navy` #111c33, `navy-raised` #152238 (public watch pages, coach history) |

The base status token (500) is for fills, tints and borders; the `-fg` token is
for text on the dark background; `-bright` (400) is for icons, dots and
emphasised words; `-pale` is text inside a tinted notice. Missed-session copy is `warn`, never `danger`
(the anti-streak stance in CLAUDE.md).

A raw palette class (`bg-slate-800`) fails lint (`local/no-raw-palette`). Use
the nearest token; add one only for a role no token covers, and put it in the
gallery. `src/marketing/` (its own palette) is out of scope, and the two developer logs
(`TrackDiagLog`, `WatchSyncLog`) carry a file-level disable. `white`/`black` utilities stay
allowed for switch thumbs, spinners and brand buttons. Merging two shades is a
visible design change, so it gets a screenshot review.

Tailwind orders utilities of the same property by name, so a rename can change
which of two conflicting classes on one element wins. A swap PR checks that no
conflicting pair is reordered on a shared element, not just the screenshots.

## Type scale

Tailwind's steps (`text-xs` 12px, `sm` 14, `base` 16, `lg` 18, ...) plus one:
`text-2xs` = 11px, the floor. It sets no line-height of its own, so it inherits
like the `text-[11px]` it replaced. Large numbers use the standard `3xl`-`8xl`.
Recharts axis ticks (SVG `fontSize` props) and the share-card canvas sit outside
the scale.

## Radius

- Cards, sheets, modals: `rounded-2xl` (bottom sheets `rounded-t-2xl`).
- Inputs, primary buttons, nested panels and wells: `rounded-xl`.
- Compact and icon buttons: `rounded-lg`.
- Static tags (`Tag`): `rounded-md`. `Segmented` cells are separate buttons, so
  `rounded-xl`; its track is `rounded-xl` with `rounded-lg` items.
- Filter pills, avatars, switches: `rounded-full` (`Chip size="pill"`). Toggle chips
  follow their size: `rounded-lg` (sm), `rounded-xl` (md).

## Primitives (`src/components/ui/`)

| Component | Use it for | Notes |
|---|---|---|
| `Button` | Any text or icon button | `variant` primary/secondary/outline/tint/ghost/danger/quiet-danger/success/ok (tint: the one feature action on a hero card or a suggested row action; quiet-danger: a door to a destructive flow, e.g. "Delete account"; `danger` is the final confirm; success: a done state, e.g. "Copied", or a button that shares live; ok: the action on a `hero-ok` card), `size` sm/md/lg/xl (xl: the one button that commits a whole form; a small inline form stays md), `fullWidth`. `type="button"` by default. `iconOnly` makes `aria-label` required by type. Ships a `focus-visible` ring. |
| `TextButton` | A button that reads as a link or a quiet word: "Skip for now", "Change", "Retry" inside a notice | `tone` muted/faint/soft/accent/accent-soft/info/stretch/inherit (inherit takes the notice's colour); underlined unless `underline={false}`; `strong`; `size` xs/sm, else the size of the line it sits in. No padding of its own, so `className` may space it. |
| `Card` | `bg-surface rounded-2xl p-4` containers | `variant` default/bordered/highlight/inset/hero/hero-ok/hero-live/warn (highlight: the one card in a list that is the runner's own goal; hero: the race or plan leading a screen, `-ok` once the race is run or for the lighter plan after it, `-live` for race-day sharing; warn: sessions still open); `padding` none/sm/md/lg; `elevated` for one floating over the page. |
| `PromptCard` | The app has something to say or ask (Home's attention slot, a steep plan, a moved race) | `icon`, `title`, `body`, `actions` (Button `sm`, or `md` when an answer changes the plan or a race; main answer first, "Not now" as ghost); `tone` colours the icon tile only; `ref` for `useSeenOnScreen`. |
| `Eyebrow` | The small capitals line naming a card or section | `tone` accent/ok/muted. Never a session type or phase (sentence case). |
| `Sheet` | Bottom action sheets | Registers `useDismissable` itself; pass the guarded close as `onClose`. Grab handle, safe-area padding and animations built in; `width`, `maxHeight`, `spacing` and `handle` cover the existing sheets' variations. A custom header goes in as children. |
| `PanelSheet` | Forms, tools and explainers in a floating panel | Pinned title bar with a close button, scrolling body; registers `useDismissable` itself. `align` bottom (forms) / center (reading), `spacing` loose/roomy. |
| `Notice` | Inline tinted boxes | `tone` info/accent/warn/error/success; `live` sets `role="alert"` (error) or `status`. An auth message's tone goes through `authNoticeTone` (its `info` is the amber cooldown, Notice `warn`). |
| `Field` | Label + control + error | Error renders on the field with `id={id}-err` (never a banner, CLAUDE.md), the hint as `{id}-hint`; point `aria-describedby` at them. Controls use `INPUT_CLS`, or `INPUT_ERR_CLS` while in error. |
| `Chip` | Toggle and filter pills | `on` (required, sets `aria-pressed`, shows the state in colour); `variant` tint (filters) / solid (a picked value) / info (route finder options) / stretch (stretching choices); `size` pill (rounded filter pill) / sm / md (44px tall, touch target) / cell (fills a grid cell: days, durations); `suggested` draws the coach's pick as a dashed outline until it is on. `action` for a chip that does something instead of toggling (removes a filter, opens the filter panel): same look, no pressed state announced. |
| `Tag` | A static label: "Trail", "On your list", "in 46 days" | `tone` neutral (a fact) / accent (the runner's own target) / ok / warn / solid, plus info / danger / stretch / build for plan phases; `size` sm/md. Never tappable. |
| `Disclosure` | A bordered row that unfolds a section of the page | Owns its open state; children render only while open. |
| `Segmented` | One-of-N as equal cells (language, units) | A `radiogroup` with one tab stop: arrow keys move focus, Space/Enter picks (a pick can be costly, e.g. switching language); `label` names the group. `variant` cells (a choice in a card) / track (one strip that switches what the screen shows) / track-inset (that strip inside a card); `tabs` when the options are views of the screen, announced as a tablist; `size="sm"` for four or more options in a narrow sheet; `disabled` for the whole group. |
| `RowButton` | A row that opens something or picks an action | `variant` list (flush, inside a `Card padding="none"`, chevron by default) / inset (a well among a card's other controls, chevron by default) / boxed (a standalone choice in a sheet); `icon`, `title`, `description`, `trailing` (null for none). |
| `RadioRow` | One option of a radiogroup with a hint | Wrap the set in `role="radiogroup"` + `aria-label`. Each row is its own tab stop (no arrow keys yet). |
| `RadioTile` | One option of a radiogroup laid out as a grid of tiles (training level, time per run) | Same wrapper as `RadioRow`. `tone` ok/danger only for an answer that is itself good or bad news (the health check). `center` for short options three to a row; the default without a `description`. |
| `Modal` | Centered dialogs: confirms, disclosures, announcements | Wraps `ModalOverlay`, registers `useDismissable`, sets `role="dialog"`; `onClose={null}` only for a gate that must be answered. `width` sm/lg (lg scrolls at 85vh), `padding` md/lg/none. |
| `Page` | Full-screen surfaces with a back header | Registers `useDismissable(onBack)`, safe areas, width-capped scrolling body; `layer="over"` stacks above another page (settings sub-pages use it through `SubPage`). |

`className` on a primitive is for layout only (width, margins, flex, spacing
between children). There is no class merging, so a colour, padding or radius
passed in fights the variant's own classes in CSS order. Need a different look?
Add a variant.

Out of scope for primitives (bespoke for a reason): the recorders' live
controls (`Ctrl`, `HoldCtrl`, the control rows, `RecorderSheet`'s shell), `BottomNav` and its FAB,
map floaters, `OnboardingWizard`'s intent card, the marketing page, the public watch pages'
brand pieces (promo, store buttons, header pills; their forms and confirms use
primitives).

## The gallery

Every token and primitive variant on one page: run `npm run dev` and open
`/?ds`, or append `?ds` to a PR preview URL (`.../index.html?ds`). It is
compiled into dev and preview builds only (`import.meta.env.DEV` or
`VITE_APP_ENV=preview`, which includes the debug APKs, where `?ds` is
unreachable), never production or store builds, and starts no telemetry. A new primitive or variant goes into `src/ds/Gallery.tsx` in the
same change; the snapshot harness renders it (`30-ds-*`), so it is also the
visual regression check for the primitives themselves.

## Lint

`local/no-arbitrary-design-values` rejects an arbitrary font size
(`text-[13px]`) or colour (`bg-[#111c33]`, `hover:text-[rgb(...)]`) in any class
string. Use a step or token, or add a token. `src/marketing/` is exempt: the
landing page keeps its own palette (`docs/marketing.md`). Arbitrary shadows and
sizes (`w-[34px]`) are still allowed. `local/no-raw-palette` rejects a raw
palette colour (`text-sky-200`, `hover:bg-red-500/40`), as above.
`local/no-raw-button` rejects a JSX `<button>` outside `src/components/ui/`, `src/marketing/`, `src/ds/` and tests; a bespoke control carries a disable comment saying why.

## Checking a visual change

`npm run ui:snapshots` renders the main signed-in and signed-out screens plus the gallery against a
mocked Supabase with a pinned clock (`scripts/ui-snapshots/`). The route finder
screens also need `VITE_MAPTILER_KEY=snapshot` (any value; tiles stay blocked), else they are skipped. Take a baseline
before the change, then compare:

```bash
npm run ui:snapshots -- --out /tmp/before
npm run ui:snapshots -- --out /tmp/after --compare /tmp/before
```

A pure token or primitive swap must report 0 changed pixels; anything else is
a design change to review in `<out>/_diff`. Navigation clicks English labels,
so a copy change in `src/i18n/locales/en` can skip a screen (logged as a
warning). `--only 02-plan,30-ds-gallery` renders a subset (each group starts
from its own entry point, so any screen can run alone; the `racing` account has
races on its list, a filled catalogue and premium; `homeStates` adds one account per Home or Plan state, e.g. sessions still open, race day, after the race); `--verbose` logs every
mocked request and page error.

## Motion and on/off controls (rules summarised in CLAUDE.md)

**Animations are CSS-only** (no library): keyframes + `--animate-*` tokens in
the one `@theme` block in `src/index.css` (Tailwind v4 CSS-first, no
`tailwind.config`). Transform/opacity-only and short. A global
`prefers-reduced-motion` block degrades everything; behavioural changes use
`usePrefersReducedMotion`. Enter animations re-fire by remounting via a
changing `key`; modals animate enter-only; only the Toast animates exit (via
`usePresence`).

**An on/off control shows its state in colour, not only in its icon or
label**: on = the feature's own accent on a tinted fill (e.g. `text-orange-300
bg-orange-500/10`; emerald for live sharing, sky for the route finder), off =
grey with no fill. An icon swap alone (speaker ↔ crossed speaker) reads as
decoration, and two toggles side by side must not show "on" two ways.
