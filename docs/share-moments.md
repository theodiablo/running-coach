# Sharing beyond a single run: badges, stats, year in review

Status: **built** (2026-12). The product decision is in `docs/social.md`
("Sharing moments beyond a single run"). The cards reuse the post-run share
card's pipeline; read `docs/share-card.md` first for the canvas, fonts, the
share seam and the counter. All of it is free.

## What the runner gets

| Card | Reached from | Shows |
| --- | --- | --- |
| Badge | an unlocked tile in Progress › Badges, the finish screen's "Badge unlocked" row, the unlock toast's Share action | the glyph, the badge's name and description, "14 of 21 badges" |
| Badges | the Share button in Progress › Badges | "14 of 21", a progress bar, the whole grid lit and dim |
| Stats | the Share button in the Progress › Stats header | distance as the headline, then up to four of climb, hours, runs, active weeks, longest run; chips for This year / All time |
| Year in review | a row in Progress › Stats and a one-time Home card, 1 December to 31 January | a tappable story; each page exports as an image |

Every entry point is hidden when `canShareImage()` is false, as the run card's
is. No card ranks the runner against anyone, and none mentions a streak.

## Code layout

- `src/modals/CardSheet.tsx`: the builder shell (preview, font wait, the
  pre-rendered export, share). It knows nothing about what it
  draws. `ShareCardSheet` is the run adapter over it; `MomentShareSheet` is
  the adapter for everything here.
  Four generic slots serve the run adapter's share link and no one else:
  `shareUrl(image)` (awaited between the export and the hand-off; its URL
  replaces the app address in the shared text, and `hold` skips this tap's
  hand-off), `onShareTap`, `above(close)` (notices over the button) and
  `busyLabel`. Moment cards and the story never use them: the public card
  page is for run cards only (`docs/share-link.md`).
- `src/share/moments.ts`: `ShareMoment`, a union on `kind` (`badge`, `badges`,
  `stats`), plus the counter's `MomentEntry` and `MomentStyle`.
- `src/share/momentCard.ts`: the registry. `momentCard(moment, t, opts)` returns
  what the shell needs (`draw`, `prepKey`, `fileName`, `summary`, optional
  `variants`) or null when there is nothing to share, and the sheet then
  closes itself. It stays pure: a choice the runner makes in the builder
  (the stats period) is state in the sheet, passed in as `opts.variant`.
- `src/share/badgeCard.ts`, `statsCard.ts`, `yearCards.ts`: a pure model and a
  draw function per card, on the 360×640 design space.
- `src/share/lucideCanvas.ts`: `drawLucide` strokes a lucide icon from the
  library's own node data, imported per icon so the chunk stays small. It
  needs `Path2D`. `PersonStanding` is an alias in lucide and is imported under
  its real name.
- `src/share/exportCard.ts`: the 1080×1920 render and the share hand-off, used
  by the shell and by the story.
- `src/modals/MomentShareGate.tsx`, `YearStoryGate.tsx`: lazy chunks behind
  `ChunkLoadBoundary`. The hub owns one of each (`openShareMoment`,
  `openYearStory` in the `shared` bag, both cleared by `goHome`); the finish
  screen mounts its own `MomentShareGate` because it lives under a recorder.

A `prepKey` includes the translated strings as well as the data, so a language
change re-renders the card.

## Badge cards

Locked badges never carry a label on a card: the grid shows what is earned,
not a to-do list. The finish screen reads the stretch log from the `db` cache
when Share is tapped so its "n of m" matches Progress. The unlock toast shares
the first freshly unlocked badge.

## Stats card and `yearStats`

`src/utils/yearStats.ts` is the one place period totals for a card are
computed (`periodTotals`, `yearStats`, `allTimeStats`), on the same rules as
the Stats tab: distance, run count, climb and longest run skip cross-training
(`isCrossTraining`), time and active weeks count everything.

**Climb is left out unless it is the period's climb.** A run with no elevation
and a flat run look the same in the log, so `elevation` is null when the total
is 0 or when fewer than half the running kilometres come from runs carrying a
figure (`ELEVATION_MIN_COVERAGE`). A partial total printed as "climbed this
year" would be a wrong number on a card someone shares.

A figure with nothing to say is dropped and the grid closes up; a card is not
offered at all without running distance.

## Year in review

`src/utils/yearReview.ts` is pure and reads no clock.

- **Window**: `yearInReviewWindow(today)` returns the year covered: December
  covers the current year, January the one just ended, any other month null.
- **Floor**: fewer than 5 runs in the year (`MIN_YEAR_RUNS`, cross-training
  excluded) returns null and nothing is offered.
- **Pages**, in order, each dropped when it has nothing to say: opener, the
  numbers, the journey, biggest month, longest run, bests, badges earned, races finished,
  summary (the stats card for the year).
- **Journey** (`src/utils/journeys.ts`): the year's km against a route the
  runner knows ("That's like running Paris to Berlin", "15 times Madrid to
  Salamanca"), plus, from 24 h on the move, "118 hours on the move: 4 full
  days". Rules: a route's km is the great-circle distance between two city
  centres, computed by `haversineM`, never typed in; the claim is never rounded
  up (the longest route that fits, `times` floored, and `routeKm * times <= km`
  is tested over every ladder); the caption says "as the crow flies". The
  ladder is per region (`LADDERS`, 12-16 routes from ~20 km to 3,000+ km),
  chosen from the device language tag only, and only when it speaks the app's
  language (`regionTag`: app `fr` on an `en-GB` phone gets the `fr` ladder);
  tag, then language, then the neutral `en` list (`ladderKey`). No location is
  read and nothing leaves the device. French and Spanish phrase the claim
  without a preposition before the city (`Paris–Berlin`, `de Madrid a Toledo`),
  so no name needs an elision or article: keep new places article-free. The
  page is dropped below the shortest route.
- **Bests** make the same public claim the run card does (`claimedEfforts` in
  `src/share/cardModel.ts`): measured efforts only, and only a best that still
  stands on the whole log at year end. A March best beaten in October shows
  October's alone; a first effort is called a first, not a personal best.
- **Badges earned** is `computeBadges` through the year's end minus the same
  through the end of the year before. A wishlisted race has no date, so that
  badge is never counted as earned in a year.

`YearStory` draws each page with the function the export uses, so what is on
screen is what is shared. It has no timer: taps on the right and left halves
(real buttons) and the arrow keys move between pages, a live region reads each
page, and the last page does not close on a tap, so a stray one cannot end the
story just before Share.

The Home card sits in the attention slot after `review` and before
`fieldIntro`. `settings.yearStorySeen` holds the year it was shown for; absent
means show, the deliberate exception for a feature intro aimed at existing
runners (as `raceFieldIntroSeen`). It is spent when seen on screen, opened or
dismissed. The Stats row stays for the whole window.

### Next to the premium "Year in review" card

Progress › Stats also has a premium `YearInReviewCard`
(`src/utils/yearInReview.ts`, `docs/monetization.md`): any past year, on
screen, with the comparisons. The story is the free, shareable look back at
the year that is ending. Their totals come from different helpers; the story's
climb follows the coverage rule above and its bests exclude estimates.

## Counter

Same counter and events as the run card (`docs/telemetry.md`,
`docs/product-metrics.md`): entries `progress`, `toast`, `stats`, `story` and
`finish`, styles `badge`, `badges`, `stats`, `year`. The weekly digest reports
them under "Share moments", apart from the run card's numbers. Links on the
cards carry `src=share-<style>`, which the store redirect already counts as a
share-card link.

## Not built

A video file of the story (recording differs per platform and Android's WebM
is poorly accepted by the apps people share to), per-card captions, and any
public page behind a shared card.
