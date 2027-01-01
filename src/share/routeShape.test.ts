import { describe, it, expect } from "vitest";
import { routeShape, routeShapeWithTruth, trimFront, CROW_MIN_M, TRIM_MAX_M, TRIM_MIN_M } from "./routeShape";
import type { RouteShape, XY } from "./routeShape";
import type { TrackPointOrGap } from "../utils/geo";

const LAT0 = 48.85, LNG0 = 2.35;
const M_PER_DEG = 111320;
// A trace from metre offsets (x east, y north), one fix per second.
const trace = (xy: ([number, number] | null)[]): TrackPointOrGap[] =>
  xy.map((p, i) => p ? [LAT0 + p[1] / M_PER_DEG, LNG0 + p[0] / (M_PER_DEG * Math.cos((LAT0 * Math.PI) / 180)), i * 1000, null] : null);

// Straight-line legs between waypoints, sampled every `step` metres.
function path(waypoints: [number, number][], step = 10): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const [a, b] = [waypoints[i]!, waypoints[i + 1]!];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  out.push(waypoints[waypoints.length - 1]!);
  return out;
}

const BOX = { x: 26, y: 64, w: 308, h: 300 };
const STROKE = 14;

function segDist(p: XY, a: XY, b: XY) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// The painted stroke's nearest reach to a point, in card pixels (round caps included).
function nearestPaint(shape: RouteShape, c: XY) {
  let min = Infinity;
  for (const p of shape.paths) for (let i = 0; i < p.length - 1; i++) min = Math.min(min, segDist(c, p[i]!, p[i + 1]!));
  return min - STROKE / 2;
}

const OPTS = { box: BOX, mask: true, strokePx: STROKE };
const truth = (pts: TrackPointOrGap[]) => routeShapeWithTruth(pts, OPTS)!;
const whole = (pts: TrackPointOrGap[]) => routeShape(pts, { ...OPTS, mask: false })!.keptM;

// A compact figure of eight from its middle: every pass crosses the start.
const eight = trace(path([[0, 0], [250, 500], [0, 800], [-250, 500], [0, 0], [250, -500], [0, -800], [-250, -500], [0, 0]]));

describe("routeShape: the end trim", () => {
  it("cuts between 150 and 400 m off each end of a straight run, and nothing else", () => {
    const pts = trace(path([[0, 0], [5000, 0]]));
    const t = truth(pts);
    const cutStart = (t.shape.start[0] - t.trueStart[0]) / t.pxPerM, cutEnd = (t.trueFinish[0] - t.shape.finish[0]) / t.pxPerM;
    const cap = STROKE / 2 / t.pxPerM;
    for (const cut of [cutStart, cutEnd]) {
      expect(cut).toBeGreaterThanOrEqual(TRIM_MIN_M + cap - 1e-6);
      expect(cut).toBeLessThanOrEqual(TRIM_MAX_M + cap + 1e-6);
    }
    expect(Math.abs(t.shape.keptM - (5000 - cutStart - cutEnd))).toBeLessThan(10);
    expect(t.shape.paths).toHaveLength(1);
  });

  it("keeps the passes back through the start: most of a course that crosses it is drawn", () => {
    const t = truth(eight);
    expect(t.shape.keptM).toBeGreaterThan(whole(eight) - 2 * TRIM_MAX_M - 4 * CROW_MIN_M);
    expect(nearestPaint(t.shape, t.trueStart)).toBeLessThan(0);
  });

  it("keeps each painted line end 150 m from the true start and finish, in a straight line", () => {
    // Around the block first: 600 m along the path comes back within 30 m of the door.
    const block = trace(path([[0, 0], [150, 0], [150, 150], [0, 150], [0, 30], [-3000, 30], [-3000, 2000], [1000, 2000]]));
    for (const pts of [block, eight, trace(path([[0, 0], [3000, 0], [-3000, 0], [0, 600]]))]) {
      const t = truth(pts);
      const reach = (end: XY, p: XY) => (Math.hypot(end[0] - p[0], end[1] - p[1]) - STROKE / 2) / t.pxPerM;
      for (const end of [t.shape.start, t.shape.finish]) for (const p of [t.trueStart, t.trueFinish]) {
        expect(reach(end, p)).toBeGreaterThanOrEqual(CROW_MIN_M - 1e-6);
      }
    }
  });

  it("fixes the cuts per trace, and a start 1 m away gets other ones", () => {
    const pts = trace(path([[0, 0], [5000, 0]]));
    const t = truth(pts);
    expect(routeShape(pts, OPTS)).toEqual(t.shape);
    const other = truth(trace(path([[1, 0], [5000, 0]])));
    expect(Math.abs((other.shape.start[0] - other.trueStart[0]) / other.pxPerM - (t.shape.start[0] - t.trueStart[0]) / t.pxPerM)).toBeGreaterThan(0.5);
  });

  it("trims the end of a route that crosses the antimeridian", () => {
    const k = M_PER_DEG * Math.cos((-16.8 * Math.PI) / 180);
    const xs = path([[-100, 0], [3000, 0], [3000, 1000], [-3000, 1000], [-3000, 0], [-100, 0]]);
    const pts: TrackPointOrGap[] = xs.map(([x, y], i) => {
      const lng = 180 + x / k;
      return [-16.8 + y / M_PER_DEG, lng > 180 ? lng - 360 : lng, i * 1000, null];
    });
    const t = truth(pts);
    expect(nearestPaint(t.shape, t.trueStart)).toBeGreaterThanOrEqual(CROW_MIN_M * t.pxPerM - 1e-6);
    // The whole 14 km loop fills the card, not one leg across the world.
    expect(t.shape.keptM).toBeGreaterThan(13000);
  });

  it("offers nothing when the trims leave too little", () => {
    expect(routeShape(trace(path([[0, 0], [150, 0], [150, 150], [0, 150], [0, 0]])), OPTS)).toBeNull();
    expect(routeShape(trace(path([[0, 0], [400, 0]])), OPTS)).toBeNull();
  });

  it("draws a race whole, from its true start", () => {
    const s = routeShape(trace(path([[0, 0], [2000, 0], [2000, 2000]])), { box: BOX, mask: false, strokePx: STROKE })!;
    expect(s.masked).toBe(false);
    expect(nearestPaint(s, s.start)).toBeLessThan(0);
  });
});

describe("routeShape: geometry", () => {
  it("never bridges a GPS gap", () => {
    const pts = trace([...path([[0, 0], [2000, 0]]), null, ...path([[2000, 2000], [4000, 2000]])]);
    const s = routeShape(pts, { box: BOX, mask: false, strokePx: STROKE })!;
    expect(s.paths.length).toBe(2);
  });

  it("keeps the shape's aspect ratio and stays inside the box", () => {
    const s = routeShape(trace(path([[0, 0], [4000, 0], [4000, 1000]])), { box: BOX, mask: false, strokePx: STROKE })!;
    const xs = s.paths.flat().map(p => p[0]), ys = s.paths.flat().map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    expect(w / h).toBeCloseTo(4, 1);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(BOX.x);
    expect(Math.max(...xs)).toBeLessThanOrEqual(BOX.x + BOX.w);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(BOX.y);
    expect(Math.max(...ys)).toBeLessThanOrEqual(BOX.y + BOX.h);
  });

  it("draws north up", () => {
    const s = routeShape(trace(path([[0, 0], [0, 3000], [500, 3000]])), { box: BOX, mask: false, strokePx: STROKE })!;
    expect(s.finish[1]).toBeLessThan(s.start[1]);
  });

  it("simplifies a marathon-length trace to a bounded point count (in lat/lng)", () => {
    const zig: [number, number][] = Array.from({ length: 4201 }, (_, i) => [i * 10, Math.sin(i / 40) * 800 + (i % 2) * 2]);
    const s = routeShape(trace(zig), { box: BOX, mask: true, strokePx: STROKE })!;
    expect(s.keptPoints).toBeLessThan(1000);
    expect(s.keptPoints).toBeGreaterThan(20);
  });

  it("nothing usable from an empty or single-point trace", () => {
    expect(routeShape(null, { box: BOX, mask: true, strokePx: STROKE })).toBeNull();
    expect(routeShape(trace([[0, 0]]), { box: BOX, mask: false, strokePx: STROKE })).toBeNull();
  });
});

describe("trimFront", () => {
  it("cuts along the line, across a gap, and on past a circle the cut lands in", () => {
    expect(trimFront([[[0, 0], [10, 0]], [[20, 0], [40, 0]]], 15, [], 0)).toEqual([[[25, 0], [40, 0]]]);
    expect(trimFront([[[0, 0], [100, 0]]], 10, [[0, 0]], 30)).toEqual([[[30, 0], [100, 0]]]);
  });

  it("leaves a later pass through the circle alone", () => {
    const out = trimFront([[[0, 0], [100, 0], [100, 10], [0, 10]]], 50, [[0, 0]], 30);
    expect(out).toEqual([[[50, 0], [100, 0], [100, 10], [0, 10]]]);
  });

  it("returns nothing when the line never leaves the circle", () => {
    expect(trimFront([[[0, 0], [10, 0]]], 2, [[0, 0]], 30)).toEqual([]);
  });
});
