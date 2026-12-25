# Feedback

The code still says "beta feedback" (table, functions); the copy never does: the
app is public, and the App Store takes no betas (App Review 2.2).

One button, reachable from anywhere, for "this is broken / confusing /
annoying".

## Four doors, one sheet

All four call `openFeedback(source)` on the state hub (`RunningCoach.tsx`),
which opens `src/modals/FeedbackSheet.tsx`:

1. **The floating pill** — a sibling of `BottomNav` in `RunningCoach`, never
   inside it (`BottomNav` is presentational and the marketing mockup renders it
   too). `z-30`, above the nav, below the `z-50` sheets. Visible on the tabs;
   hidden **only** during the live-run recorder, the indoor recorder and
   onboarding, where it is noise at the worst moment.
2. **The coach chat header.** Not a pill: the composer's send button already
   owns bottom-right.
3. **A row in the Settings hub**, below the three sub-page entries and separated
   by a rule so it reads as an action, not a fourth destination. This is the one
   door discoverable by someone who never noticed the pill.

The sheet is the shared `Sheet` (`z-[2000]`), so it clears the coach chat's own `z-50`, and `tab` is
mapped through `feedbackSourceForTab` rather than cast — an unmapped tab would
otherwise reach the UI as the raw i18n key and land in the stored row.

## Not the same thing as `coach_feedback`

The per-round flag under a coach bubble (`src/coachFeedback.ts`) reports one
wrong ANSWER, is keyed to its trajectory + round, and is eval signal. This
feedback reports the product. Different targets, different lifetimes — keep
both, and keep the copy distinct so the header icon doesn't read as a duplicate
of the flag.

## Storage

Follows the `coach_feedback` shape exactly: INSERT-only from the client, no
client SELECT, maintainer emailed by `notify-contribution` (a new `kind`, not a
new function) and reading rows in the SQL editor. The daily triage also summarises
new entries (`docs/monitoring.md`, "What people sent us").

`beta_feedback.input_mode` is always `"text"`. It was added for a dictation
feature that has since been removed; the column stays because migrations are
append-only, and nothing writes anything else to it.

## Voice input was removed

Dictation shipped briefly and was taken out: native-only was the only honest
privacy story (Chrome's recognizer streams audio to Google), and it cost a
microphone permission and two store privacy declarations. History: PR #228.
