import { describe, it, expect } from "vitest";
import en from "../i18n/locales/en";
import fr from "../i18n/locales/fr";
import es from "../i18n/locales/es";
import { DEFAULT_REGION, LADDERS, PLACES, journeyFor, ladderKey, regionTag, routesFor, timeOnTheMove } from "./journeys";
import { haversineM } from "./geo";

const km = (a: string, b: string) => routesFor("en-US").concat(...Object.keys(LADDERS).map(routesFor)).find(r => r.from === a && r.to === b)!.km;

describe("route lengths", () => {
  // Reference figures worked out independently (airline distances between city centres).
  it.each([
    ["paris", "berlin", 878, 15],
    ["london", "edinburgh", 534, 15],
    ["newyork", "losangeles", 3940, 40],
    ["madrid", "barcelona", 505, 15],
    ["paris", "lyon", 392, 15],
    ["london", "newyork", 5570, 40],
  ])("%s to %s is about %d km", (a, b, expected, tol) => {
    expect(Math.abs(km(a, b) - expected)).toBeLessThanOrEqual(tol);
  });

  it("is the great-circle distance between the two places", () => {
    for (const key of Object.keys(LADDERS)) for (const r of routesFor(key)) {
      expect(r.km).toBeCloseTo(haversineM(PLACES[r.from]!, PLACES[r.to]!) / 1000, 6);
    }
  });
});

describe("ladders", () => {
  it.each(Object.keys(LADDERS))("%s is declared shortest to longest, with no duplicate length", (key) => {
    const declared = LADDERS[key]!.map(([a, b]) => haversineM(PLACES[a]!, PLACES[b]!) / 1000);
    declared.forEach((d, i) => { if (i) expect(d).toBeGreaterThan(declared[i - 1]!); });
    expect(declared[0]).toBeLessThan(60);
    expect(declared[declared.length - 1]).toBeGreaterThan(3000);
    expect(LADDERS[key]!.length).toBeGreaterThanOrEqual(12);
  });

  it("starts every route in the region's own city, except the neutral list", () => {
    for (const key of Object.keys(LADDERS).filter(k => k !== "en")) {
      expect(new Set(LADDERS[key]!.map(([a]) => a)).size).toBe(1);
    }
  });

  it("only uses places that have coordinates and a name in every language", () => {
    const ids = new Set(Object.values(LADDERS).flat(2));
    for (const id of ids) {
      expect(PLACES[id]).toBeDefined();
      for (const locale of [en, fr, es]) {
        const name = (locale as unknown as { shareCard: { year: { places: Record<string, string> } } }).shareCard.year.places[id];
        expect(typeof name === "string" && name.length > 0).toBe(true);
      }
    }
    for (const id of Object.keys(PLACES)) expect(ids.has(id)).toBe(true);
  });
});

describe("region lookup", () => {
  it("falls back from the exact tag to the language, then to the default", () => {
    expect(ladderKey("fr-BE")).toBe("fr-BE");
    expect(ladderKey("fr-FR")).toBe("fr");
    expect(ladderKey("fr_ca")).toBe("fr-CA");
    expect(ladderKey("en-AU")).toBe("en");
    expect(ladderKey("es-419")).toBe("es");
    expect(ladderKey("de-DE")).toBe(DEFAULT_REGION);
    expect(ladderKey("")).toBe(DEFAULT_REGION);
  });

  it("follows the device region only when the device speaks the app's language", () => {
    expect(regionTag("fr", "fr-CA")).toBe("fr-CA");
    expect(regionTag("en", "en-GB")).toBe("en-GB");
    expect(regionTag("fr", "en-GB")).toBe("fr");
    expect(regionTag("es", undefined)).toBe("es");
    expect(regionTag("es", "")).toBe("es");
  });
});

describe("journeyFor", () => {
  it("is null below the shortest route and for nonsense", () => {
    for (const key of Object.keys(LADDERS)) {
      const shortest = routesFor(key)![0]!.km;
      expect(journeyFor(shortest - 0.01, key)).toBeNull();
      expect(journeyFor(shortest, key)).not.toBeNull();
    }
    expect(journeyFor(0, "en")).toBeNull();
    expect(journeyFor(NaN, "en")).toBeNull();
  });

  it("never claims more than was run, in any region", () => {
    for (const key of Object.keys(LADDERS)) {
      for (let k = 1; k <= 12000; k += 1.37) {
        const j = journeyFor(k, key);
        if (j) {
          expect(j.routeKm * j.times).toBeLessThanOrEqual(k);
          expect(j.times).toBeGreaterThanOrEqual(1);
          // The longest route that fits, so one more trip of it would overshoot.
          expect(j.routeKm * (j.times + 1)).toBeGreaterThan(k);
        }
      }
    }
  });

  it("says a single trip while the runner is under twice the route, and counts after that", () => {
    const [short] = routesFor("es");
    expect(journeyFor(short!.km * 1.99, "es")).toMatchObject({ times: 1 });
    const madridBarcelona = routesFor("es").find(r => r.to === "barcelona")!;
    expect(journeyFor(madridBarcelona.km + 1, "es")).toMatchObject({ to: "barcelona", times: 1 });
    expect(journeyFor(60000, "es")).toMatchObject({ to: "newyork", times: Math.floor(60000 / routesFor("es").at(-1)!.km) });
  });

  it("picks the ladder of the region", () => {
    expect(journeyFor(900, "fr")).toMatchObject({ from: "paris", to: "berlin" });
    expect(journeyFor(900, "es")).toMatchObject({ from: "madrid", to: "barcelona" });
    expect(journeyFor(900, "en-GB")).toMatchObject({ from: "london", to: "edinburgh" });
  });
});

describe("timeOnTheMove", () => {
  it("is null under a full day and floors both figures above it", () => {
    expect(timeOnTheMove(24 * 3600 - 1)).toBeNull();
    expect(timeOnTheMove(24 * 3600)).toEqual({ hours: 24, days: 1 });
    expect(timeOnTheMove(47 * 3600 + 3599)).toEqual({ hours: 47, days: 1 });
    expect(timeOnTheMove(118 * 3600 + 900)).toEqual({ hours: 118, days: 4 });
  });
});
