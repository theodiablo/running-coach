# Route finder — "Find me somewhere to run" (loop suggestions)

From the user's current location and a target distance, suggest 2-3 candidate
**loop** routes (start = finish), biased toward footpaths/parks/quiet streets,
draw them on the map, let the user pick one, and overlay the chosen line in the
live tracker. Loops from a point only — no point-to-point directions, no
multi-waypoint planning.

Dormant by default: the feature renders nothing unless BOTH the client flag and
the server key are configured (see **Configuration**).

## Backend + licensing

MVP backend is **openrouteservice** (ORS) — the only zero-infra option with a
real round-trip loop endpoint (`options.round_trip {length, points, seed}`) and
green/quiet foot weightings that match "prefer parks, avoid busy roads". Called
ONLY from the `route-suggest` edge function; the client never talks to ORS.

- OSM data is ODbL → "© OpenStreetMap contributors" must show wherever route
  geometry is displayed. The finder sheet shows an OSM + ORS attribution line;
  `RouteMap` already carries the basemap OSM credit.
- ORS free tier has no AI/model-training restriction (unlike Strava, which is
  excluded from imports for that reason). Best-effort, no SLA — fine at low
  volume; the migration path at scale is self-hosting, not a paid plan.
- **Backend independence (Phase 4):** the ORS call is isolated in
  `fetchLoopGeoJSON` in `supabase/functions/route-suggest/index.ts`. Self-hosting
  GraphHopper OSS (Apache-2.0, same round-trip algorithm family — ORS is a
  GraphHopper fork) or BRouter (MIT) later means repointing THAT one function;
  the request/response contract the client sees never changes, so the app is
  untouched. `ORS_BASE_URL` already lets you point at a self-hosted ORS.
- **Hosted ORS lives at `https://api.heigit.org/openrouteservice`** (the
  default). The old `api.openrouteservice.org` answers `410 Deprecated HeiGIT API
  URL` since 2026-11-24, which surfaced only as every seed failing and the charge
  being refunded. Existing keys work unchanged on the new host, and an
  `ORS_BASE_URL` override must include any path prefix its host needs.

Round-trip engines drop pseudo-via-points on a circle with randomness, and ORS
in particular **systematically overshoots** the requested `length` (typically
+20-40%, varying by area), plus the odd out-and-back stretch. Our design fights
this in ONE charged call rather than a retry loop: the server asks for a *spread*
of target lengths (`LENGTH_FACTORS`, centred below 1.0) across the seeds so the
returned loops bracket the real distance regardless of the local overshoot, and
the client **ranks** them (length error, self-overlap, elevation preference) and
shows the three closest — it never hard-rejects, so the count stays stable at
three instead of flapping. "Regenerate" = a fresh, separately-charged batch of
seeds.

## Trust boundary + rate limiting

The ORS key is quota-bearing and cannot be domain-restricted, so it must not
ship in the bundle — same rule as the coach's Anthropic key. `route-suggest`
(Deno) verifies the caller's JWT, enforces a per-user daily budget, reads
`ORS_API_KEY` from function secrets, fans out the seeded round-trip calls, and
passes the raw GeoJSON back. All parsing/scoring stays in tested client code.

- **Usage table:** `route_suggest_usage` + atomic
  `increment_route_suggest_usage(uuid, date)` /
  `decrement_route_suggest_usage(uuid, date)` (service-role only), mirroring the
  coach's `agent_usage` limiter. `ROUTE_SUGGEST_LIMIT_PER_DAY` (default 30) is
  charged once per *generation* (not per seed). The function **charges first,
  atomically, then decides**: it increments before calling ORS so two concurrent
  generations can't both slip under the cap on a stale read, and **refunds**
  (decrements) when the request was over budget or produced no usable loop — so a
  barren area costs nothing. Append-only migration rules apply.
- **Zero CSP change:** the client only calls
  `https://<ref>.supabase.co/functions/v1/route-suggest`, already covered by
  `connect-src https://*.supabase.co`. If a future phase ever calls a routing
  host directly from the client, add that host to `connect-src` then.

## Client pieces

- `src/utils/routeSuggest.ts` — mirrors `geocode.ts`: config-guarded, plain
  `functions.invoke`, and **never throws** (resolves `null` when off / offline /
  rate-limited / no result). Pure, unit-tested helpers do all the work:
  - `parseLoopCandidates` — decode ORS GeoJSON `[lng,lat,ele]` → measured
    `SuggestedRoute`s. km/elevation come from the SAME geo utils the tracker
    records with (`distanceKm`/`elevGainM`), measured on the full line then
    `simplify()`d for storage — so a suggestion can't read differently from the
    logged run.
  - `selfOverlapPct` / `rankCandidates` — Phase 2 scoring. `rankCandidates`
    orders by a soft cost (length error + self-overlap + a light elevation-
    preference nudge) and returns the three closest; it never rejects, so the
    finder reliably shows three loops. `characterFromSurface` buckets the ORS
    `surface` extra into paths/mixed/streets.
  - `overlapWithHistory` — Phase 3 "somewhere new"; coordinates never leave the
    device (recent `run_routes` fetched and compared client-side). Novelty is a
    PENALTY added to the same cost `rankCandidates` uses, never a replacement
    sort: ordering purely by novelty would promote a loop far off the requested
    distance just for being unseen ground.
  - **Both overlap scores are grid-indexed** (`ProximityGrid`): points are
    bucketed into ~threshold-sized cells so each one only distance-tests the 3x3
    block around it. Results are identical to the old full scans — a
    brute-force equivalence test pins that, including duplicates, cell
    boundaries and negative coordinates — but a 20 km loop drops from ~110 ms to
    ~10 ms (self-overlap) and ~770 ms to ~3 ms (history), which matters because
    this runs on the main thread right after the network wait. The bbox
    prefilter can't substitute: it does nothing in the normal case where you
    record runs exactly where the candidates are.
- `src/savedRoutes.ts` — Phase 4 favourites CRUD against the `saved_routes`
  table (direct queries, like `routes.ts`). **Separate from `run_routes`** so
  planned geometry never pollutes recorded traces.
- `SuggestedRoute` (`src/types.ts`) — `{id, points:[lat,lng,alt|null][], km,
  elevation, character?}`. NOT a recorded trace: no timestamps, never touches
  `run_routes`/`routeId`, ephemeral client memory only.

## UI + handoff

- **Entry point:** a "Find a route" button on the live tracker's **idle**
  screen (`LiveRunTracker`), reusing the tracker's existing `geoSource` location
  preview — no new geolocation code, and it inherits the native permission gate.
- **`RouteFinderSheet`** (`src/modals/`) — a distance **slider** (2-42 km, no
  keyboard) with preset quick-pick chips, terrain toggle (flat/rolling/hilly →
  foot-walking vs foot-hiking + soft elevation-preference ranking), "somewhere
  new", "set start point" (tap the map), a `RouteMap` showing candidates (tap a
  line to select it), one card per candidate (distance, +elevation, character),
  star to save a favourite with an editable title, safety copy, and
  OSM/ORS attribution. Changing distance, terrain or the start point CLEARS the
  results (and rewinds the seed) — otherwise the sticky "Run this route" bar
  would hand the tracker a loop measured for the previous inputs. With results
  already up, the primary button becomes "show different routes" (bumping the
  seed): re-requesting seed 0 would spend another daily generation on identical
  ORS geometry. Registers `useDismissable`. Opens pre-filled to a plan
  session's distance when launched from a plan item.
- **`RouteMap` guide layer:** additive `guides` / `guidePoints` props draw
  non-recorded lines in a dedicated low-z `"guide"` pane so they sit UNDER the
  recorded track. Sky `#38bdf8` (dashed for the planned line; selected candidate
  solid sky, others muted slate) — visually distinct from the orange record
  line, so live-recorded vs planned can never be confused. The existing `points`
  contract is untouched; `fitGuides` frames the guides only while there's no
  recorded track.
- **Handoff:** picking a candidate sets `plannedRoute` in `LiveRunTracker`, drawn
  as `guidePoints`. Purely visual — `useRunTracker` is not modified; the runner
  follows the line by eye. Nothing of the suggestion persists on save.

## Safety copy

Shown in the sheet, small and always visible (not a dismissable warning), framed
as *suggestions from open map data*, neutral and factual — no liability legalese.
Bias hard toward well-mapped paths at the request level (green/quiet weightings,
`foot-walking`) so the copy rarely has to do the work. i18n under
`routeFinder.*` (en/es/fr; French informal `tu`; no em dashes).

## Configuration

- **Capability (client):** `routeSuggestEnabled = !!MAP_KEY` (`src/constants.ts`)
  — can the feature work here at all (a route on a blank map is pointless).
  There is no build-time flag: this is a **premium** feature, and the tier is
  per-user server state, not a deployment-wide switch.
- **Access (premium):** `profiles.premium_until` — see `docs/monetization.md`.
  The client reads its own row via `src/premium.ts` purely to pick the
  affordance; **the gate is the edge function**, which answers
  `{code:"PREMIUM_REQUIRED"}` to anyone else. **Free users currently see no
  entry point at all, on any platform** until their account is in the premium
  rollout (`premiumOpen`, a per-account feature flag): both the tracker button
  and the plan session's "Find a route" menu item are hidden outright. The
  free taste is a global server switch (`ROUTE_FREE_TASTE`), off during the cohort phase.
  See `docs/monetization.md`.
- **Server:** set the `ORS_API_KEY` function secret (optionally `ORS_BASE_URL`,
  `ROUTE_SUGGEST_LIMIT_PER_DAY`). Without it, `route-suggest` returns
  `{configured:false}` and the client treats it as "no result" — a premium user
  just gets the "couldn't fetch" toast, nothing is exposed. Deploys via the
  existing changed-function detection in `deploy-supabase-functions.yml`.

## Free taste (dormant)

With the function env `ROUTE_FREE_TASTE=true`, a free runner gets 2 generations
per UTC calendar month, counted from `route_suggest_usage` (shared helpers in
`supabase/functions/_shared/routeTaste.mjs`); off, free callers get
`PREMIUM_REQUIRED` as before. The sheet shows the remaining count quietly and a
calm used-up message with one Premium link. Definition of a use, fail-closed
reads and the premium-day caveat: `docs/monetization.md` ("The route finder
taste").

## Telemetry

Two consent-gated count events: `route_suggested` (no properties), fired when a
generation starts, and `premium_teaser_shown` (`{feature:"routeFinder"}`), fired
when the teaser opens. The teaser is hidden from free users for now, so expect
that second event to be silent until the tier is unveiled. See
`docs/telemetry.md`.
