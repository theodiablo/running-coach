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
| Text | `fg` white, `fg-soft` slate-200, `fg-subtle` slate-300, `fg-muted` slate-400, `fg-faint` slate-500 |
| Accent | `accent` orange-500 (fills), `accent-strong` orange-600 (hover), `accent-fg` orange-400 (text), `accent-fg-soft` orange-300 |
| Status | `ok`/`ok-fg` emerald 500/300, `warn`/`warn-fg` amber 500/300, `danger`/`danger-fg` red 500/400, `danger-strong`/`danger-stronger` red 600/700, `info`/`info-fg` sky 500/300 |
| Brand | `ink` #0b1220, `navy` #111c33, `navy-raised` #152238 (public watch pages, coach history) |

The base status token (500) is for fills, tints and borders; the `-fg` token is
for text on the dark background. Missed-session copy is `warn`, never `danger`
(the anti-streak stance in CLAUDE.md).

New code uses tokens. The raw palette in older files is legacy, migrated as files
are touched: swap only to an exact alias. Merging two shades (e.g. slate-300 text
into `fg-soft`) is a visible design change, so it gets its own PR and a
screenshot review.

## Type scale

Tailwind's steps (`text-xs` 12px, `sm` 14, `base` 16, `lg` 18, ...) plus one:
`text-2xs` = 11px, the floor. It sets no line-height of its own, so it inherits
like the `text-[11px]` it replaced. Large numbers use the standard `3xl`-`8xl`.
Recharts axis ticks (SVG `fontSize` props) and the share-card canvas sit outside
the scale.

## Radius

- Cards, sheets, modals: `rounded-2xl` (bottom sheets `rounded-t-2xl`).
- Inputs, primary buttons, nested panels and wells: `rounded-xl`.
- Compact and icon buttons, segmented-control containers: `rounded-lg`.
- Segmented items, static tags: `rounded-md`.
- Chips, pills, avatars, toggles: `rounded-full`.

## Primitives (`src/components/ui/`)

| Component | Use it for | Notes |
|---|---|---|
| `Button` | Any text or icon button | `variant` primary/secondary/outline/ghost/danger/success (success: a done state, e.g. "Copied"), `size` sm/md/lg, `fullWidth`. `type="button"` by default. `iconOnly` makes `aria-label` required by type. Ships a `focus-visible` ring. |
| `Card` | `bg-surface rounded-2xl p-4` containers | `variant` default/bordered/inset; `padding` none/sm/md/lg; `elevated` for one floating over the page. |
| `Sheet` | Bottom action sheets | Registers `useDismissable` itself; pass the guarded close as `onClose`. Grab handle, safe-area padding and animations built in; `width`, `maxHeight`, `spacing` and `handle` cover the existing sheets' variations. A custom header goes in as children. |
| `Notice` | Inline tinted boxes | `tone` info/accent/warn/error/success; `live` sets `role="alert"` (error) or `status`. An auth message's tone goes through `authNoticeTone` (its `info` is the amber cooldown, Notice `warn`). |
| `Field` | Label + control + error | Error renders on the field with `id={id}-err` (never a banner, CLAUDE.md). Controls keep `INPUT_CLS`. |

`className` on a primitive is for layout only (width, margins, flex, spacing
between children). There is no class merging, so a colour, padding or radius
passed in fights the variant's own classes in CSS order. Need a different look?
Add a variant.

Out of scope for primitives (bespoke for a reason): the recorders
(`RecorderChrome`, `HoldCtrl`, their layout invariants), `BottomNav` and its FAB,
map floaters, `OnboardingWizard`, the marketing page, the public watch pages.

## Lint

`local/no-arbitrary-design-values` rejects an arbitrary font size
(`text-[13px]`) or colour (`bg-[#111c33]`, `hover:text-[rgb(...)]`) in any class
string. Use a step or token, or add a token. `src/marketing/` is exempt: the
landing page keeps its own palette (`docs/marketing.md`). Arbitrary shadows and
sizes (`w-[34px]`) are still allowed.

## Checking a visual change

`npm run ui:snapshots` renders 16 signed-in and signed-out screens against a
mocked Supabase with a pinned clock (`scripts/ui-snapshots/`). Take a baseline
before the change, then compare:

```bash
npm run ui:snapshots -- --out /tmp/before
npm run ui:snapshots -- --out /tmp/after --compare /tmp/before
```

A pure token or primitive swap must report 0 changed pixels; anything else is
a design change to review in `<out>/_diff`. Navigation clicks English labels,
so a copy change in `src/i18n/locales/en` can skip a screen (logged as a
warning). Use full runs: `--only` can time out on a cold dev server.
