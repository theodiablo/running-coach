import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { RuleTester } from "oxlint/plugins-dev";
import { afterAll, describe, expect, it } from "vitest";
import local from "../lint-rules/local.js";
import seams from "../lint-rules/seams.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });
const rule = (name: string) => local.rules[name];

tester.run("max-comment-lines", rule("max-comment-lines"), {
  valid: [
    { code: "// one\n// two\n// three\n// four\nconst a = 1;", options: [{ max: 4 }] },
    { code: "// one\n// two\n\n// three\n// four\n// five\nconst a = 1;", options: [{ max: 4 }] },
    { code: "const a = 1; // trailing\nconst b = 2; // trailing\nconst c = 3; // trailing\n", options: [{ max: 2 }] },
    { code: "// eslint-disable-next-line no-alert -- reason\n// one\nconst a = 1;", options: [{ max: 1 }] },
    { code: "// oxlint-disable-next-line no-alert -- reason\n// one\nconst a = 1;", options: [{ max: 1 }] },
  ],
  invalid: [
    { code: "// 1\n// 2\n// 3\n// 4\n// 5\nconst a = 1;", options: [{ max: 4 }], errors: [{ messageId: "tooLong" }] },
    { code: "/*\n * 1\n * 2\n */\nconst a = 1;", options: [{ max: 3 }], errors: [{ messageId: "tooLong" }] },
    { code: "const a = <div>{/* 1\n 2\n 3\n 4\n 5 */}</div>;", options: [{ max: 4 }], errors: [{ messageId: "tooLong" }] },
  ],
});

tester.run("build-plan-style", rule("build-plan-style"), {
  valid: ['buildPlan(d, g, s, k, e, { recentRuns, style: settings.planStyle });'],
  invalid: [
    { code: "buildPlan(d, g, s, k, e, { recentRuns });", errors: [{ messageId: "missing" }] },
    { code: "buildPlan(d, g, s, k, e, opts);", errors: [{ messageId: "missing" }] },
    { code: "buildPlan(d, g, s, k, e);", errors: [{ messageId: "missing" }] },
  ],
});

tester.run("supabase-check-error", rule("supabase-check-error"), {
  valid: [
    'async function f() { const { data, error } = await admin.from("t").select("id"); }',
    "async function f() { const { data } = await userClient.auth.getUser(); }",
    "async function f() { const { data } = await fetchJson(); }",
  ],
  invalid: [
    { code: 'async function f() { const { data } = await admin.from("t").select("id").maybeSingle(); }', errors: [{ messageId: "unchecked" }] },
    { code: 'async function f() { const { data: n } = await admin.rpc("bump", {}); }', errors: [{ messageId: "unchecked" }] },
  ],
});

tester.run("dynamic-import-catch", rule("dynamic-import-catch"), {
  valid: [
    'import("./x").catch(() => {});',
    'import("./x").then(m => m.go(), () => null);',
    'const Lazy = lazy(() => import("./x"));',
    'async function f() { const m = await import("./x"); }',
    'const p = import("./x").then(m => m.a);',
  ],
  invalid: [
    { code: 'import("./x");', errors: [{ messageId: "uncaught" }] },
    { code: 'void import("./x").then(m => m.warm());', errors: [{ messageId: "uncaught" }] },
  ],
});

tester.run("modal-dismissable", rule("modal-dismissable"), {
  valid: ["function S() { useDismissable(true, close); return <ModalOverlay>x</ModalOverlay>; }"],
  invalid: [{ code: "function S() { return <ModalOverlay>x</ModalOverlay>; }", errors: [{ messageId: "missing" }] }],
});

tester.run("no-parse-or-zero-in-onchange", rule("no-parse-or-zero-in-onchange"), {
  valid: [
    '<input onChange={e => setV(e.target.value === "" ? "" : parseInt(e.target.value) || 0)}/>',
    "const km = parseFloat(v) || 0;",
  ],
  invalid: [{ code: "<input onChange={e => setV(parseFloat(e.target.value) || 0)}/>", errors: [{ messageId: "coalesce" }] }],
});

tester.run("no-summed-haversine", rule("no-summed-haversine"), {
  valid: ["const d = haversineM(a, b);", "if (haversineM(a, b) < 5) skip();"],
  invalid: [
    { code: "total += haversineM(a, b);", errors: [{ messageId: "summed" }] },
    { code: "const km = acc + haversineM(a, b) / 1000;", errors: [{ messageId: "summed" }] },
  ],
});

tester.run("hr-samples-through-expand", rule("hr-samples-through-expand"), {
  valid: [
    "const s = expandHrSamples(route?.stats?.hrSamples as HrSample[] | undefined);",
    "route.stats.hrSamples = compact(samples);",
    "const s = buf.hrSamples;",
  ],
  invalid: [{ code: "const s = route.stats.hrSamples;", errors: [{ messageId: "raw" }] }],
});

tester.run("no-arbitrary-design-values", rule("no-arbitrary-design-values"), {
  valid: [
    'const a = <p className="text-2xs text-fg-muted bg-surface" />;',
    'const a = <p className="shadow-[0_0_24px_rgba(249,115,22,0.55)] w-[34px]" />;',
    'const a = "see [#123] in the log";',
  ],
  invalid: [
    { code: 'const a = <p className="text-[11px] font-bold" />;', errors: [{ messageId: "size" }] },
    { code: 'const a = <p className="md:text-[32px]" />;', errors: [{ messageId: "size" }] },
    { code: 'const a = { row: "border-[#f9731640] bg-slate-800" };', errors: [{ messageId: "colour" }] },
    { code: 'const a = `px-2 ${on ? "x" : "y"} hover:bg-[rgb(1,2,3)]`;', errors: [{ messageId: "colour" }] },
    { code: 'const a = <p className="!text-[11px] hover:!bg-[#fff]" />;', errors: [{ messageId: "size" }, { messageId: "colour" }] },
    { code: 'const a = <p className="text-[length:12px] bg-[color:#fff]" />;', errors: [{ messageId: "size" }, { messageId: "colour" }] },
    { code: 'const a = <p className="bg-[rgba(1, 2, 3, 0.5)]" />;', errors: [{ messageId: "colour" }] },
  ],
});

tester.run("seams/no-iso-date-slice", seams.rules["no-iso-date-slice"], {
  valid: ["const d = ymd(new Date());", "const s = d.toISOString();", "const p = s.slice(0, 10);"],
  invalid: [
    { code: "const d = new Date().toISOString().slice(0, 10);", errors: [{ messageId: "seam" }] },
    { code: 'const d = x.toISOString().split("T")[0];', errors: [{ messageId: "seam" }] },
  ],
});

tester.run("seams/css-only-animations", seams.rules["css-only-animations"], {
  valid: ['import x from "./motionHelpers";', 'import x from "motion-ish";'],
  invalid: [
    { code: 'import { motion } from "motion/react";', errors: [{ messageId: "seam" }] },
    { code: 'import { a } from "@react-spring/web";', errors: [{ messageId: "seam" }] },
    { code: 'const m = await import("framer-motion");', errors: [{ messageId: "seam" }] },
  ],
});

tester.run("seams/gps-through-geo-source", seams.rules["gps-through-geo-source"], {
  valid: ["const g = geoSource.watch();", "const l = navigator.language;"],
  invalid: [
    { code: "navigator.geolocation.clearWatch(1);", errors: [{ messageId: "seam" }] },
    { code: "const { geolocation } = navigator;", errors: [{ messageId: "seam" }] },
    { code: 'const { "geolocation": g } = navigator;', errors: [{ messageId: "seam" }] },
    { code: "let g; ({ geolocation: g } = navigator);", errors: [{ messageId: "seam" }] },
    { code: 'navigator["geolocation"].clearWatch(1);', errors: [{ messageId: "seam" }] },
  ],
});

tester.run("seams/best-efforts-through-helpers", seams.rules["best-efforts-through-helpers"], {
  valid: ["const e = effortsFor(run);", "const b = run[key];"],
  invalid: [
    { code: "const e = run.bestEfforts;", errors: [{ messageId: "seam" }] },
    { code: 'const e = run["bestEfforts"];', errors: [{ messageId: "seam" }] },
    { code: "class C { #bestEfforts = 1; get() { return this.#bestEfforts; } }", errors: [{ messageId: "seam" }] },
  ],
});

describe("translated copy has no em dash", () => {
  const files = [
    ...["fr", "es"].flatMap((l) => readdirSync(`src/i18n/locales/${l}`).filter((f) => f.endsWith(".json")).map((f) => `src/i18n/locales/${l}/${f}`)),
    "src/marketing/marketing.fr.json",
    "src/marketing/marketing.es.json",
  ];
  const strings = (v: unknown, path: string): [string, string][] =>
    typeof v === "string" ? [[path, v]]
      : v && typeof v === "object" ? Object.entries(v).flatMap(([k, c]) => strings(c, path ? `${path}.${k}` : k))
        : [];
  it.each(files)("%s", (file) => {
    // An English typographic habit: use a comma, colon, parentheses or a new sentence.
    const dashed = strings(JSON.parse(readFileSync(file, "utf8")), "").filter(([, v]) => v.includes("\u2014")).map(([k]) => k);
    expect(dashed).toEqual([]);
  });
});

describe(".oxlintrc.json seam rules", () => {
  const root = mkdtempSync(join(tmpdir(), "oxlint-seams-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const config = JSON.parse(readFileSync(".oxlintrc.json", "utf8"));
  config.jsPlugins = config.jsPlugins.map((p: string) => resolve(p));
  delete config.$schema;
  writeFileSync(join(root, ".oxlintrc.json"), JSON.stringify(config));

  const cases: [string, string][] = [];
  const probe = (file: string, code: string) => { cases.push([file, code]); return file; };
  let results: Map<string, string[]> | null = null;
  const lint = (file: string) => {
    if (!results) {
      for (const [f, code] of cases) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), code); }
      let out: string;
      try {
        out = execFileSync(resolve("node_modules/.bin/oxlint"), ["-f", "json", "."], { cwd: root, encoding: "utf8" });
      } catch (e) {
        out = (e as { stdout: string }).stdout;
      }
      results = new Map();
      for (const d of JSON.parse(out).diagnostics as { filename: string; code: string }[]) {
        const rule = d.code.replace(/^([\w-]+)\((.+)\)$/, "$1/$2");
        results.set(d.filename, [...(results.get(d.filename) ?? []), rule]);
      }
    }
    return results.get(file) ?? [];
  };

  const expected: [string, string][] = [
    [probe("src/views/A.tsx", "navigator.geolocation.getCurrentPosition(() => {});"), "seams/gps-through-geo-source"],
    [probe("src/views/B.tsx", "L.tileLayer(url);"), "seams/tiles-through-cache"],
    [probe("src/views/C.tsx", 'import posthog from "posthog-js"; posthog.init();'), "seams/telemetry-sdk"],
    [probe("src/views/D.tsx", 'import { Geolocation } from "@capacitor/geolocation"; Geolocation.x();'), "seams/no-native-in-ui"],
    [probe("src/utils/e.ts", 'import { KeepAwake } from "@capacitor-community/keep-awake"; KeepAwake.x();'), "seams/keep-awake-hook"],
    [probe("src/utils/f.ts", 'import { motion } from "framer-motion"; motion();'), "seams/css-only-animations"],
    [probe("src/utils/g.ts", "export const g = (plan: { goalSec: number }) => plan.goalSec;"), "seams/goal-from-settings"],
    [probe("src/utils/h.ts", "export const e = (r: { bestEfforts: unknown }) => r.bestEfforts;"), "seams/best-efforts-through-helpers"],
    [probe("src/utils/i.ts", "export const re = /(?<=a)b/;"), "seams/no-regex-lookbehind"],
    [probe("src/utils/j.ts", "export const d = new Date().toISOString().slice(0, 10);"), "seams/no-iso-date-slice"],
    [probe("src/utils/j.test.ts", "export const d = new Date().toISOString().slice(0, 10);"), "seams/no-iso-date-slice"],
    [probe("src/utils/k.js", "export const a = 1;"), "local/forbid-file"],
    [probe("src/utils/l.ts", "export const a = (l: number[]) => { const p = [] as number[]; for (const x of l) p.push(x); };\n// 1\n// 2\n// 3\n// 4\n// 5\n"), "local/max-comment-lines"],
    [probe("src/views/M.tsx", "export const M = () => <p className=\"text-[11px]\" />;"), "local/no-arbitrary-design-values"],
    [probe("supabase/functions/x/index.ts", 'import { serve } from "https://deno.land/std/http/server.ts"; serve();'), "seams/npm-specifiers"],
    [probe("src/views/N.tsx", "export function N({ a }: { a: number }) { useEffect(() => { go(a); }, []); return null; }\nimport { useEffect } from \"react\";\ndeclare function go(n: number): void;"), "react-hooks/exhaustive-deps"],
    [probe("src/views/O.tsx", "export const O = () => { alert(1); return null; };"), "eslint/no-alert"],
    [probe("src/views/W.tsx", "export const W = () => <p>{new Date().getFullYear()}</p>;"), "react/purity"],
    [probe("src/utils/plan2.ts", "declare function buildPlan(...a: unknown[]): void; buildPlan(1, 2, 3, 4, 5, {});"), "local/build-plan-style"],
    [probe("src/modals/Sheet.tsx", "declare const ModalOverlay: (p: { children: string }) => null; export const S = () => <ModalOverlay>x</ModalOverlay>;"), "local/modal-dismissable"],
    [probe("src/views/In.tsx", "declare const setV: (n: number) => void; export const I = () => <input onChange={e => setV(parseFloat(e.target.value) || 0)}/>;"), "local/no-parse-or-zero-in-onchange"],
    [probe("src/utils/dist.ts", "declare function haversineM(a: number, b: number): number; export let t = 0; t += haversineM(1, 2);"), "local/no-summed-haversine"],
    [probe("src/utils/hr.ts", "export const s = (route: { stats: { hrSamples: unknown } }) => route.stats.hrSamples;"), "local/hr-samples-through-expand"],
    [probe("src/utils/db.ts", 'declare const admin: { from(t: string): { select(c: string): Promise<{ data: unknown; error: unknown }> } }; export async function f() { const { data } = await admin.from("t").select("id"); return data; }'), "local/supabase-check-error"],
    [probe("supabase/functions/y/index.mjs", 'export async function f(admin) { const { data } = await admin.rpc("x", {}); return data; }'), "local/supabase-check-error"],
    [probe("src/utils/warm.ts", 'import("./x");'), "local/dynamic-import-catch"],
    [probe("src/utils/any.ts", "export const a = (x: any) => x;"), "typescript/no-explicit-any"],
    [probe("src/utils/v.ts", "export function f() { var a = 1; return a; }"), "eslint/no-var"],
    [probe("src/utils/c.ts", "export function f() { let a = 1; return a; }"), "eslint/prefer-const"],
    [probe("src/utils/u.ts", "export function f(a: number, _b: number) { return a; }"), "eslint/no-unused-vars"],
    [probe("src/health/ios/a.ts", "export const d = new Date().toISOString().slice(0, 10);"), "seams/no-iso-date-slice"],
    [probe("vitest.config.ts", "export const a = (x: any) => x;"), "typescript/no-explicit-any"],
    [probe("scripts/s.mjs", "export function f() { let a = 1; a = 2; return a; }"), "eslint/no-useless-assignment"],
    [probe("scripts/u.mjs", "export function f(a, _b) { return a; }"), "eslint/no-unused-vars"],
    [probe("scripts/n.mjs", "export const a = undefinedThing;"), "eslint/no-undef"],
  ];
  const clean: [string, string][] = [
    [probe("src/geo/web.ts", "navigator.geolocation.clearWatch(1);"), "seams/gps-through-geo-source"],
    [probe("src/views/P.tsx", 'import { Browser } from "@capacitor/browser"; Browser.open({ url: "" });'), "seams/no-native-in-ui"],
    [probe("src/views/Q.tsx", 'import { x } from "./capacitorish"; x();'), "seams/no-native-in-ui"],
    [probe("src/utils/r.test.ts", 'import { motion } from "framer-motion"; motion();'), "seams/css-only-animations"],
    [probe("src/marketing/S.tsx", "export const S = () => <p className=\"text-[11px]\" />;"), "local/no-arbitrary-design-values"],
    [probe("src/utils/t.ts", "// oxlint-disable-next-line seams/no-iso-date-slice -- UTC on purpose\nexport const d = new Date().toISOString().slice(0, 10);"), "seams/no-iso-date-slice"],
    [probe("supabase/functions/z/index.ts", "export const a = (x: any) => x;"), "typescript/no-explicit-any"],
    [probe("src/utils/plan3.test.ts", "declare function buildPlan(...a: unknown[]): void; buildPlan(1, 2, 3, 4, 5, {});"), "local/build-plan-style"],
  ];
  const ui = probe("src/views/U.tsx", 'import { H } from "@pianissimoproject/capacitor-health-connect"; H.x();');

  it.each(expected)("%s -> %s", (file, rule) => { expect(lint(file)).toContain(rule); });
  it.each(clean)("%s stays clear of %s", (file, rule) => { expect(lint(file)).not.toContain(rule); });
  it("catches a scoped capacitor plugin in UI code", () => { expect(lint(ui)).toContain("seams/no-native-in-ui"); });
});
