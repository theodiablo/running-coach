// route-suggest: server side of "Find a route". The ORS key is quota-bearing and can't be
// domain-restricted, so it must never ship client-side. Verifies the JWT, enforces the daily
// budget and premium gate (profiles.premium_until; src/premium.ts is a UI hint only) and returns
// raw GeoJSON; scoring stays in client code. See docs/route-finder.md.

import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { isPremiumActive } from "../_shared/premium.mjs";
import { accountHasFeature } from "../_shared/features.mjs";
import { freeTasteEnabled, monthBounds, monthUsed, refundEmpty, routeAccess, tasteState } from "../_shared/routeTaste.mjs";
import { envInt } from "../_shared/envInt.mjs";

const ORS_API_KEY = Deno.env.get("ORS_API_KEY");
// Hosted ORS needs the /openrouteservice segment and no trailing slash (docs/route-finder.md).
const ORS_BASE = (Deno.env.get("ORS_BASE_URL") || "https://api.heigit.org/openrouteservice").replace(/\/+$/, "");
const LIMIT_PER_DAY = envInt(Deno.env.get("ROUTE_SUGGEST_LIMIT_PER_DAY"), 30);
// Dormant: free runners get the monthly taste only while this is "true" (docs/monetization.md).
const FREE_TASTE_FLAG = Deno.env.get("ROUTE_FREE_TASTE");
const MAX_CANDIDATES = 5; // hard cap on ORS calls per generation (quota guard)
// ORS loops come back systematically LONGER than requested (+20-40%, varies by area). Request
// a SPREAD of target lengths centred below 1.0 (~0.85) so at least ~3 returned loops land near
// the asked distance.
const LENGTH_FACTORS = [0.65, 0.75, 0.85, 0.95, 1.05];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Map the user's elevation preference to an ORS foot profile. foot-hiking
// prefers trails/tracks and tolerates more climb (the "hilly" intent);
// foot-walking is the flatter, street-and-path default.
function profileFor(elevation: unknown): string {
  return elevation === "hilly" ? "foot-hiking" : "foot-walking";
}

const tasteView = (s: { used: number; limit: number; remaining: number; resetsOn: string }) =>
  ({ used: s.used, limit: s.limit, remaining: s.remaining, resetsOn: s.resetsOn });

type SeedResult = { feature: unknown | null; err?: string };

// A feature is USABLE only if it carries a drawable line (≥2 coordinates). ORS
// can answer 200 with a feature whose geometry is empty/degenerate; charging for
// that would bill the user for a loop the client then rejects, so we filter to
// usable features BEFORE charging and refund when none survive.
function isUsableFeature(feature: unknown): boolean {
  const geometry = feature && typeof feature === "object" ? (feature as { geometry?: unknown }).geometry : null;
  const coords = geometry && typeof geometry === "object" ? (geometry as { coordinates?: unknown }).coordinates : null;
  return Array.isArray(coords) && coords.length >= 2;
}

// Is this account premium now? Reads profiles.premium_until via the service-role client
// (service-role-writable only). THROWS on read failure, never returns false, so a DB error
// can't tell a paying user they aren't premium. Predicate: _shared/premium.mjs.
// deno-lint-ignore no-explicit-any
async function isPremiumUser(admin: any, userId: string): Promise<boolean> {
  const { data, error } = await admin.from("profiles")
    .select("premium_until").eq("id", userId).maybeSingle();
  // 42703 = undefined_column: the premium migration hasn't been applied yet
  // (functions and migrations deploy separately on merge to main).
  // Nobody can be premium in that state, so answer PREMIUM_REQUIRED rather than
  // erroring — the gated feature stays shut, which is the safe direction.
  if (error?.code === "42703") {
    console.error("route-suggest: profiles.premium_until missing — apply the premium migration");
    return false;
  }
  if (error) throw error;
  return isPremiumActive(data?.premium_until);
}

// ── Backend seam ────────────────────────────────────────────────────────────
// One round-trip request → one GeoJSON Feature (or an error string, so one bad
// seed never sinks the whole generation but we can still see WHY it failed).
async function fetchLoopGeoJSON(
  profile: string, lat: number, lng: number, lengthM: number, seed: number,
): Promise<SeedResult> {
  try {
    const res = await fetch(`${ORS_BASE}/v2/directions/${profile}/geojson`, {
      method: "POST",
      headers: {
        "Authorization": ORS_API_KEY!,
        "Content-Type": "application/json",
        "Accept": "application/geo+json",
      },
      body: JSON.stringify({
        coordinates: [[lng, lat]],
        elevation: true,
        // NB: the ORS foot profiles reject extra_info:["waytypes"] (error 2003 —
        // that's a driving/cycling extra); `surface` IS valid and the client
        // derives the route "character" (paths vs streets) from it.
        extra_info: ["surface"],
        // options.round_trip drops pseudo-via-points on a circle of ~lengthM
        // circumference around the start; `seed` varies the direction so
        // different seeds yield genuinely different loops. green/quiet weightings
        // bias toward parks and away from busy roads (valid for foot profiles).
        options: {
          round_trip: { length: lengthM, points: 4, seed },
          profile_params: { weightings: { green: 1, quiet: 1 } },
        },
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      const err = `status=${res.status} ${errBody.slice(0, 300)}`;
      console.error(`route-suggest ORS fail: ${profile} seed=${seed} ${err}`);
      return { feature: null, err };
    }
    const body = await res.json().catch(() => null);
    const feature = body && Array.isArray(body.features) ? body.features[0] : null;
    return { feature: feature ?? null };
  } catch (e) {
    const err = `threw ${String(e).slice(0, 200)}`;
    console.error(`route-suggest ORS ${profile} seed=${seed} ${err}`);
    return { feature: null, err };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "unauthorized" }, 401);
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: auth } = await userClient.auth.getUser();
    const user = auth?.user;
    if (!user) return json({ error: "unauthorized" }, 401);

    if (!ORS_API_KEY) { console.error("route-suggest: ORS_API_KEY not set"); return json({ configured: false }); }

    const payload = await req.json().catch(() => ({})) as Record<string, unknown>;
    const lat = Number(payload.lat), lng = Number(payload.lng), km = Number(payload.km);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(km) || km <= 0) {
      return json({ error: "lat, lng and a positive km are required" }, 400);
    }
    const count = Math.min(MAX_CANDIDATES, Math.max(1, Math.floor(Number(payload.count) || 3)));
    const seedBase = Math.max(0, Math.floor(Number(payload.seedBase) || 0));
    const profile = profileFor(payload.elevation);
    const lengthM = Math.round(km * 1000);

    // Service role — reads the premium seam and the usage counter, neither of
    // which the client can touch.
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Premium gate, deliberately BEFORE the charge below: a free caller must
    // never increment (or even create) a daily-quota row for a feature they
    // can't use. With ROUTE_FREE_TASTE on, a free caller proceeds as "taste" and is
    // counted against the month below; otherwise they are refused exactly as before.
    const premiumUser = await isPremiumUser(admin, user.id);
    // The taste reaches only the premium feature cohort; a read that fails leaves the account outside it.
    const cohort = !premiumUser && freeTasteEnabled(FREE_TASTE_FLAG) && await accountHasFeature(admin, user.id, "premium");
    const access = routeAccess({ premium: premiumUser, flag: FREE_TASTE_FLAG, cohort });
    if (access === "denied") {
      return json({ error: "premium feature", code: "PREMIUM_REQUIRED" });
    }
    const taste = access === "taste";

    // Per-user daily budget.
    const today = new Date().toISOString().slice(0, 10);

    // Charge FIRST, atomically, then decide, so concurrent generations can't both slip under the
    // cap on a stale count. The increment RPC is one atomic upsert; if the new count exceeds the
    // cap, refund the unit and report RATE_LIMIT (a refund can't drive the counter below 0).
    const { data: chargedRaw, error: chargeErr } = await admin.rpc("increment_route_suggest_usage", {
      p_user_id: user.id, p_day: today,
    });
    if (chargeErr) throw chargeErr;
    let used = Number(chargedRaw);
    const refund = async () => {
      const { data: back, error: refundErr } = await admin.rpc("decrement_route_suggest_usage", { p_user_id: user.id, p_day: today });
      if (refundErr) console.error("route-suggest: usage refund failed", refundErr);
      if (back != null) used = Number(back);
    };
    if (used > LIMIT_PER_DAY) {
      await refund();
      return json({ error: "daily route limit reached - try again tomorrow", code: "RATE_LIMIT",
        usage: { used: LIMIT_PER_DAY, limit: LIMIT_PER_DAY } });
    }

    // Free taste: the month's total INCLUDES the unit just charged, so two concurrent requests
    // can't both slip under the cap. Fail closed: an unreadable count is "no taste", never a pass.
    const month = monthBounds(Date.parse(today));
    let monthTotal = 0;
    if (taste) {
      const { data: rows, error: monthErr } = await admin.from("route_suggest_usage")
        .select("count").eq("user_id", user.id).gte("day", month.start).lte("day", month.end);
      const total = monthErr ? null : monthUsed(rows);
      if (total === null) {
        console.error("route-suggest: taste count read failed", monthErr);
        await refund();
        return json({ error: "premium feature", code: "PREMIUM_REQUIRED" });
      }
      monthTotal = total;
      const state = tasteState(monthTotal, month.resetsOn);
      if (state.over) {
        await refund();
        return json({ error: "free route taste used up", code: "TASTE_USED_UP",
          taste: { used: state.limit, limit: state.limit, remaining: 0, resetsOn: month.resetsOn } });
      }
    }

    // Each seed also gets a different target length (the spread above) so the
    // returned loops bracket the requested distance regardless of the local
    // overshoot; the client keeps the closest.
    const reqs = Array.from({ length: count }, (_, i) => ({
      seed: seedBase + i,
      lengthM: Math.round(lengthM * LENGTH_FACTORS[i % LENGTH_FACTORS.length]),
    }));
    const results = await Promise.all(reqs.map(r => fetchLoopGeoJSON(profile, lat, lng, r.lengthM, r.seed)));
    // Only DRAWABLE loops count — an empty/degenerate ORS feature the client would
    // reject must not be billed (see isUsableFeature).
    const features = results.map(r => r.feature).filter(isUsableFeature);

    // Premium: no usable loop is refunded. A free taste caller is refunded only for a provider fault, so
    // looping barren searches spends the taste (and the day's budget) instead of the shared provider quota.
    if (!features.length && refundEmpty({ taste, errors: results.map(r => r.err) })) { await refund(); monthTotal = Math.max(0, monthTotal - 1); }
    // Premium: one use = one generation received. Free: one search; a barren one counts.
    return json({ configured: true, features, usage: { used, limit: LIMIT_PER_DAY },
      ...(taste ? { taste: tasteView(tasteState(monthTotal, month.resetsOn)) } : {}) });
  } catch (err) {
    console.error("route-suggest error", err);
    return json({ error: (err as { message?: string } | null)?.message ?? String(err) }, 200);
  }
});
