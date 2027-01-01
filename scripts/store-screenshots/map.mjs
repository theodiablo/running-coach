// A drawn street map for store screenshots: no tile provider is reachable from the build sandbox.
// Streets live in world pixels at zoom 15, so every zoom shows the same town and a run can follow them.
const Z0 = 15, BLOCK = 46, MAJOR = 4;
const CENTER = { lat: 48.8566, lng: 2.3522 };
const rad = (d) => (d * Math.PI) / 180;
const world = (z) => 256 * 2 ** z;
const toPx = ({ lat, lng }, z = Z0) => {
  const s = Math.sin(rad(lat));
  return { x: ((lng + 180) / 360) * world(z), y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world(z) };
};
const toLatLng = ({ x, y }, z = Z0) => {
  const n = Math.PI - (2 * Math.PI * y) / world(z);
  return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lng: (x / world(z)) * 360 - 180 };
};
const hash = (a, b = 0) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

const O = toPx(CENTER);
// Two families of streets, a little off the compass and off square.
const FAMILIES = [12, 97].map(rad).map((a) => ({ u: { x: Math.cos(a), y: Math.sin(a) }, n: { x: -Math.sin(a), y: Math.cos(a) } }));
const offset = (f, k) => k * BLOCK + (hash(k, f) - 0.5) * BLOCK * 0.45;
const crossing = (k0, k1) => {
  const [a, b] = FAMILIES, d0 = offset(0, k0), d1 = offset(1, k1);
  const det = a.n.x * b.n.y - a.n.y * b.n.x;
  return { x: O.x + (d0 * b.n.y - d1 * a.n.y) / det, y: O.y + (a.n.x * d1 - b.n.x * d0) / det };
};
const river = (x) => O.y + 620 + 150 * Math.sin((x - O.x) / 520) + 60 * Math.sin((x - O.x) / 190);

export function tileSvg(z, tx, ty) {
  if (z < 11) return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#f3f0ea"/></svg>`;
  const k = 2 ** (Z0 - z), x0 = tx * 256 * k, y0 = ty * 256 * k, size = 256 * k;
  const lines = { minor: [], major: [] };
  FAMILIES.forEach((f, fi) => {
    const dots = [[0, 0], [size, 0], [0, size], [size, size]].map(([dx, dy]) => (x0 + dx - O.x) * f.n.x + (y0 + dy - O.y) * f.n.y);
    const lo = Math.floor(Math.min(...dots) / BLOCK) - 1, hi = Math.ceil(Math.max(...dots) / BLOCK) + 1;
    const cx = x0 + size / 2 - O.x, cy = y0 + size / 2 - O.y;
    for (let i = lo; i <= hi; i++) {
      const major = i % MAJOR === 0;
      if (!major && (z < 15 || hash(i, fi + 7) < 0.18)) continue;
      if (major && z < 12 && i % (MAJOR * 4) !== 0) continue;
      const d = offset(fi, i), along = cx * f.u.x + cy * f.u.y;
      const p = { x: O.x + f.n.x * d + f.u.x * along - x0, y: O.y + f.n.y * d + f.u.y * along - y0 };
      const seg = (s) => `${((p.x + f.u.x * s) / k).toFixed(1)},${((p.y + f.u.y * s) / k).toFixed(1)}`;
      lines[major ? "major" : "minor"].push(`M${seg(-size * 2)}L${seg(size * 2)}`);
    }
  });
  const water = [];
  for (let i = -1; i <= 9; i++) { const x = x0 + (i / 8) * size; water.push(`${((x - x0) / k).toFixed(1)},${((river(x) - y0) / k).toFixed(1)}`); }
  const parks = [];
  const cell = 520, gx = Math.floor(x0 / cell), gy = Math.floor(y0 / cell);
  for (let i = gx - 1; i <= gx + Math.ceil(size / cell) + 1; i++) for (let j = gy - 1; j <= gy + Math.ceil(size / cell) + 1; j++) {
    if (hash(i, j) > 0.42) continue;
    const cx = (i + hash(i, j + 3)) * cell, cy = (j + hash(i + 5, j)) * cell, r = 60 + hash(i + 1, j + 1) * 110;
    parks.push(`<ellipse cx="${((cx - x0) / k).toFixed(1)}" cy="${((cy - y0) / k).toFixed(1)}" rx="${(r / k).toFixed(1)}" ry="${((r * 0.7) / k).toFixed(1)}" transform="rotate(12 ${((cx - x0) / k).toFixed(1)} ${((cy - y0) / k).toFixed(1)})"/>`);
  }
  const w = (px) => Math.max(0.8, px / k ** 0.75).toFixed(1);
  const road = (list, casing, fill) => list.length ? `<path d="${list.join("")}" stroke="#d9d2c6" stroke-width="${w(casing)}"/><path d="${list.join("")}" stroke="#fff" stroke-width="${w(fill)}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="#f3f0ea"/>`
    + `<g fill="#cfe6c4">${parks.join("")}</g><polyline points="${water.join(" ")}" fill="none" stroke="#a8d4f0" stroke-width="${w(54)}" stroke-linecap="round"/>`
    + `<g fill="none">${road(lines.minor, 6, 4)}${road(lines.major, 12, 9)}</g></svg>`;
}

export const serveTiles = (page) => page.route("https://api.maptiler.com/maps/**", (route) => {
  const m = /\/(\d+)\/(\d+)\/(\d+)\.png/.exec(new URL(route.request().url()).pathname);
  if (!m) return route.abort();
  return route.fulfill({ status: 200, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" }, body: tileSvg(+m[1], +m[2], +m[3]) });
});

// A loop along the main streets, as the app stores a route: [lat, lng, ms, altitude] plus a heart-rate stream.
const CORNERS = [[0, 0], [0, 8], [-4, 8], [-4, 16], [4, 16], [4, 4], [4, 0], [0, 0]];
export function streetRoute({ paceSec = 355, km: want } = {}) {
  const corners = CORNERS.map(([a, b]) => crossing(a, b));
  const mPerPx = (40075016.686 * Math.cos(rad(CENTER.lat))) / world(Z0);
  const points = [], hrSamples = [];
  let m = 0;
  const total = corners.slice(1).reduce((s, c, i) => s + Math.hypot(c.x - corners[i].x, c.y - corners[i].y), 0) * mPerPx;
  const upTo = want ? Math.min(1, (want * 1000) / total) : 1;
  corners.slice(1).forEach((c, i) => {
    const from = corners[i], len = Math.hypot(c.x - from.x, c.y - from.y) * mPerPx, steps = Math.max(1, Math.round(len / 22));
    for (let s = i ? 1 : 0; s <= steps; s++) {
      const f = s / steps, at = m + len * f, done = at / total;
      if (done > upTo + 1e-9) break;
      const { lat, lng } = toLatLng({ x: from.x + (c.x - from.x) * f, y: from.y + (c.y - from.y) * f });
      const t = Math.round((at / 1000) * paceSec * (1 + 0.05 * Math.sin(done * 9)) * 1000);
      points.push([+lat.toFixed(6), +lng.toFixed(6), t, Math.round(52 + 16 * Math.sin(done * 2 * Math.PI) + 7 * Math.sin(done * 11))]);
      hrSamples.push({ t, bpm: Math.round(128 + 34 * Math.min(1, done * 3) + 7 * Math.sin(done * 17) + 6 * done) });
    }
    m += len;
  });
  // Stretch the clock so the run averages exactly the pace asked for.
  const km = (total * upTo) / 1000, durationSec = Math.round(km * paceSec), fix = (durationSec * 1000) / points.at(-1)[2];
  for (const p of points) p[2] = Math.round(p[2] * fix);
  hrSamples.forEach((h, i) => { h.t = points[i][2]; });
  return { points, hrSamples, km, durationSec };
}
