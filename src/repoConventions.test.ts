// Cross-file CLAUDE.md rules that lint can't see: each failure names the rule it guards.
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const tracked = (...globs: string[]) =>
  execFileSync("git", ["ls-files", "-z", "--", ...globs], { encoding: "utf8" }).split("\0").filter(Boolean);
const read = (f: string) => readFileSync(f, "utf8");

describe("plan-building tests pin the clock", () => {
  it("every suite that calls buildPlan sets the system time (docs/training-plan.md)", () => {
    const unpinned = tracked("src/*.test.ts", "src/*.test.tsx")
      .filter(f => f !== "src/lintRules.test.ts")
      .filter(f => { const s = read(f); return /\bbuildPlan\(/.test(s) && !/setSystemTime/.test(s); });
    expect(unpinned).toEqual([]);
  });
});

const DOCS = ["CLAUDE.md", "infra/README.md", ...tracked("docs/*.md")];
const REPO_PATH = /`((?:src|supabase|scripts|lint-rules|infra|docs|evals|android|ios|public|\.github|\.claude)\/[^`\s]+)`/g;
// Build outputs, ignored dirs and paths a doc names as planned or hypothetical.
const NOT_IN_GIT = new Set([
  "android/app/build/outputs/apk/debug/app-debug.apk",
  "android/app/src/debug/AndroidManifest.xml",
  "src/debug/",
  "ios/SourcePackages",
  "evals/coach/results/",
  "src/watch/raceProgress.ts",
  "supabase/functions/_shared/liveRace.ts",
]);

describe("docs stay current", () => {
  it("every repo path a doc names in backticks exists", () => {
    const missing: string[] = [];
    for (const doc of DOCS) {
      read(doc).split("\n").forEach((line, i) => {
        for (const m of line.matchAll(REPO_PATH)) {
          const p = m[1]!.replace(/[.,:;)]+$/, "").replace(/:\d+(-\d+)?$/, "");
          if (/[<>*{}$]|\.\.\./.test(p) || NOT_IN_GIT.has(p) || existsSync(p)) continue;
          missing.push(`${doc}:${i + 1} ${p}`);
        }
      });
    }
    expect(missing).toEqual([]);
  });

  it("CLAUDE.md's index links every docs/ page", () => {
    const claude = read("CLAUDE.md");
    expect(tracked("docs/*.md").filter(f => !claude.includes(`\`${f}\``))).toEqual([]);
  });
});

describe("the share card's camera button on Android", () => {
  const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");

  // docs/share-card.md ("Photo"): the query lets the WebView find a camera app; CAMERA would add a prompt.
  it("can see a camera app, and asks for no camera permission", () => {
    expect(manifest).toMatch(/<queries>[\s\S]*android\.media\.action\.IMAGE_CAPTURE[\s\S]*<\/queries>/);
    expect(manifest).not.toContain("android.permission.CAMERA");
  });
});
