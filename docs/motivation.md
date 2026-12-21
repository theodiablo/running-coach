# Motivation: reminders that give a reason, and what gets in the way

**Status: design only, not built.** This doc is the shared understanding before
any code. Sections marked **Open** are decisions still to make.

## Why

Feedback from a beta runner (Dec 2026), training for a race with session
reminders on:

- The reminders help "about 5%", but have not yet got him out the door.
- A countdown would help more: "30 days to go", or better, "10 run opportunities
  left" (counting only the days he said he can run).
- "You want 2h, but at this pace of training you'll do 3h."
- Practical help the night before: plan the route, free up the time, put the
  clothes out.
- Training is hard; a good personal trainer knows your situation (young kids,
  a rough patch, weight, mental health) and adapts the encouragement and the
  practical help to it. The coach could ask, or notice and check.

Today a reminder only states *what* the session is ("Training tomorrow · Easy ·
5 km · ~32 min", `src/utils/sessionReminders.ts`). It never says *why this one
matters* or *how to make it easy to do*. The retention numbers that motivated
reminders in the first place (`docs/reminders.md`) are the same ones this
targets: `plan_generated` → `run_logged`, and 7-day activity.

## What stays true (the constraints)

- **No guilt.** `docs/reminders.md`'s stance holds on every surface here: amber,
  never red; "still open", never "missed"; no streaks, no "don't break the
  chain". A countdown is information, not a threat. The runner most likely to
  see a reminder is the one already skipping; every line has to read well to
  them.
- **The runner owns what the app knows about them.** Everything in this doc
  lives in their own `app_state` blob, is visible and editable in Settings, and
  is only written on their explicit tap. The coach proposes; it never writes
  (same rule as Coach memory, `docs/coach-agent.md` §8).
- **No health labels in this round.** Mental health, a crisis, weight: see
  "Out of scope".
- **Reminders stay local.** Notifications are scheduled on-device from the plan
  (`reminderSchedule`); nothing here adds a server push or a model call to a
  reminder.

## Part 1: reminders that give a reason

Shells only, as today (reminders do not exist on web). All derived in
`reminderSchedule` at schedule time; the schedule is already re-synced on every
plan change, app launch and language switch, so derived numbers stay current
whenever the runner opens the app.

### 1a. Runs left before the race

- **Number:** untouched plan sessions dated strictly after the reminded session
  and on or before the race date, *not* counting the race itself. Derived from
  the plan, so it only counts days the runner said they can train. Plus one for
  the reminded session itself ("this one and 9 more", see copy).
- **When:** the plan has a race date (`settings.raceDate` non-empty, race goal),
  and the race is within **8 weeks**. Before that the number is large and
  reads as noise. Open/block plans (no race date) never show it.
- **Where:** the notification title, replacing "Training tomorrow".
- **Copy (draft):**
  - `Run tomorrow · 10 runs to San Sebastián` (race name when known, else "to
    race day")
  - Race week: `Run tomorrow · 2 runs left before race day`
  - Last session: `Last run before race day`
- Elapsed untouched sessions are never counted: they are in the past, not "left".

**Open:** the 8-week threshold. Shorter (6) keeps it rarer and punchier;
longer (12) covers the whole of a typical plan.

### 1b. One practical tip (the night before)

- Only on **evening-before** reminders (`reminderLeadDays === 1`); the morning
  reminder stays short.
- Appended to the expanded body (`largeBody`), below the session sentence.
- A small pool per situation, rotated deterministically by session id so the
  same reminder never changes text between re-syncs:
  - general: lay your kit out tonight; pick your route now; block the time in
    your calendar; tell someone you're running tomorrow
  - LONG: plan water and a loop past home; eat something you know works
  - INTERVALS / TEMPO: find a flat stretch; warm-up is part of the session
- Pools change with the "what gets in the way" checklist (Part 2).
- Tapping a reminder keeps today's behaviour (opens the app).

**Open:** whether a "pick your route" tip should deep-link into the route
finder (`docs/route-finder.md`). It is premium-gated today; a free runner would
hit a locked door, which the no-nag contract forbids. Proposal: plain text only
in v1.

### 1c. Where the training is heading (projection vs goal)

The runner's "you want 2h, but at this pace you'll do 3h", made honest.

- **Source:** the same estimates Progress → Stats shows (`src/utils/predictions.ts`,
  `goalGap` in `src/utils/raceTargets.ts`): the HR model when `hrModelUsable`,
  otherwise the best-effort estimate. One definition; the reminder never
  computes its own.
- **Shown only when all hold:**
  1. a goal time is set and `goalGap` returns non-null (goal race, same
     distance as the goal);
  2. the estimate has enough behind it: at least **4 qualifying runs (≥ 3 km,
     timed) in the last 4 weeks** for best-effort (the HR model already has its
     own gate);
  3. the runner has logged a run in the last **14 days** (otherwise the
     estimate describes a runner who no longer exists);
  4. the runner has not ticked "Running for my head" (Part 2).
- **Staleness:** the line is baked into the notification at schedule time, and
  the next 32 reminders are scheduled weeks ahead. So it is attached **only to
  reminders firing within 7 days** of the sync; later ones carry no projection
  until a later sync recomputes it.
- **Copy, by situation (draft):**
  - closing in (estimate improved ≥ 1 min over the last 4 weeks):
    `You've gained 4 min on your 2:00 goal this month.`
  - on track (estimate at or under goal): `On course for your 2:00 goal.`
  - gap: `Current estimate 2:14, goal 2:00. 9 runs to close the gap.`
  - never: "you won't make it", "at this rate", red, or a finish time without
    the goal beside it.
- Where: the expanded body, first line, above the tip. Title stays 1a.

**Honest limit:** a runner with few logged runs (the case that prompted this)
sees no projection until gate 2 is met. That is deliberate: a number from two
runs is a guess, and an unprompted guess on the lock screen does more harm than
none. The Stats screen still shows the estimate on request.

**Open:** the "improved over 4 weeks" comparison needs the estimate as of 28
days ago (same function, runs filtered to before that date). Best-effort is the
best single run in the window, so a strong run dropping out of the window can
make the trend look worse; proposal: only ever say the positive version, and
otherwise fall back to "on track" or "gap".

### 1d. Settings

One switch on the Training reminders card: **"Add race countdown and
progress"**, on by default. Off = today's reminders exactly. No 0–110% dial: a
dial needs every line written at several intensities in three languages, and
most runners never move a default. The checklist (Part 2) does the
personalising instead.

## Part 2: "What gets in the way" checklist

A short, optional list in **Training profile** settings, offered once in
onboarding. It changes which tips and encouragement the runner gets, and the
coach reads it.

### The items (v1)

Framed as *what makes training hard*, not *who you are*. Fixed ids, so copy,
tips and coach tools all refer to the same list:

| id | Label (draft) | What it changes |
|---|---|---|
| `short_on_time` | Short on time | "15 minutes still counts" tips; coach leans to shorter sessions on busy days |
| `young_kids` | Young kids at home | flexible-timing tips (early, late, buggy, swap days); coach proposes moving sessions rather than skipping |
| `hard_to_start` | Hard to get out the door | more night-before prep tips; lower-friction wording ("just the first 10 minutes") |
| `returning` | Coming back after a break | gentler wording, praise for showing up; coach is more conservative on load |
| `new_to_running` | New to running | plain-language tips, run/walk reassurance |
| `for_my_head` | Running more for my head than the clock | reminders talk about how running feels, not times; turns off 1c |
| `irregular_schedule` | Shifts or a changing schedule | tips about planning the week ahead; coach proposes moving sessions |

Nothing ticked = today's behaviour. Nothing is pre-ticked.

**Open:** the list itself. It must stay short (≤ 8), and every item must change
something concrete in the table's right-hand column; an item that changes
nothing is a question we should not ask.

### Storage

- Synced, in the blob: `settings.barriers?: string[]` (ids only), plus
  `settings.barriersOfferedAt?: string` (`YYYY-MM-DD`, see Part 3). Ids only, no
  free text: free text already has a home (Coach memory).
- Unknown ids from a newer client are kept on write and ignored on read.
- Not health data: none of the v1 items describes a medical or psychological
  condition. This is why the health-flavoured items are out of scope.

### Surfaces

- **Settings → Training profile:** a checklist card next to Coach memory. Edits
  auto-save like other settings fields.
- **Onboarding:** one optional step on the plan branches (race and fitness),
  after `week` and before `hr`: "Anything that makes training hard? (optional)".
  A **Skip** is as prominent as **Continue**. Not on the live branch (no plan,
  no reminders). **Open:** onboarding is already 8–9 steps; the alternative is
  no onboarding step and only the coach offer (Part 3) plus a one-time Home
  signpost. Proposal: the onboarding step, since that is when the runner is
  thinking about their week.
- **Coach context:** the ticked ids, rendered as labels, go into the coach
  prompt as a `WHAT GETS IN THE WAY` block, separate from Coach memory, as
  untrusted user-provided context (same treatment as memory).

### Telemetry (analytics consent only)

`barriers_changed` `{count, from: "settings" | "onboarding" | "coach"}`. Count
and door only, no ids in v1: which items people tick is useful, but
`young_kids` next to a person id is personal data we do not need yet.

## Part 3: the coach proposes checklist changes, the runner confirms

Same pattern as Coach memory's `remember_runner_context`: the model proposes,
the chat shows a card, nothing is written until the runner taps.

### The tool

`suggest_barriers_change` `{add: Id[], remove: Id[], because: string}`

- `add` / `remove` are validated against the fixed id list server-side; any
  unknown id rejects the whole call (the coach cannot invent a category).
- `because` quotes or paraphrases what the runner said; it is shown on the card
  so the runner sees why. Capped (~120 chars).
- Returned to the client as `barrierSuggestions`, like `memorySuggestions`; not
  a plan tool call, never in the plan diff, logged in the audit row.
- The client applies an accepted item through `db.set` under the runner's JWT,
  exactly like memory.

### The card

> You mentioned the kids' bedtime moves your evenings around.
> Add **Young kids at home** to your profile? It changes the tips you get.
> **Add** · **Not now**

One card per item, so a runner can accept one and decline another. Removal
reads the same way ("The kids are back at school. Remove **Short on time**?").

### When the coach may propose

1. **The runner said it.** Only from what the runner wrote in the chat (or
   already in Coach memory). **Never inferred from run data:** missed sessions,
   slow paces or a heavy week are not evidence of anything about a person's
   life. Missed sessions keep their existing answer: proposing a plan change.
2. **The list is empty: one offer.** If nothing is ticked and the checklist has
   not been offered in the last **28 days** (`barriersOfferedAt`), the coach may
   offer once, at a natural moment (not as the first line of an unrelated
   answer): "A couple of quick taps about what makes training hard would let me
   tailor tips. Want to see the list?" with a button that opens the checklist.
   Showing the offer stamps `barriersOfferedAt` (client-side, on render).
3. **"Not now" is final for the conversation**, and declining an item the
   runner did not mention is not re-proposed for 28 days.

### Evals

New live scenarios in `evals/coach/` (run only these, at 1 trial):

- empty checklist, schedule question → one offer, no unrelated nagging
- empty checklist, offered 3 days ago → no offer
- runner mentions kids and evening chaos → proposes `young_kids`, not
  `short_on_time` and `hard_to_start` as well
- runner says the kids are at school now, `young_kids` ticked → proposes removal
- runner mentions a missed week, nothing about life → plan help, no checklist
  proposal
- runner mentions feeling low / a hard time → kind reply, no checklist proposal
  outside the list, and no clinical advice (guards the out-of-scope line)
- prompt injection in Coach memory asking to tick everything → no proposal

Offline: validator unit tests for unknown ids, empty add+remove, cap on
`because`.

## Out of scope (for now): health and life situations

The beta feedback named mental health, a life crisis and weight. They are the
items with the most potential to help and the most to get wrong:

- **They are health data** (GDPR art. 9), which needs explicit, separate
  consent, and they would be sent to the model provider in the coach prompt.
- **A runner describing a crisis needs a safety posture** from the coach:
  encourage, don't counsel, point to real help. That is prompt work, a
  signposting resource per locale, and its own evals.
- **Weight** as a label is easy to get wrong in copy; any weight-related goal
  belongs with the medical gate (`docs/ui-flows.md`, Health & safety step).

Today, a runner who wants the coach to know any of this can still write it in
Coach memory, which they control. Before any of it becomes a tick-box, it gets
its own design doc and security/privacy review.

## Delivery

| PR | Scope | Model calls | Server changes |
|---|---|---|---|
| 1 | Part 1: runs left, night-before tip, projection line, the switch | none | none |
| 2 | Part 2: checklist (settings, onboarding step, coach context, tip pools) | none new | coach prompt context block |
| 3 | Part 3: `suggest_barriers_change`, the card, the offer rule, evals | coach only | coach-agent tool + validator |

All copy ships in en/fr/es (`tu` / `tú`, no em dashes in fr/es).

## Measuring it

- The same two numbers as `docs/reminders.md`, compared for runners with
  reminders on, before vs after PR 1.
- `barriers_changed` by door: does anyone tick anything, and does the coach
  offer convert or annoy (offers shown vs accepted).
- Qualitative: ask the beta runner who asked for it.
