// Runtime APIs an old Android WebView lacks (build.target lowers syntax only): docs/live-tracking.md, "compatibility floor".
// Installed only when missing, and only the ones the bundle calls.

type Globals = {
  Array: { prototype: object };
  Object: object;
  crypto?: Pick<Crypto, "getRandomValues">;
  structuredClone?: unknown;
};

const define = (target: object, name: string, value: unknown) => {
  if (!(name in target)) Object.defineProperty(target, name, { value, configurable: true, writable: true });
};

function at<T>(this: ArrayLike<T>, index: number): T | undefined {
  const i = Math.trunc(index) || 0;
  return this[i < 0 ? this.length + i : i];
}

const hasOwn = (o: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(o, key);

// Plain JSON-like data (plans, markdown trees), which is all the app clones: no Map, class or cycle support.
function clonePlain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(clonePlain);
  if (v instanceof Date) return new Date(v);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clonePlain(x)]));
}

export function installPolyfills(g: Globals): void {
  define(g.Array.prototype, "at", at);
  define(g.Object, "hasOwn", hasOwn);
  define(g, "structuredClone", clonePlain);
  const c = g.crypto;
  if (c) define(c, "randomUUID", () => {
    const b = c.getRandomValues(new Uint8Array(16));
    b[6] = (b[6]! & 0x0f) | 0x40;
    b[8] = (b[8]! & 0x3f) | 0x80;
    const hex = Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  });
}

installPolyfills(globalThis);
