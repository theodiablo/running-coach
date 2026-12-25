import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const res = (p: string) => readFileSync(`android/app/src/main/res/${p}`, "utf8");

// A stripped by-name resource builds fine and only degrades on a device (docs/live-tracking.md).
describe("resources looked up by name survive shrinking", () => {
  const keep = (/tools:keep="([^"]+)"/.exec(res("raw/keep.xml"))?.[1] ?? "").split(",").map((s) => s.trim());
  const kept = (ref: string) =>
    keep.some((k) => (k.endsWith("*") ? ref.startsWith(k.slice(0, -1)) : k === ref));

  it("keeps every string a Capacitor plugin reads by name, and the drawable it names", () => {
    const strings = [...res("values/strings.xml").matchAll(/name="(capacitor_[^"]+)">([^<]*)</g)];
    expect(strings.length).toBeGreaterThan(0);
    for (const [, name, value] of strings) {
      expect(kept(`@string/${name}`), name).toBe(true);
      if (value?.startsWith("drawable/")) expect(kept(`@${value}`), value).toBe(true);
    }
  });

  it("keeps the Cordova config", () => {
    expect(kept("@xml/config")).toBe(true);
  });
});
