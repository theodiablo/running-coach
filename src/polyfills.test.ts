import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { installPolyfills } from "./polyfills";

// A stand-in for Chrome 90's globals, so the real ones are never touched.
const oldEngine = () => {
  const g = {
    Array: { prototype: {} as { at: (this: unknown[], i: number) => unknown } },
    Object: {} as { hasOwn: typeof Object.hasOwn },
    crypto: { getRandomValues: crypto.getRandomValues.bind(crypto) } as Crypto,
    structuredClone: undefined as unknown as typeof structuredClone,
  };
  delete (g as { structuredClone?: unknown }).structuredClone;
  installPolyfills(g);
  return g;
};

describe("polyfills for an old Android WebView", () => {
  it.each([-1, 0, 1, 2, 3, -3, -4, NaN, 1.7])("at(%s) matches the native one", i => {
    expect(oldEngine().Array.prototype.at.call([1, 2, 3], i)).toBe([1, 2, 3].at(i));
  });

  it("at(-1) of an empty array is undefined", () => {
    expect(oldEngine().Array.prototype.at.call([], -1)).toBeUndefined();
  });

  it("hasOwn ignores inherited keys", () => {
    const { hasOwn } = oldEngine().Object;
    expect(hasOwn({ a: undefined }, "a")).toBe(true);
    expect(hasOwn({}, "toString")).toBe(false);
  });

  it("structuredClone copies a plan deeply and keeps undefined and null", () => {
    const plan = { weeks: [{ sessions: [{ id: "s1", done: false, km: null, pace: undefined }] }] };
    const copy = oldEngine().structuredClone(plan);
    expect(copy).toStrictEqual(plan);
    copy.weeks[0]!.sessions[0]!.done = true;
    expect(plan.weeks[0]!.sessions[0]!.done).toBe(false);
  });

  it("randomUUID returns distinct v4 ids", () => {
    const { crypto: c } = oldEngine();
    const ids = Array.from({ length: 50 }, () => c.randomUUID());
    expect(new Set(ids).size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("leaves a native implementation alone", () => {
    const native = () => "native";
    const g = { Array: { prototype: { at: native } }, Object: { hasOwn: native }, structuredClone: native };
    installPolyfills(g);
    expect([g.Array.prototype.at, g.Object.hasOwn, g.structuredClone]).toEqual([native, native, native]);
  });

  it("is the entry's first import, so it runs before any module that needs it", () => {
    expect(readFileSync("src/main.tsx", "utf8").match(/^import .*$/m)?.[0]).toBe("import './polyfills'");
  });
});
