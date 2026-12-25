import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// docs/admin-panel.md: the panel is its own bundle, and it renders strangers' text.
const SRC = join(process.cwd(), "src");
const ADMIN = join(SRC, "admin");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return e.isDirectory() ? sources(path) : /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const isTest = (f: string) => /\.test\.tsx?$/.test(f);

describe("admin panel isolation", () => {
  it("is never imported by the app", () => {
    const importers = sources(SRC)
      .filter((f) => !f.startsWith(ADMIN + sep) && !isTest(f))
      .filter((f) => /from\s+["'][^"']*\/admin\/|import\(\s*["'][^"']*\/admin\//.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f));
    expect(importers).toEqual([]);
  });

  it("renders text as text and holds no privileged key", () => {
    const files = sources(ADMIN).filter((f) => !isTest(f));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      // React's raw-HTML prop is refused repo-wide by semgrep (.semgrep/rules.yml).
      expect(text, f).not.toMatch(/innerHTML|\beval\(|new Function\(/);
      expect(text, f).not.toMatch(/service_role|SERVICE_ROLE/);
    }
  });

  it("opens every outside link without a referrer or an opener", () => {
    for (const f of sources(ADMIN).filter((x) => x.endsWith(".tsx") && !isTest(x))) {
      for (const tag of readFileSync(f, "utf8").match(/<a\s[^>]*target="_blank"[^>]*>/g) ?? []) {
        expect(tag, f).toMatch(/rel="noopener noreferrer"/);
      }
    }
  });
});
