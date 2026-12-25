// "That's like Paris to Berlin": the year's distance set against a route the runner knows. Pure.
// Every route length is the great-circle distance between two city centres, never typed in, and the
// claim is never rounded up. docs/share-moments.md.
import { haversineM } from "./geo";

export type Route = { from: string; to: string; km: number };
export type Journey = { from: string; to: string; routeKm: number; times: number };

// City centres. The names are i18n keys (shareCard.year.places.<id>).
export const PLACES: Record<string, { lat: number; lng: number }> = {
  paris: { lat: 48.8566, lng: 2.3522 },
  versailles: { lat: 48.8049, lng: 2.1204 },
  fontainebleau: { lat: 48.4047, lng: 2.7016 },
  chartres: { lat: 48.4469, lng: 1.489 },
  orleans: { lat: 47.9029, lng: 1.9093 },
  lille: { lat: 50.6292, lng: 3.0573 },
  dijon: { lat: 47.322, lng: 5.0415 },
  lyon: { lat: 45.764, lng: 4.8357 },
  bordeaux: { lat: 44.8378, lng: -0.5792 },
  marseille: { lat: 43.2965, lng: 5.3698 },
  brussels: { lat: 50.8503, lng: 4.3517 },
  london: { lat: 51.5074, lng: -0.1278 },
  amsterdam: { lat: 52.3676, lng: 4.9041 },
  berlin: { lat: 52.52, lng: 13.405 },
  rome: { lat: 41.9028, lng: 12.4964 },
  madrid: { lat: 40.4168, lng: -3.7038 },
  barcelona: { lat: 41.3874, lng: 2.1686 },
  lisbon: { lat: 38.7223, lng: -9.1393 },
  athens: { lat: 37.9838, lng: 23.7275 },
  moscow: { lat: 55.7558, lng: 37.6173 },
  dakar: { lat: 14.7167, lng: -17.4677 },
  compostela: { lat: 42.8782, lng: -8.5448 },
  newyork: { lat: 40.7128, lng: -74.006 },
  reykjavik: { lat: 64.1466, lng: -21.9426 },
  leuven: { lat: 50.8798, lng: 4.7005 },
  antwerp: { lat: 51.2194, lng: 4.4025 },
  namur: { lat: 50.4674, lng: 4.872 },
  bruges: { lat: 51.2093, lng: 3.2247 },
  luxembourg: { lat: 49.6117, lng: 6.1319 },
  montreal: { lat: 45.5017, lng: -73.5673 },
  saintjerome: { lat: 45.78, lng: -74.0036 },
  tremblant: { lat: 46.1185, lng: -74.5962 },
  ottawa: { lat: 45.4215, lng: -75.6972 },
  quebec: { lat: 46.8139, lng: -71.208 },
  boston: { lat: 42.3601, lng: -71.0589 },
  toronto: { lat: 43.6532, lng: -79.3832 },
  halifax: { lat: 44.6488, lng: -63.5752 },
  chicago: { lat: 41.8781, lng: -87.6298 },
  winnipeg: { lat: 49.8951, lng: -97.1384 },
  vancouver: { lat: 49.2827, lng: -123.1207 },
  alcala: { lat: 40.482, lng: -3.3635 },
  guadalajaraes: { lat: 40.6329, lng: -3.1618 },
  toledo: { lat: 39.8628, lng: -4.0273 },
  avila: { lat: 40.6564, lng: -4.7004 },
  cuenca: { lat: 40.0704, lng: -2.1374 },
  salamanca: { lat: 40.9701, lng: -5.6635 },
  zaragoza: { lat: 41.6488, lng: -0.8891 },
  valencia: { lat: 39.4699, lng: -0.3763 },
  sansebastian: { lat: 43.3183, lng: -1.9812 },
  seville: { lat: 37.3891, lng: -5.9845 },
  mexicocity: { lat: 19.4326, lng: -99.1332 },
  teotihuacan: { lat: 19.6925, lng: -98.8438 },
  toluca: { lat: 19.2826, lng: -99.6557 },
  pachuca: { lat: 20.1011, lng: -98.7591 },
  puebla: { lat: 19.0414, lng: -98.2063 },
  queretaro: { lat: 20.5888, lng: -100.3899 },
  veracruz: { lat: 19.1738, lng: -96.1342 },
  oaxaca: { lat: 17.0732, lng: -96.7266 },
  guadalajara: { lat: 20.6597, lng: -103.3496 },
  monterrey: { lat: 25.6866, lng: -100.3161 },
  merida: { lat: 20.9674, lng: -89.5926 },
  cancun: { lat: 21.1619, lng: -86.8515 },
  tijuana: { lat: 32.5149, lng: -117.0382 },
  losangeles: { lat: 34.0522, lng: -118.2437 },
  buenosaires: { lat: -34.6037, lng: -58.3816 },
  tigre: { lat: -34.4264, lng: -58.5797 },
  laplata: { lat: -34.9205, lng: -57.9536 },
  lujan: { lat: -34.5703, lng: -59.105 },
  chascomus: { lat: -35.5736, lng: -58.0089 },
  montevideo: { lat: -34.9011, lng: -56.1645 },
  rosario: { lat: -32.9442, lng: -60.6505 },
  mardelplata: { lat: -38.0055, lng: -57.5426 },
  cordoba: { lat: -31.4201, lng: -64.1888 },
  mendoza: { lat: -32.8895, lng: -68.8458 },
  santiago: { lat: -33.4489, lng: -70.6693 },
  bariloche: { lat: -41.1335, lng: -71.3103 },
  rio: { lat: -22.9068, lng: -43.1729 },
  ushuaia: { lat: -54.8019, lng: -68.303 },
  lima: { lat: -12.0464, lng: -77.0428 },
  windsor: { lat: 51.4839, lng: -0.6044 },
  reading: { lat: 51.4543, lng: -0.9781 },
  brighton: { lat: 50.8225, lng: -0.1372 },
  oxford: { lat: 51.752, lng: -1.2577 },
  birmingham: { lat: 52.4862, lng: -1.8904 },
  cardiff: { lat: 51.4816, lng: -3.1791 },
  manchester: { lat: 53.4808, lng: -2.2426 },
  dublin: { lat: 53.3498, lng: -6.2603 },
  edinburgh: { lat: 55.9533, lng: -3.1883 },
  stamford: { lat: 41.0534, lng: -73.5387 },
  princeton: { lat: 40.3573, lng: -74.6672 },
  newhaven: { lat: 41.3083, lng: -72.9279 },
  philadelphia: { lat: 39.9526, lng: -75.1652 },
  hartford: { lat: 41.7658, lng: -72.6734 },
  baltimore: { lat: 39.2904, lng: -76.6122 },
  pittsburgh: { lat: 40.4406, lng: -79.9959 },
  cleveland: { lat: 41.4993, lng: -81.6944 },
  detroit: { lat: 42.3314, lng: -83.0458 },
  miami: { lat: 25.7617, lng: -80.1918 },
  denver: { lat: 39.7392, lng: -104.9903 },
  sanfrancisco: { lat: 37.7749, lng: -122.4194 },
  chantilly: { lat: 49.1947, lng: 2.471 },
  frankfurt: { lat: 50.1109, lng: 8.6821 },
  calgary: { lat: 51.0447, lng: -114.0719 },
  granby: { lat: 45.4, lng: -72.7333 },
  bahiablanca: { lat: -38.7196, lng: -62.2724 },
  southampton: { lat: 50.9097, lng: -1.4044 },
  sanjose: { lat: 37.3382, lng: -121.8863 },
  naples: { lat: 40.8518, lng: 14.2681 },
  osaka: { lat: 34.6937, lng: 135.5023 },
  tokyo: { lat: 35.6762, lng: 139.6503 },
  beijing: { lat: 39.9042, lng: 116.4074 },
  shanghai: { lat: 31.2304, lng: 121.4737 },
  sydney: { lat: -33.8688, lng: 151.2093 },
  melbourne: { lat: -37.8136, lng: 144.9631 },
  capetown: { lat: -33.9249, lng: 18.4241 },
  cairo: { lat: 30.0444, lng: 31.2357 },
  havana: { lat: 23.1136, lng: -82.3666 },
};

// Per region, shortest to longest, as [from, to] place ids. A route's km is computed, not listed.
export const LADDERS: Record<string, [string, string][]> = {
  en: [
    ["paris", "versailles"],
    ["london", "windsor"],
    ["sanfrancisco", "sanjose"],
    ["london", "oxford"],
    ["newyork", "philadelphia"],
    ["rome", "naples"],
    ["london", "paris"],
    ["tokyo", "osaka"],
    ["sanfrancisco", "losangeles"],
    ["sydney", "melbourne"],
    ["paris", "berlin"],
    ["beijing", "shanghai"],
    ["newyork", "chicago"],
    ["london", "rome"],
    ["london", "moscow"],
    ["newyork", "losangeles"],
    ["london", "newyork"],
    ["capetown", "cairo"],
  ],
  fr: [
    ["paris", "versailles"],
    ["paris", "chantilly"],
    ["paris", "fontainebleau"],
    ["paris", "chartres"],
    ["paris", "orleans"],
    ["paris", "lille"],
    ["paris", "dijon"],
    ["paris", "lyon"],
    ["paris", "bordeaux"],
    ["paris", "marseille"],
    ["paris", "berlin"],
    ["paris", "compostela"],
    ["paris", "rome"],
    ["paris", "lisbon"],
    ["paris", "athens"],
    ["paris", "moscow"],
    ["paris", "dakar"],
    ["paris", "newyork"],
  ],
  "fr-BE": [
    ["brussels", "leuven"],
    ["brussels", "antwerp"],
    ["brussels", "namur"],
    ["brussels", "bruges"],
    ["brussels", "amsterdam"],
    ["brussels", "luxembourg"],
    ["brussels", "paris"],
    ["brussels", "frankfurt"],
    ["brussels", "berlin"],
    ["brussels", "rome"],
    ["brussels", "madrid"],
    ["brussels", "moscow"],
    ["brussels", "newyork"],
  ],
  "fr-CA": [
    ["montreal", "saintjerome"],
    ["montreal", "granby"],
    ["montreal", "tremblant"],
    ["montreal", "ottawa"],
    ["montreal", "quebec"],
    ["montreal", "boston"],
    ["montreal", "toronto"],
    ["montreal", "halifax"],
    ["montreal", "chicago"],
    ["montreal", "winnipeg"],
    ["montreal", "calgary"],
    ["montreal", "vancouver"],
    ["montreal", "paris"],
  ],
  es: [
    ["madrid", "alcala"],
    ["madrid", "guadalajaraes"],
    ["madrid", "toledo"],
    ["madrid", "avila"],
    ["madrid", "cuenca"],
    ["madrid", "salamanca"],
    ["madrid", "zaragoza"],
    ["madrid", "valencia"],
    ["madrid", "sansebastian"],
    ["madrid", "seville"],
    ["madrid", "barcelona"],
    ["madrid", "paris"],
    ["madrid", "rome"],
    ["madrid", "berlin"],
    ["madrid", "athens"],
    ["madrid", "moscow"],
    ["madrid", "newyork"],
  ],
  "es-MX": [
    ["mexicocity", "teotihuacan"],
    ["mexicocity", "toluca"],
    ["mexicocity", "pachuca"],
    ["mexicocity", "puebla"],
    ["mexicocity", "queretaro"],
    ["mexicocity", "veracruz"],
    ["mexicocity", "oaxaca"],
    ["mexicocity", "guadalajara"],
    ["mexicocity", "monterrey"],
    ["mexicocity", "merida"],
    ["mexicocity", "cancun"],
    ["mexicocity", "havana"],
    ["mexicocity", "tijuana"],
    ["mexicocity", "newyork"],
  ],
  "es-AR": [
    ["buenosaires", "tigre"],
    ["buenosaires", "laplata"],
    ["buenosaires", "lujan"],
    ["buenosaires", "chascomus"],
    ["buenosaires", "montevideo"],
    ["buenosaires", "rosario"],
    ["buenosaires", "mardelplata"],
    ["buenosaires", "bahiablanca"],
    ["buenosaires", "cordoba"],
    ["buenosaires", "mendoza"],
    ["buenosaires", "santiago"],
    ["buenosaires", "bariloche"],
    ["buenosaires", "rio"],
    ["buenosaires", "ushuaia"],
    ["buenosaires", "lima"],
  ],
  "en-GB": [
    ["london", "windsor"],
    ["london", "reading"],
    ["london", "brighton"],
    ["london", "southampton"],
    ["london", "birmingham"],
    ["london", "cardiff"],
    ["london", "manchester"],
    ["london", "paris"],
    ["london", "dublin"],
    ["london", "edinburgh"],
    ["london", "berlin"],
    ["london", "madrid"],
    ["london", "reykjavik"],
    ["london", "athens"],
    ["london", "cairo"],
    ["london", "newyork"],
  ],
  "en-US": [
    ["newyork", "stamford"],
    ["newyork", "princeton"],
    ["newyork", "newhaven"],
    ["newyork", "philadelphia"],
    ["newyork", "hartford"],
    ["newyork", "baltimore"],
    ["newyork", "boston"],
    ["newyork", "pittsburgh"],
    ["newyork", "cleveland"],
    ["newyork", "detroit"],
    ["newyork", "chicago"],
    ["newyork", "miami"],
    ["newyork", "denver"],
    ["newyork", "losangeles"],
    ["newyork", "london"],
  ],
};

export const DEFAULT_REGION = "en";

const language = (tag: string) => tag.toLowerCase().split(/[-_]/)[0];

// The ladder follows the device's region only when the device speaks the app's language;
// otherwise the app language's own default. Nothing here reads a location.
export function regionTag(appLang: string, deviceTag?: string | null): string {
  const app = String(appLang || DEFAULT_REGION);
  const device = String(deviceTag || "");
  return device && language(device) === language(app) ? device : app;
}

// Exact tag (fr-BE), then the language (fr), then the neutral default.
export function ladderKey(tag: string): string {
  const [lang, region] = String(tag || "").replace("_", "-").split("-");
  const l = (lang || "").toLowerCase();
  const exact = region ? `${l}-${region.toUpperCase()}` : l;
  return [exact, l].find(k => k in LADDERS) ?? DEFAULT_REGION;
}

const kmBetween = (a: string, b: string) => haversineM(PLACES[a]!, PLACES[b]!) / 1000;

const cache = new Map<string, Route[]>();
export function routesFor(tag: string): Route[] {
  const key = ladderKey(tag);
  let routes = cache.get(key);
  if (!routes) {
    routes = LADDERS[key]!.map(([from, to]) => ({ from, to, km: kmBetween(from, to) })).sort((a, b) => a.km - b.km);
    cache.set(key, routes);
  }
  return routes;
}

// The longest route the runner covered at least once, and how many times over (floored: a claim
// is never rounded up). Null below the shortest route.
export function journeyFor(km: number, tag: string): Journey | null {
  if (!(km > 0)) return null;
  const route = routesFor(tag).filter(r => r.km <= km).pop();
  if (!route) return null;
  let times = Math.floor(km / route.km);
  while (times > 1 && times * route.km > km) times--;
  return { from: route.from, to: route.to, routeKm: route.km, times };
}

// Whole hours and the whole days in them, once the year holds at least one full day.
export function timeOnTheMove(timeSec: number): { hours: number; days: number } | null {
  const hours = Math.floor(timeSec / 3600);
  return hours >= 24 ? { hours, days: Math.floor(hours / 24) } : null;
}
