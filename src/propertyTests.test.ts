import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// fast-check 5 reports a failed property through a promise: an un-awaited fc.assert
// surfaces as an unhandled error while its test reads as passed.
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".property.test.ts") ? [join(dir, e.name)] : []);

describe("property tests", () => {
  it("await or return every fc.assert", () => {
    const loose = files("src").flatMap((f) =>
      readFileSync(f, "utf8").split("\n")
        .map((l, i) => ({ l, at: `${f}:${i + 1}` }))
        .filter(({ l }) => /fc\.assert\(/.test(l) && !/(await|return|=>)\s+fc\.assert\(/.test(l))
        .map(({ at }) => at));
    expect(loose).toEqual([]);
  });
});
